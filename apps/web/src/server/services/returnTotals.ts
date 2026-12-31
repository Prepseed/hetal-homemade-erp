/**
 * What has come back, added up: credit notes by order and debit notes by purchase. A note sits beside the payments, so
 * the "paid" kept on an order or a purchase includes it: whatever shows money paid takes these off. Amounts are
 * encrypted in the database, so they are added here.
 */
import { between, inArray } from "drizzle-orm";
import { db, type Executor } from "../db/client";
import { purchaseReturns, salesReturns } from "../db/schema";

function totals(rows: readonly { id: string; paise: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.id, (out.get(r.id) ?? 0) + r.paise);
  return out;
}

/** By order id: what credit notes have taken off. Every order with one, or only those asked about. */
export async function creditedByOrder(orderIds?: readonly string[], executor: Executor = db()): Promise<Map<string, number>> {
  if (orderIds && !orderIds.length) return new Map();
  const query = executor.select({ id: salesReturns.orderId, paise: salesReturns.totalPaise }).from(salesReturns);
  return totals(await (orderIds ? query.where(inArray(salesReturns.orderId, [...orderIds])) : query));
}

/** By purchase id: what debit notes have taken off. */
export async function returnedByPurchase(executor: Executor = db()): Promise<Map<string, number>> {
  return totals(await executor.select({ id: purchaseReturns.purchaseId, paise: purchaseReturns.totalPaise }).from(purchaseReturns));
}

/** Credit notes dated in a period, by date. Sales count on the date needed; what comes back counts on the day it came. */
export async function salesReturnsByDate(from: string, to: string, executor: Executor = db()): Promise<Map<string, number>> {
  const rows = await executor.select({ date: salesReturns.date, paise: salesReturns.totalPaise }).from(salesReturns).where(between(salesReturns.date, from, to));
  return totals(rows.map((r) => ({ id: r.date, paise: r.paise })));
}
