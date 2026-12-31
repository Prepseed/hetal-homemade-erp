/**
 * Counter billing. A bill is an order of channel "pos". While the customer decides it is a draft: it takes no stock and
 * has no numbers. Billing it takes the money, issues the invoice and takes the goods out of stock in one transaction, so
 * none of these can happen without the others. The order's id is made by the screen, so a bill sent twice is made once.
 *
 * Lines are priced here from the catalogue: nothing the browser says about a price is used.
 */
import {
  CREDIT_NOTE,
  NO_ORDER_EXTRAS,
  OLD_BILL_NOTE,
  PAYMENT_METHOD_LABELS,
  PLATFORM_LABELS,
  SHORT_STOCK,
  WALK_IN_NAME,
  WALK_IN_PHONE,
  billShortages,
  commissionOf,
  formatMoney,
  freeValue,
  itemsTotal,
  mayCancelBill,
  onPortal,
  orderNeeds,
  platformLines,
  priceLines,
  shortageText,
  stampPrices,
  todayIso,
  totalBoxes,
  validateLines,
  type AvailabilityRow,
  type Catalogue,
  type InvoiceType,
  type PaymentMethod,
  type PlatformSale,
  type PosBill,
  type PosCancelled,
  type PosCustomer,
  type PosCustomerAdded,
  type PosDraft,
  type PosSale,
  type PricedLine,
  type Settings,
  type posCustomerSchema,
  type posFinaliseSchema,
  type posHoldSchema,
} from "@hetal/core";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { z } from "zod";
import type { AuthUser } from "../auth/sessions";
import { db, type Tx } from "../db/client";
import { customers, invoices, orderEvents, orders, payments, salesReturns } from "../db/schema";
import { AppError, conflict, forbidden, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { noteApproval, requireApproval } from "./approvals";
import { audit, type By } from "./audit";
import { availability } from "./availability";
import { activeOnly, getCatalogue } from "./catalogue";
import { warnOnVoid } from "./compliance";
import { priceNotes } from "./givenAway";
import { getInvoice, issueInvoice } from "./invoicing";
import { checkCoupon } from "./offers";
import { getSettings } from "./settings";
import { levelOf, stockLevels } from "./stock";
import { stockChanged } from "./stockAlerts";
import { returnForOrder, takeForOrder } from "./stockOrders";
import { clockTime, isUniqueViolation, nextNumber } from "./util";

type OrderRow = typeof orders.$inferSelect;
type CustomerRow = typeof customers.$inferSelect;
type HoldInput = z.output<typeof posHoldSchema>;
type FinaliseInput = z.output<typeof posFinaliseSchema>;

/* ---------------------------------------------------------------- customers */

const toCustomer = (r: CustomerRow): PosCustomer => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  kind: r.kind,
  companyName: r.companyName ?? "",
  gstin: r.gstin ?? "",
  address: r.address ?? "",
  stateCode: r.stateCode,
});

const newCustomer = async (tx: Tx, name: string, phone: string, by: By): Promise<CustomerRow | undefined> => {
  const [created] = await tx
    .insert(customers)
    .values({ name, phone, phoneLast4: phone.slice(-4) })
    .onConflictDoNothing({ target: customers.phone })
    .returning();
  if (created) {
    await audit(tx, by, {
      module: "customer",
      recordId: created.id,
      label: name,
      action: "Created",
      changes: [{ field: "Name", from: "", to: name }, ...(phone === WALK_IN_PHONE ? [] : [{ field: "Mobile", from: "", to: phone }])],
    });
  }
  return created;
};

const byPhone = async (tx: Tx, phone: string) => (await tx.select().from(customers).where(eq(customers.phone, phone)))[0];

/** Whose bill this is. A sale without a name goes under the one walk-in customer, made the first time it is needed. */
async function customerOf(tx: Tx, id: string | null, by: By): Promise<CustomerRow> {
  if (!id) return (await byPhone(tx, WALK_IN_PHONE)) ?? (await newCustomer(tx, WALK_IN_NAME, WALK_IN_PHONE, by)) ?? (await byPhone(tx, WALK_IN_PHONE))!;
  const [found] = await tx.select().from(customers).where(eq(customers.id, id));
  if (!found) throw invalid("That customer is no longer saved. Choose again.", { customerId: "Choose the customer" });
  return found;
}

/** By name, business name, mobile or its last four digits; with nothing typed, those added last. */
export async function findCustomers(term: string): Promise<PosCustomer[]> {
  const typed = term.trim().toLowerCase();
  const digits = typed.replace(/[\s+-]/g, "");
  const isNumber = /^\d+$/.test(digits);
  const whole = isNumber && digits.length >= 10;
  const lastFour = isNumber && typed.length === 4;
  const rows = await db()
    .select()
    .from(customers)
    .where(whole ? eq(customers.phone, digits.slice(-10)) : lastFour ? eq(customers.phoneLast4, typed) : undefined)
    .orderBy(desc(customers.createdAt));
  const words = typed.split(/\s+/).filter(Boolean);
  // Names are encrypted, so they are matched here rather than by the database.
  const matches = (r: CustomerRow) => whole || lastFour || (isNumber ? r.phone.includes(digits) : words.every((w) => `${r.name} ${r.companyName ?? ""}`.toLowerCase().includes(w)));
  return rows
    .filter((r) => r.phone !== WALK_IN_PHONE && matches(r))
    .slice(0, 20)
    .map(toCustomer);
}

/** A number already saved is not an error at the counter: that customer is the one wanted. */
export async function addCustomer(input: z.output<typeof posCustomerSchema>, user: AuthUser): Promise<PosCustomerAdded> {
  const result = await db().transaction(async (tx) => {
    const created = await newCustomer(tx, input.name, input.phone, user);
    return { customer: toCustomer(created ?? (await byPhone(tx, input.phone))!), existing: !created };
  });
  if (!result.existing) changed("orders");
  return result;
}

/* ---------------------------------------------------------------- the lines of a bill */

function price(lines: HoldInput["lines"], catalogue: Catalogue, settings: Settings, coupon: string): PricedLine[] {
  const issues = validateLines(lines, catalogue, settings);
  if (issues.length) {
    const fields = Object.fromEntries(issues.map((i) => [i.line < 0 ? "lines" : `lines.${i.line}`, i.message]));
    const first = issues[0]!;
    throw invalid(first.line < 0 ? first.message : `Line ${first.line + 1}: ${first.message}`, fields);
  }
  return priceLines(lines, catalogue, [], coupon);
}

const itemsOf = (lines: PricedLine[]) => lines.map((l) => `${l.boxes} × ${l.title}`).join(", ");

/** What a bill says, apart from its money and where it stands. A counter sale is wanted now and carried out by hand. */
const contents = (customer: CustomerRow, lines: PricedLine[], notes: string) => ({
  customerId: customer.id,
  customerName: customer.name,
  phone: customer.phone,
  phoneLast4: customer.phoneLast4,
  requiredDate: todayIso(),
  requiredTime: clockTime(),
  fulfilment: "pickup",
  notes: notes || null,
  lines,
  boxes: totalBoxes(lines),
  itemsTotalPaise: itemsTotal(lines),
  deliveryFeePaise: 0,
});

const locked = async (tx: Tx, id: string): Promise<OrderRow | undefined> => (await tx.select().from(orders).where(eq(orders.id, id)).for("update"))[0];

/** The held bill being changed or billed: still waiting, and the copy the screen is working on. */
function checkHeld(o: OrderRow | undefined, revision: number | null): void {
  if (!o) {
    if (revision !== null) throw new AppError(404, "NOT_FOUND", "That waiting bill was discarded at another counter");
    return;
  }
  if (o.channel !== "pos" || o.status !== "draft") throw conflict("This bill has already been made. Start a new one.");
  if (revision !== null && o.revision !== revision) throw conflict("This bill was changed at another counter. Open it again from the waiting bills.");
}

/** A bill not yet held or made: the columns every new row needs. */
const fresh = (billId: string, user: AuthUser) => ({ id: billId, source: "counter", channel: "pos" as const, createdBy: user.name });

/* ---------------------------------------------------------------- waiting bills */

export async function listDrafts(): Promise<PosDraft[]> {
  const rows = await db()
    .select()
    .from(orders)
    .where(and(eq(orders.channel, "pos"), eq(orders.status, "draft")))
    .orderBy(desc(orders.updatedAt));
  const ids = [...new Set(rows.map((o) => o.customerId))];
  const people = new Map(ids.length ? (await db().select().from(customers).where(inArray(customers.id, ids))).map((c) => [c.id, c]) : []);
  return rows.map((o) => {
    const customer = people.get(o.customerId);
    return {
      id: o.id,
      revision: o.revision,
      customer: customer && customer.phone !== WALK_IN_PHONE ? toCustomer(customer) : null,
      lines: o.lines,
      notes: o.notes ?? "",
      complimentaryReason: o.extras?.complimentaryReason ?? "",
      totalPaise: o.totalPaise,
      by: o.createdBy,
      at: o.updatedAt.toISOString(),
    };
  });
}

export async function holdBill(input: HoldInput, user: AuthUser): Promise<{ id: string; revision: number }> {
  const revision = await db().transaction(async (tx) => {
    const before = await locked(tx, input.billId);
    checkHeld(before, input.revision);
    const catalogue = activeOnly(await getCatalogue(tx));
    const lines = stampPrices(price(input.lines, catalogue, await getSettings(tx), input.coupon), before?.lines ?? [], user.name);
    await checkCoupon(input.coupon, lines, catalogue, tx);
    const customer = await customerOf(tx, input.customerId, user);
    const extras = lines.some((l) => l.complimentary) ? { ...NO_ORDER_EXTRAS, complimentaryReason: input.complimentaryReason } : null;
    const set = { ...contents(customer, lines, input.notes), extras, totalPaise: itemsTotal(lines), updatedAt: new Date() };
    const next = before ? before.revision + 1 : 1;
    if (before) await tx.update(orders).set({ ...set, revision: next }).where(eq(orders.id, before.id));
    // No bill number until it is billed; the column wants something of its own.
    else await tx.insert(orders).values({ ...fresh(input.billId, user), ...set, orderNo: `HOLD-${input.billId.slice(0, 13).toUpperCase()}`, status: "draft" });
    await audit(tx, user, {
      module: "bill",
      recordId: input.billId,
      label: customer.name,
      action: before ? "Waiting bill changed" : "Bill held",
      changes: [{ field: "Items", from: before ? itemsOf(before.lines) : "", to: itemsOf(lines) }],
    });
    return next;
  });
  changed("orders");
  return { id: input.billId, revision };
}

export async function discardDraft(id: string, user: AuthUser): Promise<{ id: string }> {
  await db().transaction(async (tx) => {
    const o = await locked(tx, id);
    // Already gone: somebody else discarded it a moment ago.
    if (!o) return;
    if (o.channel !== "pos" || o.status !== "draft") throw conflict("This bill has been made. Cancel it from today's bills.");
    await tx.delete(orders).where(eq(orders.id, id));
    await audit(tx, user, { module: "bill", recordId: id, label: o.customerName, action: "Waiting bill discarded", changes: [{ field: "Items", from: itemsOf(o.lines), to: "" }] });
  });
  changed("orders");
  return { id };
}

/* ---------------------------------------------------------------- billing */

/** A platform's order number is taken once: again only when the bill that had it was cancelled. */
async function checkPlatformOrder(tx: Tx, billId: string, sale: NonNullable<FinaliseInput["platform"]>): Promise<void> {
  // The ID is encrypted with the rest of the sale, so it is matched here rather than by the database.
  const before = await tx
    .select({ orderNo: orders.orderNo, extras: orders.extras })
    .from(orders)
    .where(and(eq(orders.source, sale.platform), ne(orders.status, "cancelled"), ne(orders.id, billId)));
  const taken = before.find((o) => o.extras?.platform?.orderId === sale.orderId);
  if (!taken) return;
  const message = `${PLATFORM_LABELS[sale.platform]} order ${sale.orderId} is already on bill ${taken.orderNo}`;
  throw invalid(message, { orderId: message });
}

/** Returns true when the bill had already been made. */
async function billIn(tx: Tx, input: FinaliseInput, user: AuthUser, aside: AvailabilityRow[]): Promise<boolean> {
  const before = await locked(tx, input.billId);
  if (before?.channel === "pos" && before.status === "confirmed") return true;
  if (before?.channel === "pos" && before.status === "cancelled") throw conflict("This bill was cancelled. Start a new one.");
  checkHeld(before, input.revision);

  const settings = await getSettings(tx);
  const catalogue = activeOnly(await getCatalogue(tx));
  const sale = input.platform;
  // A platform's amount is the price: no code goes on top of it.
  const coupon = sale ? "" : input.coupon;
  let lines = stampPrices(price(input.lines, catalogue, settings, coupon), before?.lines ?? [], user.name);
  await checkCoupon(coupon, lines, catalogue, tx);
  const reason = lines.some((l) => l.complimentary) ? input.complimentaryReason : "";
  if (sale) {
    // Sold at what the platform shows, not at the shop's prices.
    lines = platformLines(lines, sale.amountPaise - sale.parcelPaise);
    if (itemsTotal(lines) !== sale.amountPaise - sale.parcelPaise) throw invalid("Every item on this bill is free, so it cannot carry the platform's amount", { amountPaise: "Nothing on this bill is charged" });
  }
  const items = itemsTotal(lines);
  const discount = input.discountPaise;
  if (discount > items) {
    const message = `The discount cannot be more than the items total, ${formatMoney(items)}`;
    throw invalid(message, { discountPaise: message });
  }
  const total = items - discount + (sale?.parcelPaise ?? 0);
  if (total !== input.totalPaise) throw new AppError(409, "PRICE_CHANGED", `The price has changed: this bill is now ${formatMoney(total)}. Check it and take the payment again.`);
  // A platform order is paid by the platform, later: nothing is taken at the counter.
  const taken: { method: PaymentMethod; amountPaise: number; reference: string }[] = sale ? [{ method: sale.platform, amountPaise: total, reference: sale.orderId }] : input.payments;
  const paid = taken.reduce((sum, p) => sum + p.amountPaise, 0);
  if (paid !== total) {
    const message = `The payment is ${formatMoney(paid)} but the bill is ${formatMoney(total)}`;
    throw invalid(message, { payments: message });
  }

  // Anything priced, discounted or given free by hand goes no further without an administrator's approval.
  const { priceOk, approval } = await requireApproval(tx, {
    user,
    approvalId: input.approvalId,
    context: `bill:${input.billId}`,
    priced: { lines, discountPaise: discount, itemsTotalPaise: items, totalPaise: total },
    ok: null,
    platform: Boolean(sale),
  });

  const customer = await customerOf(tx, input.customerId, user);
  // Gap-free: a bill that fails further down gives its number back with everything else.
  const billNo = `B-${String(await nextNumber(tx, "bill", 1)).padStart(5, "0")}`;
  // After the number is taken: its counter is held until this bill is saved, so two counters cannot both pass this.
  if (sale) await checkPlatformOrder(tx, input.billId, sale);
  // Nobody to name on a platform order that was given no customer: it goes by the platform's order number.
  const platformName = sale && customer.phone === WALK_IN_PHONE ? `${PLATFORM_LABELS[sale.platform]} order ${sale.orderId}` : "";
  const commissionPct = sale ? (sale.platform === "swiggy" ? settings.swiggyCommissionPct : settings.zomatoCommissionPct) : 0;
  const platform: PlatformSale | undefined = sale
    ? { platform: sale.platform, orderId: sale.orderId, parcelPaise: sale.parcelPaise, commissionPct, commissionPaise: commissionOf(total, commissionPct) }
    : undefined;
  const now = new Date();
  const set = {
    ...contents(customer, lines, input.notes),
    orderNo: billNo,
    status: "confirmed",
    totalPaise: total,
    paidPaise: total,
    discountPaise: discount,
    discountReason: discount ? input.discountReason : null,
    priceOk,
    handoverAt: now,
    updatedAt: now,
    ...(platform ? { source: platform.platform, deliveryFeePaise: platform.parcelPaise } : {}),
    // A counter bill has no contact or purchase order: its extras are the platform's sale and why something was free.
    extras: platform || reason ? { ...NO_ORDER_EXTRAS, ...(platform ? { platform } : {}), ...(reason ? { complimentaryReason: reason } : {}) } : null,
    ...(platformName ? { customerName: platformName } : {}),
  };
  const [order] = before
    ? await tx.update(orders).set(set).where(eq(orders.id, before.id)).returning()
    : await tx
        .insert(orders)
        .values({ ...fresh(input.billId, user), ...set })
        .returning();
  const id = order!.id;

  for (const p of taken) {
    await tx.insert(payments).values({
      orderId: id,
      method: p.method,
      amountPaise: p.amountPaise,
      reference: p.reference || null,
      receivedBy: user.name,
      channel: "store",
      collectedBy: user.name,
      collectedByUserId: user.id,
    });
    const text = platform
      ? `${formatMoney(p.amountPaise)} to come from ${PLATFORM_LABELS[platform.platform]}, order ${platform.orderId}`
      : `Received ${formatMoney(p.amountPaise)} by ${PAYMENT_METHOD_LABELS[p.method]}`;
    await tx.insert(orderEvents).values({ orderId: id, type: "payment", text, userName: user.name });
  }

  await noteApproval(tx, user, { orderId: id, module: "bill", label: billNo }, approval);
  const issued = await issueInvoice(tx, order!, user.name, input.buyer);
  await takeForOrder(tx, { id, orderNo: billNo, lines, stockOutAt: null }, user.name);

  const needs = orderNeeds(lines, catalogue).qty;
  if (!input.allowShort && needs.size) {
    // Read after the goods are taken, while their stock is still locked, so two counters cannot both sell the last of something.
    const left = await stockLevels(tx, { kind: "product", itemIds: [...needs.keys()] });
    const short = billShortages(
      needs,
      aside.map((r) => ({ ...r, onHandQty: levelOf(left, { kind: "product", itemId: r.productId }).qty + (needs.get(r.productId) ?? 0) })),
    );
    if (short.length) throw new AppError(409, SHORT_STOCK, short.map(shortageText).join("\n"));
  }

  const priced = priceNotes(lines, reason);
  const given = [discount ? `discount ${formatMoney(discount)} (${input.discountReason})` : "", ...priced].filter(Boolean).map((note) => ` · ${note}`).join("");
  await tx
    .insert(orderEvents)
    .values({ orderId: id, type: "invoice", text: `Counter bill ${billNo}: ${issued.type === "gst" ? "GST invoice" : "invoice"} ${issued.invoiceNo} for ${formatMoney(total)}${given}`, userName: user.name });
  await audit(tx, user, {
    module: "bill",
    recordId: id,
    label: billNo,
    action: "Billed",
    changes: [
      { field: "Customer", from: "", to: platformName || customer.name },
      ...(platform
        ? [
            { field: "Sold through", from: "", to: `${PLATFORM_LABELS[platform.platform]}, order ${platform.orderId}` },
            { field: "Parcel charge", from: "", to: formatMoney(platform.parcelPaise) },
            { field: "Commission", from: "", to: `${formatMoney(platform.commissionPaise)} (${platform.commissionPct}%)` },
          ]
        : []),
      { field: "Items", from: "", to: itemsOf(lines) },
      { field: "Total", from: "", to: formatMoney(total) },
      { field: "Paid", from: "", to: taken.map((p) => `${PAYMENT_METHOD_LABELS[p.method]} ${formatMoney(p.amountPaise)}`).join(", ") },
      ...(discount ? [{ field: "Discount", from: "", to: `${formatMoney(discount)} (${input.discountReason})` }] : []),
      ...(priced.length ? [{ field: "Prices", from: "", to: priced.join(" · ") }] : []),
    ],
  });
  return false;
}

const isBilled = async (id: string) => (await db().select({ status: orders.status }).from(orders).where(and(eq(orders.id, id), eq(orders.channel, "pos"))))[0]?.status === "confirmed";

export async function finaliseBill(input: FinaliseInput, user: AuthUser): Promise<PosSale> {
  if (input.discountPaise && !user.permissions.includes("discounts")) throw forbidden("You are not allowed to give a discount");
  // What is set aside for orders. Booking is not done at the counter, so reading it just before is close enough.
  const aside = await availability();
  let already: boolean;
  try {
    already = await db().transaction((tx) => billIn(tx, input, user, aside));
  } catch (err) {
    // The same new bill arriving twice at once: the second meets the first one's id.
    if (!isUniqueViolation(err) || !(await isBilled(input.billId))) throw err;
    already = true;
  }
  if (!already) {
    changed("orders");
    stockChanged();
  }
  const invoice = await getInvoice(input.billId);
  return { billNo: invoice.orderNo, invoice, already };
}

/* ---------------------------------------------------------------- bills made */

/**
 * What a bill was paid by, less money handed back on a return. A credit note is not money. A cancelled bill shows what
 * had been taken, all of which was given back.
 */
function paidBy(rows: readonly (typeof payments.$inferSelect)[], cancelled: boolean): PosBill["payments"] {
  const net = new Map<PaymentMethod, number>();
  for (const p of rows) {
    if (p.method === CREDIT_NOTE || (cancelled && p.amountPaise < 0)) continue;
    net.set(p.method as PaymentMethod, (net.get(p.method as PaymentMethod) ?? 0) + p.amountPaise);
  }
  return [...net].filter(([, amountPaise]) => amountPaise !== 0).map(([method, amountPaise]) => ({ method, amountPaise }));
}

export async function listBills(date: string = todayIso()): Promise<PosBill[]> {
  const rows = await db()
    .select()
    .from(orders)
    .where(and(eq(orders.channel, "pos"), ne(orders.status, "draft"), eq(orders.requiredDate, date)))
    .orderBy(desc(orders.orderNo));
  if (!rows.length) return [];
  const ids = rows.map((o) => o.id);
  const [money, issued, events] = await Promise.all([
    db().select().from(payments).where(inArray(payments.orderId, ids)).orderBy(asc(payments.createdAt)),
    db().select().from(invoices).where(inArray(invoices.orderId, ids)).orderBy(asc(invoices.createdAt)),
    db()
      .select()
      .from(orderEvents)
      .where(and(inArray(orderEvents.orderId, ids), eq(orderEvents.type, "cancelled"))),
  ]);
  return rows.map((o) => {
    // The latest one, should there ever be two.
    const invoice = issued.filter((i) => i.orderId === o.id).at(-1);
    return {
      id: o.id,
      billNo: o.orderNo,
      invoiceNo: invoice?.invoiceNo ?? "",
      type: (invoice?.type ?? "cash") as InvoiceType,
      at: (invoice?.createdAt ?? o.createdAt).toISOString(),
      by: invoice?.createdBy ?? o.createdBy,
      customerName: o.customerName,
      phone: o.phone === WALK_IN_PHONE ? "" : o.phone,
      summary: itemsOf(o.lines),
      totalPaise: o.totalPaise,
      discountPaise: o.discountPaise ?? 0,
      ...(freeValue(o.lines) ? { freePaise: freeValue(o.lines) } : {}),
      payments: paidBy(money.filter((p) => p.orderId === o.id), o.status === "cancelled"),
      returnedPaise: money.reduce((sum, p) => sum + (p.orderId === o.id && p.method === CREDIT_NOTE ? p.amountPaise : 0), 0),
      cancelled: o.status === "cancelled",
      ...(o.extras?.platform ? { platform: { platform: o.extras.platform.platform, orderId: o.extras.platform.orderId } } : {}),
      cancelReason: events.find((e) => e.orderId === o.id)?.text.replace(/^Cancelled: /, "") ?? "",
      onPortal: onPortal(invoice?.compliance),
    };
  });
}

/** For printing again. */
export async function billInvoice(id: string) {
  const [o] = await db().select({ channel: orders.channel, status: orders.status }).from(orders).where(eq(orders.id, id));
  if (o?.channel !== "pos" || o.status === "draft") throw notFound("That bill");
  return getInvoice(id);
}

/** The invoice is voided, the goods go back into stock and the money is written back out, each on the record. */
export async function cancelBill(id: string, reason: string, user: AuthUser): Promise<PosCancelled> {
  let tellBilling: (() => void) | undefined;
  const result = await db().transaction(async (tx) => {
    const o = await locked(tx, id);
    if (!o || o.channel !== "pos") throw notFound("That bill");
    if (o.status === "cancelled") throw conflict("This bill is already cancelled");
    if (o.status !== "confirmed") throw conflict("This bill is still waiting: discard it instead");
    const [note] = await tx.select({ no: salesReturns.returnNo }).from(salesReturns).where(eq(salesReturns.orderId, id)).limit(1);
    if (note) throw conflict(`Goods have been returned on this bill (${note.no}), so it cannot be cancelled. Take the rest back instead.`);
    // The day it was billed: a bill held overnight counts from when the money was taken.
    const [issued] = await tx.select({ at: invoices.createdAt }).from(invoices).where(eq(invoices.orderId, id)).orderBy(asc(invoices.createdAt)).limit(1);
    if (!mayCancelBill(issued?.at ?? o.createdAt, user.permissions.includes("approve.management"))) throw forbidden(OLD_BILL_NOTE);

    tellBilling = await warnOnVoid(tx, id, o.orderNo, user);
    await tx
      .update(invoices)
      // The reason as typed stays in the encrypted trail; this column is not encrypted.
      .set({ voidedAt: new Date(), voidReason: "Counter bill cancelled" })
      .where(and(eq(invoices.orderId, id), isNull(invoices.voidedAt)));
    await returnForOrder(tx, id, user.name, "Counter bill cancelled");

    const net = new Map<PaymentMethod, number>();
    for (const p of await tx.select().from(payments).where(eq(payments.orderId, id))) net.set(p.method as PaymentMethod, (net.get(p.method as PaymentMethod) ?? 0) + p.amountPaise);
    const refund = [...net].filter(([, amountPaise]) => amountPaise > 0).map(([method, amountPaise]) => ({ method, amountPaise }));
    for (const r of refund) {
      // A negative payment, so the day's money comes out right.
      await tx.insert(payments).values({
        orderId: id,
        method: r.method,
        amountPaise: -r.amountPaise,
        reference: `Cancelled ${o.orderNo}`,
        receivedBy: user.name,
        channel: "store",
        collectedBy: user.name,
        collectedByUserId: user.id,
      });
    }

    await tx.update(orders).set({ status: "cancelled", invoiceNo: null, paidPaise: 0, updatedAt: new Date() }).where(eq(orders.id, id));
    await tx.insert(orderEvents).values({ orderId: id, type: "cancelled", text: `Cancelled: ${reason}`, userName: user.name });
    const returned = refund.map((r) => `${PAYMENT_METHOD_LABELS[r.method]} ${formatMoney(r.amountPaise)}`).join(", ");
    await audit(tx, user, {
      module: "bill",
      recordId: id,
      label: o.orderNo,
      action: "Cancelled",
      changes: [
        { field: "Reason", from: "", to: reason },
        { field: "Money returned", from: "", to: returned },
      ],
    });
    return { billNo: o.orderNo, refund };
  });
  changed("orders");
  stockChanged();
  tellBilling?.();
  return result;
}
