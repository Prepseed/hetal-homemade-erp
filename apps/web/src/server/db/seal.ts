/** Encrypts values written before their column was sealed. Safe to run again: sealed values are skipped. */
import { eq, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { db } from "./client";
import { boxTypes, customers, enquiries, invoices, orderLinks, orders, payments, products, replies, settings } from "./schema";

type Table = PgTable & { id: PgColumn };

const SEALED: [Table, string[]][] = [
  [settings, ["data"]],
  [products, ["name", "price250Paise", "price500Paise", "price1000Paise", "price300Paise", "priceEachPaise", "unitLabel", "piecesPer250g", "description", "tags", "imageUrl", "priceNote", "shelfLifeMinDays", "shelfLifeMaxDays", "ingredients", "chocolateContent"]],
  [boxTypes, ["name", "pricePaise", "imageUrl", "contents"]],
  [customers, ["name"]],
  [orders, ["customerName", "lines", "itemsTotalPaise", "deliveryFeePaise", "totalPaise", "paidPaise"]],
  [payments, ["amountPaise"]],
  [invoices, ["totalPaise", "taxPaise"]],
  [replies, ["title", "keywords", "body"]],
  [enquiries, ["name"]],
  [orderLinks, ["name"]],
];

export async function sealExisting(): Promise<number> {
  return db().transaction(async (tx) => {
    let done = 0;
    for (const [table, keys] of SEALED) {
      for (const key of keys) {
        const column = (table as unknown as Record<string, PgColumn>)[key]!;
        // Raw values, not through the column type: this is about what is actually stored.
        const rows = await tx
          .select({ id: table.id, raw: sql<string | null>`${column}` })
          .from(table as PgTable)
          .where(sql`${column} is not null and ${column} not like 'v1:%'`);
        for (const row of rows) {
          const value = column.mapToDriverValue(column.mapFromDriverValue(row.raw!));
          await tx
            .update(table as PgTable)
            .set({ [key]: sql`${value}` })
            .where(eq(table.id, row.id));
          done++;
        }
      }
    }
    return done;
  });
}
