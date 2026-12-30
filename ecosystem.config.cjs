// PM2 process definition (production): ONE process runs Next, the API, Socket.IO and the scheduled jobs (apps/web/server.ts).
//
// Keep exactly ONE instance, in "fork" mode: the rate limiter and the sockets live in this process's memory, and every scheduled
// job would run once per copy. Do not raise `instances` and do not `pm2 scale` it. Set-up and deployment: docs/deploy.md.
const fs = require("node:fs");
const path = require("node:path");

// Certificate authorities of Amazon RDS, needed with DATABASE_SSL=true (docs/deploy.md). Node reads NODE_EXTRA_CA_CERTS only while
// it starts, so it is set here: a line in apps/web/.env has no effect.
const RDS_CA = "/etc/ssl/rds/global-bundle.pem";

module.exports = {
  apps: [
    {
      name: "hetal-erp",
      // .env, .next and drizzle/ are all looked up from here.
      cwd: path.join(__dirname, "apps", "web"),
      // `node --import tsx server.ts`, run directly so that PM2's stop signal reaches the server itself.
      script: "node",
      args: "--import tsx server.ts",
      interpreter: "none",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      // server.ts gives itself 10 s to close sockets and database connections.
      kill_timeout: 15000,
      max_restarts: 10,
      min_uptime: "30s",
      restart_delay: 2000,
      // The process environment wins over apps/web/.env, so a PORT line there cannot move the app.
      env: {
        NODE_ENV: "production",
        PORT: 3003,
        ...(fs.existsSync(RDS_CA) ? { NODE_EXTRA_CA_CERTS: RDS_CA } : {}),
      },
    },
  ],
};
