/**
 * The custom server: one process for Next (pages + API), Socket.IO (live updates and reminders) and the scheduled
 * jobs. The desktop app is a different origin, so CORS for it is answered here, in one place.
 */
import "dotenv/config";
import { createServer } from "node:http";
import next from "next";
import { closeDb } from "./src/server/db/client";
import { desktopOrigins, env } from "./src/server/env";
import { startJobs } from "./src/server/jobs";
import { primeLowStock } from "./src/server/services/stockAlerts";
import { createSocketServer } from "./src/server/socket";

const config = env();
const dev = config.NODE_ENV !== "production";
const desktop = desktopOrigins();
const app = next({ dev, dir: import.meta.dirname });

await app.prepare();
const handle = app.getRequestHandler();

const server = createServer((req, res) => {
  const origin = req.headers.origin;
  if (origin && desktop.has(origin) && req.url?.startsWith("/api/")) {
    // Bearer tokens only: no cookies cross this boundary.
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-expose-headers", "x-enc");
    res.setHeader("vary", "origin");
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-methods": "GET, POST, PATCH, DELETE",
        "access-control-allow-headers": "authorization, content-type, x-key-ticket",
        "access-control-max-age": "600",
      });
      res.end();
      return;
    }
  }
  void handle(req, res);
});

const io = createSocketServer(server, desktop);
const jobs = config.JOBS_ENABLED ? startJobs() : null;
// What is already low is not news: only drops from here on are announced.
primeLowStock().catch((err) => console.error("could not read stock levels", err));

// Behind nginx only: a direct caller could also forge the X-Forwarded-For that TRUST_PROXY relies on.
server.listen(config.PORT, config.BIND_ADDRESS ?? (dev ? undefined : "127.0.0.1"), () => console.log(`> Hetal Homemade's ERP on ${config.APP_URL} (port ${config.PORT})`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    setTimeout(() => process.exit(0), 10_000).unref();
    jobs?.stop();
    io.close();
    server.close(() => void closeDb().finally(() => process.exit(0)));
  });
}
