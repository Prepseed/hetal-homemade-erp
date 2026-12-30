/**
 * Orders written by hand. A page is saved on its own and waits until it is typed up as an order (or thrown away), or
 * is saved together with the order it was written for. Either way it stays with that order.
 */
import { inkedPages, type InkPage, type WaitingPage } from "@hetal/core";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import type { AuthUser } from "../auth/sessions";
import { encryptId, resolveId } from "../crypto/idParam";
import { db, type Tx } from "../db/client";
import { writtenOrders } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { changed, notice } from "../realtime";
import { audit } from "./audit";
import { writtenNotice } from "./notices";

/** Not yet an order, and not thrown away. */
const waiting = () => and(isNull(writtenOrders.orderId), isNull(writtenOrders.discardedAt));
const gone = () => conflict("That written order has already been typed up or discarded");

function idOf(ref: string): string {
  const id = resolveId(ref);
  if (!id) throw notFound("That written order");
  return id;
}

export async function listWaiting(): Promise<WaitingPage[]> {
  const rows = await db().select().from(writtenOrders).where(waiting()).orderBy(desc(writtenOrders.createdAt)).limit(100);
  return rows.map((r) => ({ ref: encryptId(r.id), pages: r.pages, writtenBy: r.writtenBy, writtenAt: r.createdAt.toISOString() }));
}

export async function countWaiting(): Promise<number> {
  const [found] = await db().select({ n: count() }).from(writtenOrders).where(waiting());
  return found?.n ?? 0;
}

export async function saveWaiting(input: { pages: InkPage[]; ref?: string }, by: string, byId?: string): Promise<{ ref: string }> {
  const pages = inkedPages(input.pages);
  if (!pages.length) throw invalid("Write something on the page first");
  if (input.ref) {
    const updated = await db()
      .update(writtenOrders)
      .set({ pages, updatedAt: new Date() })
      .where(and(eq(writtenOrders.id, idOf(input.ref)), waiting()))
      .returning({ id: writtenOrders.id });
    if (!updated.length) throw gone();
    changed("orders");
    return { ref: input.ref };
  }
  const [created] = await db().insert(writtenOrders).values({ pages, writtenBy: by }).returning({ id: writtenOrders.id });
  changed("orders");
  notice(["orders.confirm"], writtenNotice(by), byId);
  return { ref: encryptId(created!.id) };
}

/** Kept in the database, marked with who threw it away: a written order does not vanish without trace. */
export async function discardWaiting(ref: string, user: AuthUser): Promise<void> {
  await db().transaction(async (tx) => {
    const done = await tx
      .update(writtenOrders)
      .set({ discardedAt: new Date(), discardedBy: user.name })
      .where(and(eq(writtenOrders.id, idOf(ref)), waiting()))
      .returning({ id: writtenOrders.id });
    if (!done.length) throw gone();
    await audit(tx, { name: user.name, id: user.id }, { module: "order", label: "Written order", action: "Discarded before it was typed up" });
  });
  changed("orders");
}

/** While an order is booked: the page it is typed from, or one written while typing it, stays with it. */
export async function attachWritten(tx: Tx, orderId: string, input: { written?: InkPage[]; writtenRef?: string }, by: string): Promise<boolean> {
  const pages = inkedPages(input.written);
  if (input.writtenRef) {
    const done = await tx
      .update(writtenOrders)
      .set({ orderId, updatedAt: new Date(), ...(pages.length ? { pages } : {}) })
      .where(and(eq(writtenOrders.id, idOf(input.writtenRef)), waiting()))
      .returning({ id: writtenOrders.id });
    if (!done.length) throw gone();
    return true;
  }
  if (!pages.length) return false;
  await tx.insert(writtenOrders).values({ orderId, pages, writtenBy: by });
  return true;
}

export async function writtenOn(orderId: string): Promise<InkPage[]> {
  const rows = await db().select({ pages: writtenOrders.pages }).from(writtenOrders).where(eq(writtenOrders.orderId, orderId)).orderBy(asc(writtenOrders.createdAt));
  return rows.flatMap((r) => r.pages);
}
