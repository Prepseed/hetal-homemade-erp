import { GST_STATES, WALK_IN_PHONE, formatDay, gstinState, normalisePhone, offerSavings, type Customer, type CustomerDetail, type OrderRef, type OrderStatus, type customerCreateSchema, type customerSchema } from "@hetal/core";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { customers, orders } from "../db/schema";
import { AppError, notFound } from "../http/errors";
import { audit, diff, historyOf, type By, type FieldSpec } from "./audit";
import { getCatalogue } from "./catalogue";
import { collectionsFor } from "./collections";
import { monthSeries } from "./insights";
import { promisesFor } from "./promises";
import { soldOnly } from "./reports";
import { creditedByOrder } from "./returnTotals";
import { isUniqueViolation } from "./util";

type Row = typeof customers.$inferSelect;
type CustomerValues = z.output<typeof customerSchema>;

/** The saved details, with "" wherever nothing was filled in. */
export const customerDetails = (r: Row) => ({
  name: r.name,
  phone: r.phone,
  address: r.address ?? "",
  notes: r.notes ?? "",
  email: r.email ?? "",
  altPhone: r.altPhone ?? "",
  birthday: r.birthday ?? "",
  anniversary: r.anniversary ?? "",
  gstin: r.gstin ?? "",
  kind: r.kind,
  companyName: r.companyName ?? "",
  stateCode: r.stateCode,
});

/** What the forms send, as it is stored. */
export const customerValues = (input: CustomerValues) => ({
  name: input.name,
  address: input.address || null,
  notes: input.notes || null,
  email: input.email || null,
  altPhone: input.altPhone || null,
  birthday: input.birthday || null,
  anniversary: input.anniversary || null,
  gstin: input.gstin || null,
  // Left out by an older form or another screen: they stay as they are.
  ...(input.kind === undefined ? {} : { kind: input.kind }),
  ...(input.companyName === undefined ? {} : { companyName: input.companyName || null }),
  // A GSTIN says which state it is registered in; otherwise the one chosen.
  ...(input.stateCode === undefined ? {} : { stateCode: gstinState(input.gstin) || input.stateCode }),
});

const day = (value: unknown) => (typeof value === "string" && value ? formatDay(value) : "");

export const CUSTOMER_FIELDS: Record<string, FieldSpec> = {
  name: { label: "Name" },
  phone: { label: "Mobile" },
  altPhone: { label: "Second mobile" },
  email: { label: "E-mail" },
  address: { label: "Address" },
  notes: { label: "Notes" },
  birthday: { label: "Birthday", show: day },
  anniversary: { label: "Anniversary", show: day },
  gstin: { label: "GSTIN" },
  kind: { label: "Customer type", show: (value) => (value === "business" ? "Business" : "Person") },
  companyName: { label: "Company" },
  stateCode: { label: "State", show: (value) => GST_STATES[String(value)] ?? "" },
};

/** A new record lists only what was filled in: "Person" is just the usual. */
const created = (r: Row) => ({ ...customerDetails(r), kind: r.kind === "business" ? r.kind : undefined });

const due = (o: { status: string; totalPaise: number; paidPaise: number }) => (o.status === "confirmed" ? Math.max(0, o.totalPaise - o.paidPaise) : 0);

async function withStats(rows: Row[]): Promise<Customer[]> {
  if (!rows.length) return [];
  const booked = await db()
    .select({ id: orders.customerId, status: orders.status, requiredDate: orders.requiredDate, totalPaise: orders.totalPaise, paidPaise: orders.paidPaise })
    .from(orders)
    .where(
      and(
        inArray(
          orders.customerId,
          rows.map((r) => r.id),
        ),
        ne(orders.status, "cancelled"),
      ),
    );
  // Amounts are encrypted, so they are added up here.
  const stats = new Map<string, { orderCount: number; valuePaise: number; duePaise: number; lastOrderDate: string | null }>();
  for (const o of booked) {
    const s = stats.get(o.id) ?? { orderCount: 0, valuePaise: 0, duePaise: 0, lastOrderDate: null };
    s.orderCount++;
    if (o.status === "confirmed") s.valuePaise += o.totalPaise;
    s.duePaise += due(o);
    if (!s.lastOrderDate || o.requiredDate > s.lastOrderDate) s.lastOrderDate = o.requiredDate;
    stats.set(o.id, s);
  }
  return rows.map((r) => ({
    id: r.id,
    ref: encryptId(r.id),
    ...customerDetails(r),
    createdAt: r.createdAt.toISOString(),
    ...(stats.get(r.id) ?? { orderCount: 0, valuePaise: 0, duePaise: 0, lastOrderDate: null }),
  }));
}

/** The walk-in record is where counter sales without a name are filed. It is not a person, so the list leaves it out. */
export async function searchCustomers(term: string): Promise<Customer[]> {
  const digits = term.replace(/\D/g, "");
  // Names are encrypted, so they are matched here rather than by the database.
  const needle = term.trim().toLowerCase();
  const named = needle
    ? (await db().select({ id: customers.id, name: customers.name, companyName: customers.companyName }).from(customers))
        .filter((c) => c.name.toLowerCase().includes(needle) || (c.companyName ?? "").toLowerCase().includes(needle))
        .map((c) => c.id)
    : [];
  const matching = term
    ? or(
        inArray(customers.id, named),
        digits.length >= 10 ? eq(customers.phone, digits) : undefined,
        digits.length === 4 && term.length === 4 ? eq(customers.phoneLast4, digits) : undefined,
      )
    : undefined;
  return withStats(
    await db()
      .select()
      .from(customers)
      .where(and(ne(customers.phone, WALK_IN_PHONE), matching))
      .orderBy(desc(customers.createdAt))
      .limit(100),
  );
}

/** The order form fills itself in as soon as a known mobile number is typed. */
export async function findByPhone(phone: string): Promise<Customer | null> {
  const normal = normalisePhone(phone);
  if (normal.length !== 10 || normal === WALK_IN_PHONE) return null;
  const rows = await db().select().from(customers).where(eq(customers.phone, normal));
  return (await withStats(rows))[0] ?? null;
}

/* ------------------------------------------------------------- one person */

export async function getCustomer(id: string): Promise<CustomerDetail> {
  const [row] = await db().select().from(customers).where(eq(customers.id, id));
  if (!row) throw notFound("That customer");

  const booked = await db()
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      status: orders.status,
      requiredDate: orders.requiredDate,
      customerName: orders.customerName,
      lines: orders.lines,
      boxes: orders.boxes,
      totalPaise: orders.totalPaise,
      paidPaise: orders.paidPaise,
      discountPaise: orders.discountPaise,
    })
    .from(orders)
    .where(eq(orders.customerId, id))
    .orderBy(desc(orders.requiredDate), desc(orders.createdAt));

  const [[customer], catalogue, payments, promises, history] = await Promise.all([
    withStats([row]),
    getCatalogue(),
    collectionsFor(booked.map((o) => o.id)),
    promisesFor({ customerId: id }),
    historyOf("customer", id),
  ]);

  const nameOf = new Map<string, string>([...catalogue.products.map((p) => [`product:${p.id}`, p.name] as const), ...catalogue.boxTypes.map((b) => [`box:${b.id}`, b.name] as const)]);
  const totals: CustomerDetail["totals"] = { orders: 0, boxes: 0, valuePaise: 0, paidPaise: 0, duePaise: 0, discountPaise: 0, averagePaise: 0, firstDate: null, lastDate: null };
  const series = monthSeries();
  const favourites = new Map<string, { boxes: number; orders: number }>();

  const credited = await creditedByOrder(booked.map((o) => o.id));

  // Sales count confirmed orders, latest first.
  // What was given free was not bought.
  for (const o of soldOnly(booked)) {
    if (o.status !== "confirmed") continue;
    totals.orders++;
    totals.boxes += o.boxes;
    totals.valuePaise += o.totalPaise;
    // Money only: what came back is not money paid.
    totals.paidPaise += o.paidPaise - (credited.get(o.id) ?? 0);
    totals.duePaise += due(o);
    // What they were let off: offers on the items, and any one-off discount.
    totals.discountPaise += offerSavings(o.lines) + (o.discountPaise ?? 0);
    totals.lastDate ??= o.requiredDate;
    totals.firstDate = o.requiredDate;
    series.add(o.requiredDate, o.boxes, o.totalPaise);

    // A special box is a favourite as the box; plain and mixed boxes as their sweets.
    const inOrder = new Map<string, number>();
    for (const line of o.lines) {
      const keys = line.kind === "special" ? [`box:${line.boxTypeId}`] : line.kind === "single" || line.kind === "loose" ? [`product:${line.productId}`] : line.varieties.map((v) => `product:${v.productId}`);
      for (const key of keys) inOrder.set(key, (inOrder.get(key) ?? 0) + line.boxes);
    }
    for (const [key, boxes] of inOrder) {
      const found = favourites.get(key) ?? { boxes: 0, orders: 0 };
      found.boxes += boxes;
      found.orders++;
      favourites.set(key, found);
    }
  }
  totals.averagePaise = totals.orders ? Math.round(totals.valuePaise / totals.orders) : 0;

  const customerRef = encryptId(id);
  const latest: OrderRef[] = booked.slice(0, 50).map((o) => ({
    ref: encryptId(o.id),
    orderNo: o.orderNo,
    date: o.requiredDate,
    status: o.status as OrderStatus,
    customerName: o.customerName,
    customerRef,
    boxes: o.boxes,
    amountPaise: o.totalPaise,
    duePaise: due(o),
    note: o.lines.map((line) => `${line.boxes} × ${line.title}`).join(", "),
  }));

  return {
    customer: customer!,
    totals,
    months: series.months,
    favourites: [...favourites]
      .flatMap(([key, counts]) => {
        const name = nameOf.get(key);
        return name ? [{ name, ...counts }] : [];
      })
      .sort((a, z) => z.boxes - a.boxes || z.orders - a.orders || a.name.localeCompare(z.name))
      .slice(0, 8),
    orders: latest,
    payments,
    promises,
    history,
  };
}

/* ---------------------------------------------------------------- writing */

const phoneTaken = () => new AppError(409, "CONFLICT", "A customer with this mobile number is already saved", { phone: "This number is already saved" });

/** One record per mobile number: two people saving the same one at once meet the unique index. */
async function oneNumberEach<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (isUniqueViolation(err)) throw phoneTaken();
    throw err;
  }
}

/** Added by hand, ahead of any order. One record per mobile number: an order for that number later uses this one. */
export async function createCustomer(input: z.output<typeof customerCreateSchema>, by: By): Promise<Customer> {
  const row = await oneNumberEach(() =>
    db().transaction(async (tx) => {
      const [added] = await tx
        .insert(customers)
        .values({ ...customerValues(input), phone: input.phone, phoneLast4: input.phone.slice(-4) })
        .returning();
      await audit(tx, by, { module: "customer", recordId: added!.id, label: added!.name, action: "Created", changes: diff(null, created(added!), CUSTOMER_FIELDS) });
      return added!;
    }),
  );
  return (await withStats([row]))[0]!;
}

/** Orders already booked keep the name and number they were booked with. */
export async function updateCustomer(id: string, input: CustomerValues, by: By): Promise<Customer> {
  const row = await oneNumberEach(() =>
    db().transaction(async (tx) => {
      const [before] = await tx.select().from(customers).where(eq(customers.id, id)).for("update");
      if (!before) throw notFound("That customer");
      const phone = input.phone ?? before.phone;
      if (phone !== before.phone) {
        const [taken] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.phone, phone));
        if (taken) throw phoneTaken();
      }
      const [after] = await tx
        .update(customers)
        .set({ ...customerValues(input), phone, phoneLast4: phone.slice(-4) })
        .where(eq(customers.id, id))
        .returning();
      const changes = diff(customerDetails(before), customerDetails(after!), CUSTOMER_FIELDS);
      if (changes.length) {
        await audit(tx, by, { module: "customer", recordId: id, label: after!.name, action: phone === before.phone ? "Details changed" : "Mobile number changed", changes });
      }
      return after!;
    }),
  );
  return (await withStats([row]))[0]!;
}
