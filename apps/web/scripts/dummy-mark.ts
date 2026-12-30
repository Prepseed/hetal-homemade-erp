/** What tells the dummy rows from the real ones: every id `yarn dummy:add` writes begins with this. */
import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

export const DUMMY_MARK = "da7a0000";
export const markedDummy = (column: PgColumn): SQL => sql`${column}::text like ${`${DUMMY_MARK}-%`}`;
