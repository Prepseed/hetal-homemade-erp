/**
 * Payment commitments: an amount a customer has said they will pay on an order, by a date, and who is reminded. Every
 * change lands in the order's trail, and money that covers a commitment closes it as kept. Amounts are encrypted, so
 * they are added up here.
 */
import { CREDIT_NOTE, formatDay, formatMoney, timeLabel, todayIso, type PaymentPromise, type PromiseStatus, type promiseSchema, type promiseUpdateSchema } from "@hetal/core";
import { and, asc, eq, inArray, lte, ne, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { AuthUser } from "../auth/sessions";
import { encryptId } from "../crypto/idParam";
import { db, type Tx } from "../db/client";
import { orderEvents, orders, paymentPromises, payments, users } from "../db/schema";
import { conflict, forbidden, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { activePerson } from "./people";
import { clockTime, isRealDate } from "./util";

type Row = typeof paymentPromises.$inferSelect;

/* ---------------------------------------------------------------- reading */

const when = (date: string, time: string) => `${formatDay(date)}${time ? `, ${timeLabel(time)}` : ""}`;

/** Earliest first; on one day, those with a time come before those due at any time. */
const byDue = (a: { dueDate: string; dueTime: string }, z: { dueDate: string; dueTime: string }) =>
  a.dueDate.localeCompare(z.dueDate) || (a.dueTime || "24:00").localeCompare(z.dueTime || "24:00");

async function read(where: SQL | undefined): Promise<PaymentPromise[]> {
  const rows = await db()
    .select({ promise: paymentPromises, orderNo: orders.orderNo, customerName: orders.customerName, phone: orders.phone, assignedName: users.name })
    .from(paymentPromises)
    .innerJoin(orders, eq(orders.id, paymentPromises.orderId))
    .leftJoin(users, eq(users.id, paymentPromises.assignedTo))
    .where(where)
    .orderBy(asc(paymentPromises.createdAt));
  return rows.map(({ promise: p, orderNo, customerName, phone, assignedName }) => ({
    id: p.id,
    orderRef: encryptId(p.orderId),
    orderNo,
    customerRef: encryptId(p.customerId),
    customerName,
    phone,
    amountPaise: p.amountPaise,
    dueDate: p.dueDate,
    dueTime: p.dueTime,
    assignedTo: p.assignedTo,
    assignedName: assignedName ?? "",
    note: p.note ?? "",
    status: p.status as PromiseStatus,
    createdBy: p.createdBy,
    createdAt: p.createdAt.toISOString(),
    closedBy: p.closedBy,
    closedAt: p.closedAt?.toISOString() ?? null,
  }));
}

/** Open commitments, earliest first. */
export async function openPromises(extra?: SQL): Promise<PaymentPromise[]> {
  return (await read(and(eq(paymentPromises.status, "open"), extra))).sort(byDue);
}

/** Every commitment of a customer or an order: the open ones first, then the closed ones, newest first. */
export async function promisesFor(filter: { customerId?: string; orderId?: string }): Promise<PaymentPromise[]> {
  if (!filter.customerId && !filter.orderId) return [];
  const list = await read(
    and(filter.customerId ? eq(paymentPromises.customerId, filter.customerId) : undefined, filter.orderId ? eq(paymentPromises.orderId, filter.orderId) : undefined),
  );
  const open = list.filter((p) => p.status === "open").sort(byDue);
  const closed = list.filter((p) => p.status !== "open").sort((a, z) => (z.closedAt ?? "").localeCompare(a.closedAt ?? ""));
  return [...open, ...closed];
}

const asked = (value: string | undefined) => value === "1" || value === "true";

/** `?mine=1&due=1`. Without `billing`, a person sees only what they are reminded of. */
export function listPromises(query: Record<string, string>, user: AuthUser): Promise<PaymentPromise[]> {
  const own = asked(query.mine) || !user.permissions.includes("billing");
  return openPromises(and(own ? eq(paymentPromises.assignedTo, user.id) : undefined, asked(query.due) ? lte(paymentPromises.dueDate, todayIso()) : undefined));
}

/* ---------------------------------------------------------------- writing */

async function trail(tx: Tx, orderId: string, by: string, text: string): Promise<void> {
  await tx.insert(orderEvents).values({ orderId, type: "promise", text, userName: by });
}

function checkDue(date: string, time: string): void {
  if (!isRealDate(date)) throw invalid("Choose a date", { dueDate: "Choose a date" });
  if (date < todayIso()) throw invalid("That date has passed", { dueDate: "That date has passed" });
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw invalid("Choose a time", { dueTime: "Choose a time" });
}

async function reminderName(tx: Tx, userId: string | null): Promise<string> {
  if (!userId) return "the billing desk";
  const person = await activePerson(tx, userId);
  if (!person) throw invalid("That person is not on the staff list", { assignedTo: "Choose from the list" });
  return person.name;
}

async function close(tx: Tx, promise: Row, status: "kept" | "cancelled", by: string, why = ""): Promise<void> {
  await tx.update(paymentPromises).set({ status, closedBy: by, closedAt: new Date() }).where(eq(paymentPromises.id, promise.id));
  await trail(tx, promise.orderId, by, `Commitment of ${formatMoney(promise.amountPaise)} for ${when(promise.dueDate, promise.dueTime)} ${status}${why ? `: ${why}` : ""}`);
}

export async function createPromise(orderId: string, input: z.output<typeof promiseSchema>, user: AuthUser): Promise<void> {
  await db().transaction(async (tx) => {
    const [order] = await tx
      .select({ status: orders.status, customerId: orders.customerId, totalPaise: orders.totalPaise, paidPaise: orders.paidPaise })
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update");
    if (!order) throw notFound("That order");
    if (order.status === "cancelled") throw conflict("This order is cancelled");
    const balance = order.totalPaise - order.paidPaise;
    if (balance <= 0) throw conflict("This order is paid in full");
    if (input.amountPaise > balance) throw invalid(`Only ${formatMoney(balance)} is due`, { amountPaise: `Only ${formatMoney(balance)} is due` });
    checkDue(input.dueDate, input.dueTime);
    const name = await reminderName(tx, input.assignedTo);
    await tx.insert(paymentPromises).values({
      orderId,
      customerId: order.customerId,
      amountPaise: input.amountPaise,
      dueDate: input.dueDate,
      dueTime: input.dueTime,
      assignedTo: input.assignedTo,
      note: input.note || null,
      createdBy: user.name,
    });
    await trail(tx, orderId, user.name, `Commitment to pay ${formatMoney(input.amountPaise)} by ${when(input.dueDate, input.dueTime)}. Reminder for ${name}`);
  });
  changed("orders");
}

export async function updatePromise(id: string, input: z.output<typeof promiseUpdateSchema>, user: AuthUser): Promise<PaymentPromise> {
  await db().transaction(async (tx) => {
    const [found] = await tx.select({ orderId: paymentPromises.orderId }).from(paymentPromises).where(eq(paymentPromises.id, id));
    if (!found) throw notFound("That commitment");
    // The order first, then the commitment: a payment takes them in the same order, so neither can block the other for good.
    await tx.select({ id: orders.id }).from(orders).where(eq(orders.id, found.orderId)).for("update");
    const [promise] = await tx.select().from(paymentPromises).where(eq(paymentPromises.id, id)).for("update");
    if (!promise) throw notFound("That commitment");
    if (!user.permissions.includes("billing") && promise.assignedTo !== user.id) throw forbidden("Only the person reminded, or billing, can change this");
    if (promise.status !== "open") throw conflict("This commitment is already closed");

    if (input.action !== "reschedule") {
      await close(tx, promise, input.action === "kept" ? "kept" : "cancelled", user.name);
      return;
    }
    checkDue(input.dueDate, input.dueTime);
    const name = await reminderName(tx, input.assignedTo);
    await tx
      .update(paymentPromises)
      .set({ dueDate: input.dueDate, dueTime: input.dueTime, assignedTo: input.assignedTo, note: input.note || null, remindedAt: null })
      .where(eq(paymentPromises.id, id));
    await trail(
      tx,
      promise.orderId,
      user.name,
      `Commitment of ${formatMoney(promise.amountPaise)} moved from ${when(promise.dueDate, promise.dueTime)} to ${when(input.dueDate, input.dueTime)}. Reminder for ${name}`,
    );
  });
  changed("orders");
  return (await read(eq(paymentPromises.id, id)))[0]!;
}

/* ------------------------------------------ what the order book calls */

/**
 * After money is received, inside the same transaction: closes the commitments it covers. Money received since a
 * commitment was made counts towards it (the earliest due takes it first); a paid-up order keeps them all.
 */
export async function settlePromises(tx: Tx, order: { id: string; totalPaise: number; paidPaise: number }, by: string): Promise<void> {
  const list = await tx
    .select()
    .from(paymentPromises)
    .where(and(eq(paymentPromises.orderId, order.id), inArray(paymentPromises.status, ["open", "kept"])));
  if (!list.some((p) => p.status === "open")) return;
  const received = (await tx.select({ amountPaise: payments.amountPaise, at: payments.createdAt }).from(payments).where(and(eq(payments.orderId, order.id), ne(payments.method, CREDIT_NOTE))).orderBy(asc(payments.createdAt))).map((p) => ({
    at: p.at,
    left: p.amountPaise,
  }));
  const cleared = order.paidPaise >= order.totalPaise;
  for (const promise of list.sort(byDue)) {
    let needed = promise.amountPaise;
    for (const money of received) {
      if (money.at < promise.createdAt) continue;
      const taken = Math.min(needed, money.left);
      needed -= taken;
      money.left -= taken;
    }
    if (promise.status === "open" && (cleared || needed <= 0)) await close(tx, promise, "kept", by);
  }
}

/** The order was cancelled, or an amendment left nothing to pay. */
export async function cancelPromises(tx: Tx, orderId: string, by: string, why: string): Promise<void> {
  const open = await tx
    .select()
    .from(paymentPromises)
    .where(and(eq(paymentPromises.orderId, orderId), eq(paymentPromises.status, "open")));
  for (const promise of open) await close(tx, promise, "cancelled", by, why);
}

/** An amendment can move an order to another customer (a corrected number): its commitments go with it. */
export async function movePromises(tx: Tx, orderId: string, customerId: string): Promise<void> {
  await tx
    .update(paymentPromises)
    .set({ customerId })
    .where(and(eq(paymentPromises.orderId, orderId), ne(paymentPromises.customerId, customerId)));
}

/* ------------------------------------------ what the reminder job calls */

const REMIND_AGAIN_MS = 3 * 3_600_000;

export interface DueReminder {
  id: string;
  orderId: string;
  orderNo: string;
  amountPaise: number;
  dueDate: string;
  dueTime: string;
  /** Null when nobody is named, or their account is switched off. */
  userId: string | null;
}

/** Open commitments that have fallen due and have not been mentioned in the last three hours. */
export async function dueReminders(now: Date = new Date()): Promise<DueReminder[]> {
  const today = todayIso(now);
  const time = clockTime(now);
  const rows = await db()
    .select({ promise: paymentPromises, orderNo: orders.orderNo, active: users.isActive })
    .from(paymentPromises)
    .innerJoin(orders, eq(orders.id, paymentPromises.orderId))
    .leftJoin(users, eq(users.id, paymentPromises.assignedTo))
    .where(and(eq(paymentPromises.status, "open"), lte(paymentPromises.dueDate, today)));
  return (
    rows
      .filter(({ promise: p }) => p.dueDate < today || !p.dueTime || p.dueTime <= time)
      // A minute's grace: a job that starts a moment early must not slip to the run after.
      .filter(({ promise: p }) => !p.remindedAt || now.getTime() - p.remindedAt.getTime() >= REMIND_AGAIN_MS - 60_000)
      .map(({ promise: p, orderNo, active }) => ({ id: p.id, orderId: p.orderId, orderNo, amountPaise: p.amountPaise, dueDate: p.dueDate, dueTime: p.dueTime, userId: active ? p.assignedTo : null }))
      .sort(byDue)
  );
}

export async function markReminded(ids: string[], at: Date = new Date()): Promise<void> {
  if (ids.length) await db().update(paymentPromises).set({ remindedAt: at }).where(inArray(paymentPromises.id, ids));
}
