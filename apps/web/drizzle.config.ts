import "dotenv/config";
import { defineConfig } from "drizzle-kit";

/** Schema files use relative imports only: drizzle-kit loads them outside Next/tsx. */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
