/** Local delivery: every delivery order required in a period, with where it has got to. */
import type { DeliveryRow } from "@hetal/core";
import { and, asc, between, eq, ne } from "drizzle-orm";
import { db } from "../db/client";
import { orders } from "../db/schema";
import { getCatalogue } from "./catalogue";
import { deliveryOf, summarise } from "./orders";

/** By required date. `userId` keeps only what that person is delivering. */
export async function listDeliveries(range: { from: string; to: string }, userId?: string): Promise<DeliveryRow[]> {
  const [rows, catalogue] = await Promise.all([
    db()
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.fulfilment, "delivery"),
          ne(orders.status, "cancelled"),
          between(orders.requiredDate, range.from, range.to),
          userId ? eq(orders.deliveryUserId, userId) : undefined,
        ),
      )
      .orderBy(asc(orders.requiredDate), asc(orders.requiredTime), asc(orders.orderNo)),
    getCatalogue(),
  ]);
  return rows.map((o) => ({
    ...summarise(o, catalogue),
    address: o.address ?? "",
    // Every row here is a delivery, so it has this.
    delivery: deliveryOf(o)!,
    duePaise: Math.max(0, o.totalPaise - o.paidPaise),
  }));
}
