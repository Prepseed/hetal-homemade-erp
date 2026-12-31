/** What finished stock is free to sell, what is set aside for orders, and what has to be made. */
import { CATEGORY_LABELS, addDays, orderNeeds, stockUnit, todayIso, type AvailabilityRow, type Category } from "@hetal/core";
import { and, asc, eq, gte, isNull, lte, ne } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db, type Executor } from "../db/client";
import { orders } from "../db/schema";
import { getCatalogue } from "./catalogue";
import { levelOf, stockLevels } from "./stock";

export async function availability(executor: Executor = db(), today: string = todayIso()): Promise<AvailabilityRow[]> {
  const [catalogue, levels, booked] = await Promise.all([
    getCatalogue(executor),
    stockLevels(executor, { kind: "product" }),
    executor
      .select({ id: orders.id, orderNo: orders.orderNo, customerName: orders.customerName, status: orders.status, requiredDate: orders.requiredDate, lines: orders.lines })
      .from(orders)
      // A week back, like the work queues: an older order never marked handed over must not hold stock for ever.
      .where(and(eq(orders.channel, "order"), ne(orders.status, "cancelled"), isNull(orders.handoverAt), isNull(orders.stockOutAt), gte(orders.requiredDate, addDays(today, -7)), lte(orders.requiredDate, addDays(today, 7))))
      .orderBy(asc(orders.requiredDate), asc(orders.orderNo)),
  ]);

  const rows = new Map<string, AvailabilityRow>(
    catalogue.products.map((p) => {
      const onHandQty = levelOf(levels, { kind: "product", itemId: p.id }).qty;
      return [
        p.id,
        {
          productId: p.id,
          code: p.code,
          name: p.name,
          group: CATEGORY_LABELS[p.category as Category] ?? p.category,
          unit: stockUnit(p),
          onHandQty,
          blockedQty: 0,
          freeQty: 0,
          toMakeQty: 0,
          upcomingQty: 0,
          unconfirmedQty: 0,
          days: [],
          blockedFor: [],
          minQty: p.minStockQty ?? null,
          low: false,
          isActive: p.isActive,
        },
      ];
    }),
  );

  for (const order of booked) {
    for (const [productId, qty] of orderNeeds(order.lines, catalogue).qty) {
      const row = rows.get(productId);
      if (!row) continue;
      if (order.status !== "confirmed") row.unconfirmedQty += qty;
      else if (order.requiredDate <= today) {
        row.blockedQty += qty;
        row.blockedFor.push({ orderRef: encryptId(order.id), orderNo: order.orderNo, customerName: order.customerName, requiredDate: order.requiredDate, qty });
      } else {
        row.upcomingQty += qty;
        const day = row.days.find((d) => d.date === order.requiredDate);
        if (day) day.qty += qty;
        else row.days.push({ date: order.requiredDate, qty });
      }
    }
  }

  return [...rows.values()]
    .map((row) => {
      const freeQty = Math.max(0, row.onHandQty - row.blockedQty);
      return { ...row, freeQty, toMakeQty: Math.max(0, row.blockedQty - Math.max(0, row.onHandQty)), low: row.minQty !== null && freeQty < row.minQty };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
