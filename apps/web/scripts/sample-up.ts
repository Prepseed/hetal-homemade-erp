/**
 * `yarn sample:up`: the app filled with invented data, to look around in. A second database on this machine
 * (apps/web/.data/pg-demo, port 5441) and a second server on port 3100, from the existing build. The real database and
 * your own server are not touched. Ctrl+C stops both.
 *
 *   yarn sample:up                 prepare the data and serve it
 *   yarn sample:up --no-server     prepare the data only
 *
 * The data is dated around the day it was made. For fresh dates, delete apps/web/.data/pg-demo and run it again.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import pg from "pg";
import { DEMO_DATABASE_URL, DEMO_DB, DEMO_LOGIN, DEMO_PG_DIR, DEMO_PORT, WEB_DIR, demoEnv } from "./sample-env";

const serve = !process.argv.includes("--no-server");
// Every child gets these, so none of them can see apps/web/.env's database.
const env = { ...process.env, ...demoEnv() };

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

function stopWith(message: string): never {
  console.error(`> ${message}`);
  process.exit(1);
}

if (serve && !fs.existsSync(path.join(WEB_DIR, ".next", "BUILD_ID"))) stopWith("There is no build to serve yet: run `yarn build` once, then `yarn sample:up`");
if (serve && (await listening(DEMO_PORT))) stopWith(`Port ${DEMO_PORT} is already in use. Is the demo already running?`);

/* ---------------------------------------------------------------- the database */

const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const;
const before = new Map(signals.map((signal) => [signal, process.listeners(signal)]));
const { default: EmbeddedPostgres } = await import("embedded-postgres");
// Loading it adds handlers that kill Postgres and quit at once. Here the server has to close first.
for (const signal of signals) for (const added of process.listeners(signal)) if (!before.get(signal)!.includes(added)) process.off(signal, added);

const postgres = new EmbeddedPostgres({
  databaseDir: DEMO_PG_DIR,
  user: DEMO_DB.user,
  password: DEMO_DB.password,
  port: DEMO_DB.port,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  onLog: () => {},
});

/** Runs one query on the server's own `postgres` database. */
async function ask(query: string): Promise<Record<string, string>[]> {
  const address = new URL(DEMO_DATABASE_URL);
  address.pathname = "/postgres";
  const client = new pg.Client({ connectionString: address.toString() });
  await client.connect();
  try {
    return (await client.query(query)).rows as Record<string, string>[];
  } finally {
    await client.end();
  }
}

let started = false;
let server: ChildProcess | undefined;
let stopping = false;

async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  const child = server;
  if (child && child.exitCode === null && child.signalCode === null) {
    // Ctrl+C reaches the server too, and it closes by itself: give it a moment before insisting.
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), pause(5000)]);
    child.kill();
  }
  // Ctrl+C can reach Postgres as well, and then it is already gone.
  if (started && (await listening(DEMO_DB.port))) await Promise.race([postgres.stop(), pause(8000)]);
  process.exit(code);
}

process.on("SIGINT", () => void stop(0));
process.on("SIGHUP", () => void stop(0));
process.on("SIGBREAK", () => void stop(0));
process.on("SIGTERM", () => {
  server?.kill("SIGTERM");
  void stop(0);
});

if (await listening(DEMO_DB.port)) {
  // Left running by an earlier run: use it, but only if it really is the demo's.
  const [row] = await ask("show data_directory").catch(() => []);
  const same = row && path.resolve(row.data_directory!).toLowerCase() === DEMO_PG_DIR.toLowerCase();
  if (!same) stopWith(`Port ${DEMO_DB.port} is in use by something other than the demo database`);
  console.log(`> The demo database is already running on port ${DEMO_DB.port}: using it`);
} else {
  if (!fs.existsSync(path.join(DEMO_PG_DIR, "PG_VERSION"))) await postgres.initialise();
  await postgres.start().catch(() => stopWith(`The demo database did not start. Delete ${DEMO_PG_DIR} to make it afresh.`));
  started = true;
  console.log(`> Demo database on port ${DEMO_DB.port}`);
}

/* ---------------------------------------------------------------- tables, catalogue, sample data */

const node = (script: string, extra: Record<string, string> = {}) =>
  spawn(process.execPath, ["--import", "tsx", script], { cwd: WEB_DIR, env: { ...env, ...extra }, stdio: "inherit" });

function run(script: string): Promise<void> {
  return new Promise((resolve, reject) => {
    node(script)
      .once("error", reject)
      .once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${script} failed`))));
  });
}

try {
  if (!(await ask(`select 1 from pg_database where datname = '${DEMO_DB.name}'`)).length) await postgres.createDatabase(DEMO_DB.name);
  await run("scripts/migrate.ts");
  await run("scripts/load-catalogue.ts");
  await run("scripts/sample-data.ts");
} catch (err) {
  // A child stopped by Ctrl+C is not a failure.
  if (!stopping) console.error(`> ${err instanceof Error ? err.message : String(err)}`);
  await stop(1);
}

/* ---------------------------------------------------------------- the server */

if (stopping) {
  // Stopped while preparing: stop() is on its way out.
} else if (!serve) {
  console.log("> Demo data is ready. `yarn sample:up` serves it.");
  await stop(0);
} else {
  server = node("server.ts", { NODE_ENV: "production" });
  server.once("exit", (code) => void stop(code ?? 0));
  while (!stopping && !(await listening(DEMO_PORT))) await pause(500);
  if (!stopping) {
    // 127.0.0.1 keeps the demo's sign-in apart from your own app's on localhost: cookies are shared between ports.
    console.log(`
  Demo app    http://127.0.0.1:${DEMO_PORT}
  E-mail      ${DEMO_LOGIN.email}
  Password    ${DEMO_LOGIN.password}
  Also        manager@ sales@ billing@ delivery1@ delivery2@hetalshomemade.com (same password)
  An administrator is asked to set up an authenticator app at first sign-in.
  Ctrl+C stops it. Everything in it is invented.
`);
  }
}
