import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  // The server the app talks to: this PC while developing, HETAL_SERVER_URL for an installer.
  define: { __SERVER__: JSON.stringify(new URL(process.env.HETAL_SERVER_URL || "http://localhost:3000").origin) },
  logLevel: "warning",
};

await Promise.all([
  build({ ...common, entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.cjs" }),
  build({ ...common, entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.cjs" }),
]);
