/**
 * Money: what has come in, what delivery people are still holding, and what is still owed. Amounts are encrypted in
 * the database, so everything is added up here.
 */
import {
  CREDIT_NOTE,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  addDays,
  formatMoney,
  todayIso,
  type CollectionRow,
  type Collections,
  type DueRow,
  type Fulfilment,
  type PaymentChannel,
  type PaymentMethod,
  type PaymentPromise,
} from "@hetal/core";
import { and, desc, eq, gte, inArray, isNull, lt, ne, type SQL } from "drizzle-orm";
import type { AuthUser } from "../auth/sessions";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { orders, payments } from "../db/schema";
import { conflict } from "../http/errors";
import { changed } from "../realtime";
import { audit } from "./audit";
import { openPromises } from "./promises";
import { creditedByOrder } from "./returnTotals";
import { endOfDay, startOfDay } from "./util";

async function readPayments(where: SQL | undefined): Promise<CollectionRow[]> {
  const rows = await db()
    .select({ payment: payments, orderNo: orders.orderNo, customerName: orders.customerName, fulfilment: orders.fulfilment })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    // A credit note stands among the payments but no money came in.
    .where(and(ne(payments.method, CREDIT_NOTE), where))
    .orderBy(desc(payments.createdAt));
  return rows.map(({ payment: p, orderNo, customerName, fulfilment }) => ({
    id: p.id,
    at: p.createdAt.toISOString(),
    orderRef: encryptId(p.orderId),
    orderNo,
    customerName,
    fulfilment: fulfilment as Fulfilment,
    method: p.method as PaymentMethod,
    amountPaise: p.amountPaise,
    reference: p.reference ?? "",
    channel: (p.channel ?? "store") as PaymentChannel,
    collectedBy: p.collectedBy ?? p.receivedBy,
    recordedBy: p.receivedBy,
    handedInAt: p.handedInAt?.toISOString() ?? null,
    handedInBy: p.handedInBy,
  }));
}

/** Payments received between two dates in India, inclusive, newest first. */
export function listCollections({ from, to }: { from: string; to: string }): Promise<CollectionRow[]> {
  return readPayments(and(gte(payments.createdAt, startOfDay(from)), lt(payments.createdAt, endOfDay(to))));
}

/** Every payment on these orders, newest first. */
export async function collectionsFor(orderIds: readonly string[]): Promise<CollectionRow[]> {
  return orderIds.length ? readPayments(inArray(payments.orderId, [...orderIds])) : [];
}

interface Unpaid {
  row: DueRow;
  delivered: boolean;
}

async function unpaid(promises: PaymentPromise[]): Promise<Unpaid[]> {
  const booked = await db()
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      customerId: orders.customerId,
      customerName: orders.customerName,
      phone: orders.phone,
      requiredDate: orders.requiredDate,
      fulfilment: orders.fulfilment,
      totalPaise: orders.totalPaise,
      paidPaise: orders.paidPaise,
      handoverAt: orders.handoverAt,
      handoverAgent: orders.handoverAgent,
      collectOnDelivery: orders.collectOnDelivery,
      deliveryStatus: orders.deliveryStatus,
      extras: orders.extras,
    })
    .from(orders)
    .where(eq(orders.status, "confirmed"));
  // Earliest first, so the first one met for an order is the one to show.
  const promised = new Map<string, PaymentPromise>();
  for (const p of promises) if (!promised.has(p.orderRef)) promised.set(p.orderRef, p);

  const credited = await creditedByOrder();
  return booked
    .filter((o) => o.totalPaise > o.paidPaise)
    .sort((a, z) => a.requiredDate.localeCompare(z.requiredDate) || a.orderNo.localeCompare(z.orderNo))
    .map((o) => {
      const orderRef = encryptId(o.id);
      const delivery = o.fulfilment === "delivery";
      return {
        delivered: o.deliveryStatus === "delivered",
        row: {
          orderRef,
          orderNo: o.orderNo,
          customerRef: encryptId(o.customerId),
          customerName: o.customerName,
          phone: o.phone,
          requiredDate: o.requiredDate,
          fulfilment: o.fulfilment as Fulfilment,
          // Net of what came back, so what is paid is money and the three still add up.
          totalPaise: o.totalPaise - (credited.get(o.id) ?? 0),
          paidPaise: o.paidPaise - (credited.get(o.id) ?? 0),
          returnedPaise: credited.get(o.id) ?? 0,
          duePaise: o.totalPaise - o.paidPaise,
          handedOver: Boolean(o.handoverAt),
          collectOnDelivery: delivery && o.collectOnDelivery,
          deliveryPerson: delivery ? (o.handoverAgent ?? "") : "",
          paymentDueDate: o.extras?.paymentDueDate ?? "",
          promise: promised.get(orderRef) ?? null,
        },
      };
    });
}

/** Unpaid balances on confirmed orders, earliest required date first. */
export async function listDues(): Promise<DueRow[]> {
  return (await unpaid(await openPromises())).map((u) => u.row);
}

const total = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((sum, row) => sum + value(row), 0);
const amountOf = (rows: readonly CollectionRow[]) => total(rows, (r) => r.amountPaise);

export async function collections({ from, to }: { from: string; to: string }): Promise<Collections> {
  const today = todayIso();
  const promises = await openPromises();
  const [received, withDelivery, owed] = await Promise.all([
    listCollections({ from, to }),
    readPayments(and(eq(payments.channel, "delivery"), isNull(payments.handedInAt))),
    unpaid(promises),
  ]);

  const people = new Map<string, Collections["byPerson"][number]>();
  const person = (name: string) => {
    const found = people.get(name) ?? { name, amountPaise: 0, count: 0, pendingPaise: 0 };
    people.set(name, found);
    return found;
  };
  for (const r of received) {
    const p = person(r.collectedBy);
    p.amountPaise += r.amountPaise;
    p.count++;
  }
  for (const r of withDelivery) person(r.collectedBy).pendingPaise += r.amountPaise;

  const byDate = new Map<string, number>();
  for (const r of received) {
    const date = todayIso(new Date(r.at));
    byDate.set(date, (byDate.get(date) ?? 0) + r.amountPaise);
  }
  const daily: Collections["daily"] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) daily.push({ date, amountPaise: byDate.get(date) ?? 0 });

  return {
    from,
    to,
    totals: {
      receivedPaise: amountOf(received),
      count: received.length,
      withDeliveryPaise: amountOf(withDelivery),
      toCollectOnDeliveryPaise: total(
        owed.filter((u) => u.row.collectOnDelivery && !u.delivered),
        (u) => u.row.duePaise,
      ),
      duePaise: total(owed, (u) => u.row.duePaise),
      overduePromises: promises.filter((p) => p.dueDate < today).length,
      promisesDueToday: promises.filter((p) => p.dueDate === today).length,
    },
    byMethod: PAYMENT_METHODS.map((key) => {
      const rows = received.filter((r) => r.method === key);
      return { key, amountPaise: amountOf(rows), count: rows.length };
    }),
    byPerson: [...people.values()].sort((a, z) => z.amountPaise - a.amountPaise || z.pendingPaise - a.pendingPaise || a.name.localeCompare(z.name)),
    daily,
    received,
    withDelivery,
    dues: owed.map((u) => u.row),
    promises,
  };
}

/** Money taken at the door has reached the office. Payments already handed in are left as they are. */
export async function handIn(paymentIds: string[], user: AuthUser): Promise<{ count: number }> {
  const count = await db().transaction(async (tx) => {
    const done = await tx
      .update(payments)
      .set({ handedInAt: new Date(), handedInBy: user.name })
      .where(and(inArray(payments.id, paymentIds), eq(payments.channel, "delivery"), isNull(payments.handedInAt)))
      .returning();
    if (!done.length) throw conflict("This money has already been handed in");
    const numbers = new Map(
      (
        await tx
          .select({ id: orders.id, orderNo: orders.orderNo })
          .from(orders)
          .where(
            inArray(
              orders.id,
              done.map((p) => p.orderId),
            ),
          )
      ).map((o) => [o.id, o.orderNo]),
    );
    for (const p of done) {
      await audit(tx, user, {
        module: "payment",
        recordId: p.orderId,
        label: numbers.get(p.orderId) ?? "",
        action: "Money handed in",
        changes: [
          { field: "Amount", from: "", to: formatMoney(p.amountPaise) },
          { field: "Method", from: "", to: PAYMENT_METHOD_LABELS[p.method as PaymentMethod] },
          { field: "Collected by", from: "", to: p.collectedBy ?? p.receivedBy },
          { field: "Handed in", from: "No", to: "Yes" },
        ],
      });
    }
    return done.length;
  });
  changed("orders");
  return { count };
}
