import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env";
import * as schema from "./schema";

type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Executor = Database | Tx;

// One pool per process: Next re-evaluates modules in development, so it lives on globalThis.
const store = globalThis as unknown as { hetalDb?: { pool: Pool; db: Database } };

function create() {
  const e = env();
  const pool = new Pool({ connectionString: e.DATABASE_URL, max: 10, ssl: e.DATABASE_SSL ? { rejectUnauthorized: true } : undefined });
  return { pool, db: drizzle(pool, { schema, casing: "snake_case" }) };
}

export function db(): Database {
  return (store.hetalDb ??= create()).db;
}

export async function closeDb(): Promise<void> {
  await store.hetalDb?.pool.end();
  store.hetalDb = undefined;
}
