/**
 * What was not charged at list price: lines given free, and lines sold at a price typed for them. The report goes by the
 * date the order is needed and counts confirmed orders, as the sales figures do. Items and amounts are encrypted, so
 * they are worked out here.
 */
import { bookedListPrice, formatMoney, freeValue, hasOwnPrice, totalBoxes, whollyFree, type GivenAway, type PricedLine } from "@hetal/core";
import { and, between, desc, eq } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { orders } from "../db/schema";

const items = (lines: readonly PricedLine[]) => lines.map((l) => `${l.boxes} × ${l.title}`).join(", ");

/** For an order's history and a bill's trail: what was free, priced by hand or brought by a coupon. */
export function priceNotes(lines: readonly PricedLine[], reason: string): string[] {
  const free = lines.filter((l) => l.complimentary);
  const own = lines.filter(hasOwnPrice);
  const coupon = lines.find((l) => l.coupon)?.coupon;
  return [
    free.length ? `free: ${items(free)} (${reason})` : "",
    own.length ? `own price: ${own.map((l) => `${l.title} ${formatMoney(bookedListPrice(l))} → ${formatMoney(l.unitPricePaise)}`).join(", ")}` : "",
    coupon ? `coupon ${coupon}` : "",
  ].filter(Boolean);
}

export async function givenAway(range: { from: string; to: string }): Promise<GivenAway> {
  const rows = await db()
    .select({ id: orders.id, orderNo: orders.orderNo, date: orders.requiredDate, customerName: orders.customerName, lines: orders.lines, extras: orders.extras, createdBy: orders.createdBy })
    .from(orders)
    .where(and(between(orders.requiredDate, range.from, range.to), eq(orders.status, "confirmed")))
    .orderBy(desc(orders.requiredDate), desc(orders.createdAt));

  const found: GivenAway = { free: [], ownPrices: [] };
  for (const o of rows) {
    const orderRef = encryptId(o.id);
    const about = { orderRef, orderNo: o.orderNo, date: o.date, customerName: o.customerName };
    const given = o.lines.filter((l) => l.complimentary);
    if (given.length) {
      found.free.push({
        ...about,
        items: items(given),
        boxes: totalBoxes(given),
        listPaise: freeValue(given) + (o.extras?.complimentaryDeliveryPaise ?? 0),
        whole: whollyFree(o.lines),
        reason: o.extras?.complimentaryReason ?? "",
        by: [...new Set(given.map((l) => l.priceBy || o.createdBy))].join(", "),
      });
    }
    for (const line of o.lines.filter(hasOwnPrice)) {
      found.ownPrices.push({
        ...about,
        key: `${orderRef}:${line.id}`,
        item: line.title,
        boxes: line.boxes,
        listPaise: bookedListPrice(line),
        pricePaise: line.unitPricePaise,
        savedPaise: (bookedListPrice(line) - line.unitPricePaise) * line.boxes,
        by: line.priceBy || o.createdBy,
      });
    }
  }
  return found;
}
