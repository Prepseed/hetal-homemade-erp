/** An order leaving the shop takes its sweets and their boxes out of stock; one that comes back puts them in again. */
import { orderNeeds, packingNeeds, type PricedLine } from "@hetal/core";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../db/client";
import { boms, orders } from "../db/schema";
import { getCatalogue } from "./catalogue";
import { putBack, takeMany, type Issue } from "./stock";

/** Call inside the transaction that hands the order over (or finalises a counter bill). Does nothing a second time. */
export async function takeForOrder(tx: Tx, order: { id: string; orderNo: string; lines: PricedLine[]; stockOutAt: Date | null }, byName: string): Promise<void> {
  if (order.stockOutAt) return;
  const ref = { type: "order" as const, id: order.id, label: order.orderNo };
  const catalogue = await getCatalogue(tx);
  const issues = new Map<string, Issue>();
  const add = (issue: Issue) => {
    const key = `${issue.kind}:${issue.itemId}:${issue.reason}`;
    const found = issues.get(key);
    if (found) found.qty += issue.qty;
    else issues.set(key, issue);
  };

  for (const [itemId, qty] of orderNeeds(order.lines, catalogue).qty) add({ kind: "product", itemId, qty, reason: "sold", ref, byName });

  const boxes = packingNeeds(order.lines);
  if (boxes.size) {
    const packing = await tx
      .select()
      .from(boms)
      .where(and(eq(boms.kind, "packing"), eq(boms.isActive, true), inArray(boms.packKey, [...boxes.keys()])));
    for (const bom of packing) {
      for (const line of bom.lines) add({ kind: line.kind, itemId: line.itemId, qty: line.qty * boxes.get(bom.packKey!)!, reason: "packed", ref, byName });
    }
  }

  await takeMany(tx, [...issues.values()]);
  await tx.update(orders).set({ stockOutAt: new Date() }).where(eq(orders.id, order.id));
}

export async function returnForOrder(tx: Tx, orderId: string, byName: string, note = "Came back undelivered"): Promise<void> {
  await putBack(tx, "order", orderId, byName, note);
  await tx.update(orders).set({ stockOutAt: null }).where(eq(orders.id, orderId));
}
