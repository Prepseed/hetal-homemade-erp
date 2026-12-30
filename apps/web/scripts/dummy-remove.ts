/**
 * `yarn dummy:remove`: takes out what `yarn dummy:add` put into the database named in apps/web/.env, and whatever was
 * recorded against it since (payments, events and invoices of a dummy order go with the order). Real records stay. A
 * dummy customer who has since been booked a real order is kept.
 */
import "dotenv/config";
import { and, or, sql } from "drizzle-orm";
import { closeDb, db } from "../src/server/db/client";
import { auditLog, customers, offers, orders } from "../src/server/db/schema";
import { markedDummy } from "./dummy-mark";

const from = new URL(process.env.DATABASE_URL ?? "");
console.log(`> Removing dummy data from ${from.hostname}${from.pathname}`);

const gone = await db().transaction(async (tx) => ({
  orders: (await tx.delete(orders).where(markedDummy(orders.id)).returning({ id: orders.id })).length,
  offers: (await tx.delete(offers).where(markedDummy(offers.id)).returning({ id: offers.id })).length,
  history: (await tx.delete(auditLog).where(or(markedDummy(auditLog.id), markedDummy(auditLog.recordId))).returning({ id: auditLog.id })).length,
  customers: (
    await tx
      .delete(customers)
      .where(and(markedDummy(customers.id), sql`not exists (select 1 from ${orders} where ${orders.customerId} = ${customers}.id)`))
      .returning({ id: customers.id })
  ).length,
}));

console.log(`> Removed ${gone.orders} orders, ${gone.customers} customers, ${gone.offers} offers and ${gone.history} history entries`);
await closeDb();
