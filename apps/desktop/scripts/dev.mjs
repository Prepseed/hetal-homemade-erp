/** Vite with hot reload for the screens, plus Electron. Start the web app (`yarn dev`) first. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "vite";
import { brandDevElectron } from "./brand-dev-electron.mjs";

await import("./build-main.mjs");
const server = await createServer({ configFile: "vite.config.mts" });
await server.listen();

const electron = createRequire(import.meta.url)("electron");
await brandDevElectron(electron, "build/icon.ico");
const env = { ...process.env, VITE_DEV_SERVER_URL: "http://localhost:5173" };
// Editors built on Electron set this, which would start Electron as plain Node.
delete env.ELECTRON_RUN_AS_NODE;

spawn(electron, ["."], { stdio: "inherit", env }).on("exit", async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
