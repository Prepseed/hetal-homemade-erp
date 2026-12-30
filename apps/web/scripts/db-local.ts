/** A private Postgres for development, kept in `apps/web/.data`. No Docker, nothing installed system-wide. */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const url = new URL(process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("db:local only serves a localhost DATABASE_URL");
const dir = path.resolve(process.env.LOCAL_PG_DIR ?? ".data/pg");
const name = url.pathname.slice(1);

const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  port: Number(url.port || 5432),
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

if (!fs.existsSync(path.join(dir, "PG_VERSION"))) await pg.initialise();
await pg.start();
await pg.createDatabase(name).catch(() => {});
console.log(`> Local Postgres ready on port ${url.port} (database ${name}). Ctrl+C stops it.`);

for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void pg.stop().finally(() => process.exit(0)));
setInterval(() => {}, 1 << 30);
