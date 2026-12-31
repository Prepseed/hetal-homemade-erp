/**
 * The demo's own settings, shared by sample-up.ts and sample-data.ts. Nothing here comes from apps/web/.env: the demo
 * has its own database on this machine, its own keys (not secrets: every record in it is invented) and no WhatsApp or
 * photo storage keys, so it can neither reach the real database nor send anything to anyone.
 */
import crypto from "node:crypto";
import path from "node:path";

export const WEB_DIR = path.resolve(import.meta.dirname, "..");
export const DEMO_PG_DIR = path.join(WEB_DIR, ".data", "pg-demo");
export const DEMO_DB = { port: 5441, user: "hetal", password: "hetal-demo", name: "hetal_demo" };
export const DEMO_DATABASE_URL = `postgres://${DEMO_DB.user}:${DEMO_DB.password}@127.0.0.1:${DEMO_DB.port}/${DEMO_DB.name}`;
export const DEMO_PORT = 3100;
/** Every demo account signs in with this password. */
export const DEMO_LOGIN = { email: "demo@hetalshomemade.com", password: "Demo@12345" };

/** Throws unless the address is a demo database on this machine. The address is not repeated: it may hold a password. */
export function assertDemoDatabase(address: string): void {
  const url = new URL(address);
  // A query string can name another host, so none is allowed.
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.search || !url.pathname.includes("demo")) {
    throw new Error('Sample data only goes into a demo database on this machine (127.0.0.1 or localhost, name containing "demo")');
  }
}

const key = (use: string) => crypto.createHash("sha256").update(`hetal-demo ${use}`).digest("base64");

/**
 * Every setting server/env.ts reads is set here. The scripts are pointed at an env file that does not exist, and Next,
 * which reads .env by itself, never replaces a variable that is already set.
 */
export function demoEnv(databaseUrl: string = DEMO_DATABASE_URL): Record<string, string> {
  assertDemoDatabase(databaseUrl);
  const noEnvFile = path.join(WEB_DIR, ".data", "no-such.env");
  return {
    DOTENV_PATH: noEnvFile,
    DOTENV_CONFIG_PATH: noEnvFile,
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: "false",
    AES_DB_KEY: key("database"),
    AES_QUERY_KEY: key("query"),
    AES_TRANSPORT_KEY: key("transport"),
    JWT_ACCESS_SECRET: key("sessions"),
    ACCESS_TOKEN_TTL_MINUTES: "60",
    REFRESH_DAYS: "30",
    APP_URL: `http://localhost:${DEMO_PORT}`,
    PORT: String(DEMO_PORT),
    BIND_ADDRESS: "127.0.0.1",
    TRUST_PROXY: "0",
    DESKTOP_ORIGINS: "app://hetal",
    JOBS_ENABLED: "1",
    AWS_REGION: "",
    AWS_ACCESS_KEY_ID: "",
    AWS_SECRET_ACCESS_KEY: "",
    AWS_S3_BUCKET: "",
    AWS_S3_KEY_PREFIX: "hetal-demo",
    AWS_CLOUDFRONT_DOMAIN: "",
    INTERAKT_API_KEY: "",
    INTERAKT_WEBHOOK_SECRET: "",
    // Codes are printed in the terminal, never texted.
    SMS_TRANSPORT: "log",
    MSG91_AUTH_KEY: "",
    MSG91_OTP_SENDING_TEMPLATE: "",
    MSG91_CLIENT_NAME: "",
    MSG91_VAR_CLIENT: "",
    MSG91_VAR_OTP: "",
    NEXT_DIST_DIR: ".next",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}
