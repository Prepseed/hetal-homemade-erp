import "dotenv/config";
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDb, db } from "../src/server/db/client";
import { sealExisting } from "../src/server/db/seal";

await migrate(db(), { migrationsFolder: path.resolve("drizzle") });
const sealed = await sealExisting();
console.log(`> Database is up to date${sealed ? ` (${sealed} older values encrypted)` : ""}`);
await closeDb();
