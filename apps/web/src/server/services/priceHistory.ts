/**
 * Price history is the price part of the audit log: saving a sweet or box records each price that moved under one of
 * the labels below, so there is one source of truth.
 */
import type { PriceHistoryRow } from "@hetal/core";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, type Executor } from "../db/client";
import { auditLog } from "../db/schema";

/** Field of the product or box -> the label its changes are recorded under. Use these in `diff` when saving. */
export const PRODUCT_PRICE_LABELS = {
  price250Paise: "250 g price",
  price300Paise: "300 g price",
  price500Paise: "500 g price",
  price1000Paise: "1 kg price",
  priceEachPaise: "Price each",
} as const;
export const BOX_PRICE_LABELS = { pricePaise: "Box price" } as const;

const PRICE_LABELS = new Set<string>([...Object.values(PRODUCT_PRICE_LABELS), ...Object.values(BOX_PRICE_LABELS)]);

export type ItemPriceChange = PriceHistoryRow & { recordId: string; item: string };

/** Newest first. The first price of a new item appears with an empty `from`. */
export async function priceHistory(module: "product" | "box", ids: readonly string[], executor: Executor = db()): Promise<ItemPriceChange[]> {
  if (!ids.length) return [];
  const rows = await executor
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.module, module), inArray(auditLog.recordId, [...ids])))
    .orderBy(desc(auditLog.createdAt));
  return rows.flatMap((r) =>
    r.changes
      .filter((c) => PRICE_LABELS.has(c.field))
      .map((c, i) => ({ id: `${r.id}:${i}`, at: r.createdAt.toISOString(), by: r.byName, field: c.field, from: c.from, to: c.to, recordId: r.recordId!, item: r.label })),
  );
}
