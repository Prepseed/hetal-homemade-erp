/** The Production Packing Sheet for a date, and whether it changed since it was last printed. */
import crypto from "node:crypto";
import { buildSheetTotals, type ProductionSheet } from "@hetal/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/client";
import { orders, sheetPrints } from "../db/schema";
import { getCatalogue } from "./catalogue";

export async function productionSheet(date: string): Promise<ProductionSheet> {
  const [confirmed, waiting, prints, catalogue] = await Promise.all([
    db()
      .select({ lines: orders.lines })
      .from(orders)
      .where(and(eq(orders.requiredDate, date), eq(orders.status, "confirmed"), eq(orders.channel, "order"))),
    db()
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.requiredDate, date), inArray(orders.status, ["draft", "on_hold", "awaiting_approval"]))),
    db().select().from(sheetPrints).where(eq(sheetPrints.date, date)).orderBy(desc(sheetPrints.printedAt)).limit(1),
    getCatalogue(),
  ]);
  const totals = buildSheetTotals(confirmed, catalogue);
  const last = prints[0];
  return {
    date,
    ...totals,
    orderCount: confirmed.length,
    unconfirmedCount: waiting.length,
    lastPrintedAt: last?.printedAt.toISOString() ?? null,
    changedSincePrint: Boolean(last && last.hash !== hashOf(totals)),
  };
}

/** What the kitchen has to make. An item's code being typed in is not a change to it. */
const hashOf = (totals: Pick<ProductionSheet, "rows" | "specialBoxes">) =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify([totals.rows.map(({ code: _code, ...row }) => row), totals.specialBoxes]))
    .digest("hex");

export async function markSheetPrinted(date: string, userName: string): Promise<void> {
  const sheet = await productionSheet(date);
  await db()
    .insert(sheetPrints)
    .values({ date, hash: hashOf(sheet), printedBy: userName });
}
