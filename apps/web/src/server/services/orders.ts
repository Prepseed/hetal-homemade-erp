/**
 * The order book. One record serves sales, kitchen, packing, the checker and billing, so every rule that protects
 * it lives here:
 *   - an amendment bumps the revision, which un-packs the order, cancels its final check, voids its invoice and
 *     marks old printouts stale;
 *   - nothing is billed or released before the final check of the CURRENT revision has passed;
 *   - a late order needs both production and management before it is confirmed or released;
 *   - nothing leaves with money due, except a delivery marked "collect on delivery".
 */
import {
  CREDIT_NOTE,
  CHECK_ITEMS,
  NO_ORDER_EXTRAS,
  DELIVERY_PAYMENT_METHODS, PAYMENT_METHOD_LABELS,
  WALK_IN_PHONE,
  addDays,
  bookedListPrice,
  compositionKey,
  describeLine,
  formatDay,
  formatMoney,
  gstinState,
  hasOwnPrice,
  isLateRequest,
  itemsTotal,
  mayCancelBill,
  onPortal,
  priceLines,
  priceMoved,
  stampPrices,
  timeLabel,
  todayIso,
  totalBoxes,
  unitPrice,
  validateLines,
  whollyFree,
  type Catalogue,
  type DeliveryInfo,
  type DeliveryStatus,
  type InvoiceBuyer,
  type OrderAction,
  type OrderAmend,
  type orderActionSchema,
  type OrderCreate,
  type OrderDetail,
  type OrderExtras,
  type OrderLine,
  type OrderSource,
  type OrderStatus,
  type OrderSummary,
  type PaymentChannel,
  type PaymentMethod,
  type PaymentState,
  type Permission,
  type PriceCheck,
  type PricedLine,
  type Settings,
  type Stages,
  type StoredOrderExtras,
} from "@hetal/core";
import type { z } from "zod";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, or, type SQL } from "drizzle-orm";
import type { AuthUser } from "../auth/sessions";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { customers, invoices, orderEvents, orders, payments, salesReturns } from "../db/schema";
import { conflict, forbidden, invalid, notFound } from "../http/errors";
import { changed, notice, noticeUser } from "../realtime";
import { mustBeApproved, noteApproval, requireApproval, standing, stillApproved } from "./approvals";
import { audit, diff, type FieldSpec } from "./audit";
import { activeOnly, getCatalogue } from "./catalogue";
import { warnOnVoid } from "./compliance";
import { priceNotes } from "./givenAway";
import { approvalNotice, deliveryNotice, draftNotice, orderPath } from "./notices";
import { checkCoupon } from "./offers";
import { activePerson } from "./people";
import { priceHistory } from "./priceHistory";
import { cancelPromises, movePromises, promisesFor, settlePromises } from "./promises";
import { getSettings } from "./settings";
import { issueInvoice } from "./invoicing";
import { stockChanged } from "./stockAlerts";
import { returnForOrder, takeForOrder } from "./stockOrders";
import { escapeLike, nextNumber } from "./util";
import { attachWritten, writtenOn } from "./written";

export type OrderRow = typeof orders.$inferSelect;
type Action = z.output<typeof orderActionSchema>;

/** Who is doing it. The public WhatsApp form has no user. */
export interface Actor {
  name: string;
  user: AuthUser | null;
}

export const staff = (user: AuthUser): Actor => ({ name: user.name, user });

function need(actor: Actor, permission: Permission): void {
  if (!actor.user?.permissions.includes(permission)) throw forbidden();
}

/** Giving something free, or typing a price, is for those who bill. */
function needBiller(actor: Actor): void {
  if (!actor.user?.permissions.some((p) => p === "billing" || p === "pos")) throw forbidden("Only someone who bills can set a price or give an item free");
}

/** What is free, and what is priced by hand, as text to compare: changing either is billing's matter. */
const freeOn = (lines: readonly OrderLine[]) => lines.filter((l) => l.complimentary).map((l) => `${compositionKey(l)}×${l.boxes}`).sort().join();
const ownPricesOn = (lines: readonly OrderLine[]) => lines.filter((l) => !l.complimentary && l.ownPricePaise).map((l) => `${compositionKey(l)}@${l.ownPricePaise}`).sort().join();
const couponOn = (lines: readonly PricedLine[]) => lines.find((l) => l.coupon)?.coupon ?? "";

/* ---------------------------------------------------------------- reading */

const needsApproval = (o: OrderRow) => o.isLate && o.status !== "cancelled" && !(o.productionAt && o.managementAt);
const checkPassed = (o: OrderRow) => o.checkResult === "passed" && o.checkRevision === o.revision;

/** Null for pickup. A delivery that left before deliveries were tracked has no status: it is read from the handover. */
const deliveryStatusOf = (o: OrderRow): DeliveryStatus | null =>
  o.fulfilment !== "delivery" ? null : ((o.deliveryStatus as DeliveryStatus | null) ?? (o.handoverAt ? "out" : "unassigned"));

export function deliveryOf(o: OrderRow): DeliveryInfo | null {
  const status = deliveryStatusOf(o);
  if (!status) return null;
  return {
    status,
    userId: o.deliveryUserId,
    person: o.handoverAgent ?? "",
    phone: o.deliveryAgentPhone ?? "",
    collectOnDelivery: o.collectOnDelivery,
    note: o.deliveryNote ?? "",
    dispatchedAt: o.handoverAt?.toISOString() ?? null,
    deliveredAt: o.deliveredAt?.toISOString() ?? null,
  };
}

function stagesOf(o: OrderRow): Stages {
  // Nothing is due on an order given free.
  const payment: PaymentState = o.totalPaise <= 0 || o.paidPaise >= o.totalPaise ? "paid" : o.paidPaise <= 0 ? "unpaid" : "partial";
  return {
    packing: o.packedAt ? "done" : "pending",
    check: o.checkRevision === o.revision && o.checkResult ? (o.checkResult as "passed" | "failed") : "pending",
    payment,
    invoice: o.invoiceNo ? "done" : "pending",
    handover: o.handoverAt ? (o.fulfilment === "pickup" ? "collected" : "dispatched") : "pending",
  };
}

export function summarise(o: OrderRow, catalogue: Catalogue): OrderSummary {
  const summary = o.lines.map((l) => `${l.boxes} × ${l.title}`).join(", ");
  const delivery = o.fulfilment === "delivery";
  return {
    id: o.id,
    ref: encryptId(o.id),
    orderNo: o.orderNo,
    channel: o.channel,
    source: o.source as OrderSource,
    status: o.status as OrderStatus,
    requiredDate: o.requiredDate,
    requiredTime: o.requiredTime,
    fulfilment: o.fulfilment as "pickup" | "delivery",
    customerName: o.customerName,
    phone: o.phone,
    boxes: o.boxes,
    summary,
    totalPaise: o.totalPaise,
    paidPaise: o.paidPaise,
    revision: o.revision,
    needsReprint: o.printedRevision !== null && o.printedRevision < o.revision && o.status !== "cancelled" && !o.handoverAt,
    isLate: o.isLate,
    needsApproval: needsApproval(o),
    holdReason: o.holdReason ?? "",
    stages: stagesOf(o),
    discountPaise: o.discountPaise ?? 0,
    priceDiffers: o.status !== "cancelled" && !o.invoiceNo && o.lines.some((l) => priceMoved(l, catalogue)),
    deliveryStatus: deliveryStatusOf(o),
    deliveryPerson: delivery ? (o.handoverAgent ?? "") : "",
    collectOnDelivery: delivery && o.collectOnDelivery,
    ...(o.extras ? { extras: extrasOf(o) } : {}),
  };
}

/** What the order says about its contact, purchase order and payment date, blank where nothing was entered. */
export const extrasOf = (o: Pick<OrderRow, "extras">): OrderExtras => ({ ...NO_ORDER_EXTRAS, ...o.extras });

/** Null when nothing is filled in. */
const keptExtras = (extras: StoredOrderExtras): StoredOrderExtras | null => (Object.values(extras).some(Boolean) ? extras : null);

/** What billing adds to an order's extras. It is never taken from the request, so an edit carries it over. */
function addedExtras(stored: StoredOrderExtras | null): Partial<StoredOrderExtras> {
  const { contactName: _name, contactPhone: _phone, poNumber: _po, poDate: _date, paymentDueDate: _due, ...added }: StoredOrderExtras = stored ?? NO_ORDER_EXTRAS;
  return added;
}

/** Why something is free, and the delivery charge waived when everything is. Cleared when nothing is. */
function freeNote(lines: readonly PricedLine[], reason: string, fulfilment: string, settings: Settings): Partial<StoredOrderExtras> {
  const waived = fulfilment === "delivery" && whollyFree(lines) ? settings.deliveryFeePaise : 0;
  return { complimentaryReason: lines.some((l) => l.complimentary) ? reason : undefined, complimentaryDeliveryPaise: waived || undefined };
}

/** For the order's history. The contact's name and number are not repeated there. */
function extrasSummary(before: OrderExtras, after: OrderExtras): string {
  const po = (e: OrderExtras) => [e.poNumber, e.poDate ? `dated ${formatDay(e.poDate)}` : ""].filter(Boolean).join(" ") || "none";
  const due = (e: OrderExtras) => (e.paymentDueDate ? formatDay(e.paymentDueDate) : "none");
  return [
    before.contactName !== after.contactName || before.contactPhone !== after.contactPhone ? "contact person changed" : "",
    po(before) !== po(after) ? `PO: ${po(before)} → ${po(after)}` : "",
    before.paymentDueDate !== after.paymentDueDate ? `payment due: ${due(before)} → ${due(after)}` : "",
  ]
    .filter(Boolean)
    .join("; ");
}

export interface ListFilter {
  date?: string;
  from?: string;
  to?: string;
  status?: string;
  fulfilment?: string;
  search?: string;
  view?: string;
  /** Counter bills are left out unless asked for by channel, or found by a search. */
  channel?: string;
}

/** Work queues. Each is what one role has left to do. A delivery collected at the door may leave before it is paid. */
export const VIEWS: Record<string, (o: OrderSummary) => boolean> = {
  drafts: (o) => o.status === "draft",
  held: (o) => o.status === "on_hold",
  approvals: (o) => o.needsApproval && o.status !== "draft",
  toPack: (o) => o.status === "confirmed" && o.stages.packing === "pending" && o.stages.handover === "pending",
  toCheck: (o) => o.status === "confirmed" && o.stages.packing === "done" && o.stages.check !== "passed" && o.stages.handover === "pending",
  toBill: (o) =>
    o.status === "confirmed" && o.stages.check === "passed" && (o.stages.invoice === "pending" || (o.stages.payment !== "paid" && !o.collectOnDelivery)) && o.stages.handover === "pending",
  toHandOver: (o) =>
    o.status === "confirmed" && o.stages.check === "passed" && o.stages.invoice === "done" && (o.stages.payment === "paid" || o.collectOnDelivery) && o.stages.handover === "pending",
  reprint: (o) => o.needsReprint && o.stages.handover === "pending",
};

/** The stored status every order of a view has, so the database can leave out the rest. The view still decides. */
const VIEW_STATUS: Record<string, string> = { drafts: "draft", held: "on_hold", toPack: "confirmed", toCheck: "confirmed", toBill: "confirmed", toHandOver: "confirmed" };

export async function listOrders(filter: ListFilter, limit = 500): Promise<OrderSummary[]> {
  const view = filter.view ? VIEWS[filter.view] : undefined;
  const where: (SQL | undefined)[] = [];
  const stored = view ? VIEW_STATUS[filter.view!] : undefined;
  if (stored) where.push(eq(orders.status, stored));
  // Every other queue is work still to be done before the order leaves.
  if (view && filter.view !== "drafts" && filter.view !== "held" && filter.view !== "approvals") where.push(isNull(orders.handoverAt));
  if (filter.date) where.push(eq(orders.requiredDate, filter.date));
  if (filter.from) where.push(gte(orders.requiredDate, filter.from));
  if (filter.to) where.push(lte(orders.requiredDate, filter.to));
  if (filter.status) where.push(eq(orders.status, filter.status));
  else if (!filter.search) where.push(ne(orders.status, "cancelled"));
  if (filter.fulfilment) where.push(eq(orders.fulfilment, filter.fulfilment));
  if (filter.channel === "pos") where.push(eq(orders.channel, "pos"));
  else if (view || !filter.search) where.push(eq(orders.channel, "order"));
  if (filter.search) {
    const term = filter.search.trim();
    const digits = term.replace(/\D/g, "");
    // Names are encrypted, so they are matched here, among the orders the other filters leave.
    const needle = term.toLowerCase();
    const named = (await db().select({ id: orders.id, name: orders.customerName }).from(orders).where(and(...where)))
      .filter((o) => o.name.toLowerCase().includes(needle))
      .map((o) => o.id);
    where.push(
      or(
        inArray(orders.id, named),
        ilike(orders.orderNo, `%${escapeLike(term)}%`),
        // Mobile numbers are encrypted: found by the whole number or by the last four digits.
        digits.length >= 10 ? eq(orders.phone, digits) : undefined,
        digits.length === 4 && term.length === 4 ? eq(orders.phoneLast4, digits) : undefined,
      ),
    );
  }
  const matching = db()
    .select()
    .from(orders)
    .where(and(...where))
    .orderBy(filter.search ? desc(orders.requiredDate) : asc(orders.requiredDate), asc(orders.requiredTime), asc(orders.orderNo));
  // A view is applied here, so the limit must come after it: cut first, the newest orders would never reach it.
  const [rows, catalogue] = await Promise.all([view ? matching : matching.limit(limit), getCatalogue()]);
  const list = rows.map((o) => summarise(o, catalogue));
  return view ? list.filter(view).slice(0, limit) : list;
}

/** Open orders from the last week onwards: what the dashboard counts. */
export function listOpenOrders(today: string): Promise<OrderSummary[]> {
  return listOrders({ from: addDays(today, -7) }, 2000);
}

async function row(executor: Executor, id: string, lock = false): Promise<OrderRow> {
  const query = executor.select().from(orders).where(eq(orders.id, id));
  const [found] = lock ? await query.for("update") : await query;
  if (!found) throw notFound("That order");
  return found;
}

/** Each line's booked price against today's list price, with how the price of what is on it has moved. */
async function priceChecks(lines: PricedLine[], catalogue: Catalogue): Promise<PriceCheck[]> {
  // A special box is priced as the box; plain and mixed boxes by their sweets.
  const sweetsOn = (l: PricedLine) => (l.kind === "special" ? [] : l.kind === "single" || l.kind === "loose" ? [l.productId ?? ""] : l.varieties.map((v) => v.productId));
  const boxOn = (l: PricedLine) => (l.kind === "special" ? [l.boxTypeId ?? ""] : []);
  const ids = (of: (l: PricedLine) => string[]) => [...new Set(lines.flatMap(of).filter(Boolean))];
  const [sweets, boxes] = await Promise.all([priceHistory("product", ids(sweetsOn)), priceHistory("box", ids(boxOn))]);

  return lines.map((line) => {
    const mine = new Set(line.kind === "special" ? boxOn(line) : sweetsOn(line));
    return {
      lineId: line.id,
      title: line.title,
      boxes: line.boxes,
      bookedPaise: line.unitPricePaise,
      listAtBookingPaise: bookedListPrice(line),
      listNowPaise: unitPrice(line, catalogue),
      offerName: line.offerName ?? "",
      ...(line.complimentary ? { complimentary: true } : hasOwnPrice(line) ? { ownPrice: true } : {}),
      differs: priceMoved(line, catalogue),
      history: (line.kind === "special" ? boxes : sweets).filter((c) => mine.has(c.recordId)).map(({ recordId: _, ...change }) => change),
    };
  });
}

export async function getOrder(id: string): Promise<OrderDetail> {
  const o = await row(db(), id);
  const [events, paid, invoice, catalogue, promises, written] = await Promise.all([
    db().select().from(orderEvents).where(eq(orderEvents.orderId, id)).orderBy(desc(orderEvents.createdAt)),
    db().select().from(payments).where(eq(payments.orderId, id)).orderBy(asc(payments.createdAt)),
    db().select().from(invoices).where(eq(invoices.orderId, id)),
    getCatalogue(),
    promisesFor({ orderId: id }),
    writtenOn(id),
  ]);
  const current = invoice.find((i) => !i.voidedAt);
  const approval = (by: string | null, when: Date | null) => (by && when ? { by, at: when.toISOString() } : null);
  return {
    ...summarise(o, catalogue),
    address: o.address ?? "",
    notes: o.notes ?? "",
    lines: o.lines,
    itemsTotalPaise: o.itemsTotalPaise,
    deliveryFeePaise: o.deliveryFeePaise,
    discountReason: o.discountReason ?? "",
    complimentaryReason: o.extras?.complimentaryReason ?? "",
    customerRef: encryptId(o.customerId),
    billing: o.billing ?? null,
    priceChecks: await priceChecks(o.lines, catalogue),
    delivery: deliveryOf(o),
    promises,
    printedRevision: o.printedRevision,
    productionApproval: approval(o.productionBy, o.productionAt),
    managementApproval: approval(o.managementBy, o.managementAt),
    check:
      o.checkRevision === o.revision && o.checkResult && o.checkedAt
        ? { result: o.checkResult as "passed" | "failed", by: o.checkedBy ?? "", at: o.checkedAt.toISOString(), notes: o.checkNotes ?? "" }
        : null,
    returnedPaise: paid.reduce((sum, p) => sum + (p.method === CREDIT_NOTE ? p.amountPaise : 0), 0),
    // A credit note is not money: it is shown with the credit notes.
    payments: paid.filter((p) => p.method !== CREDIT_NOTE).map((p) => ({
      id: p.id,
      method: p.method as PaymentMethod,
      amountPaise: p.amountPaise,
      reference: p.reference ?? "",
      by: p.receivedBy,
      at: p.createdAt.toISOString(),
      channel: (p.channel ?? "store") as PaymentChannel,
      collectedBy: p.collectedBy ?? p.receivedBy,
      handedInAt: p.handedInAt?.toISOString() ?? null,
    })),
    invoice: current ? { invoiceNo: current.invoiceNo, at: current.createdAt.toISOString(), totalPaise: current.totalPaise, taxPaise: current.taxPaise, onPortal: onPortal(current.compliance) } : null,
    portalCancel: invoice.filter((i) => i.voidedAt && onPortal(i.compliance).length).map((i) => ({ invoiceNo: i.invoiceNo, onPortal: onPortal(i.compliance) })),
    history: events.map((e) => ({ id: e.id, at: e.createdAt.toISOString(), by: e.userName, type: e.type, text: e.text })),
    createdBy: o.createdBy,
    createdAt: o.createdAt.toISOString(),
    written,
  };
}

/* ---------------------------------------------------------------- writing */

async function log(tx: Tx, orderId: string, actor: Actor, type: string, text: string, snapshot?: unknown): Promise<void> {
  await tx.insert(orderEvents).values({ orderId, type, text, userName: actor.name, snapshot: snapshot ?? null });
}

async function update(tx: Tx, id: string, set: Partial<typeof orders.$inferInsert>): Promise<void> {
  await tx
    .update(orders)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(orders.id, id));
}

/** Returns the notification to send after the transaction, when the invoice is also on a government portal. */
async function voidInvoice(tx: Tx, o: OrderRow, actor: Actor, reason: string): Promise<(() => void) | undefined> {
  const tell = await warnOnVoid(tx, o.id, o.orderNo, byActor(actor));
  await tx
    .update(invoices)
    .set({ voidedAt: new Date(), voidReason: reason })
    .where(and(eq(invoices.orderId, o.id), isNull(invoices.voidedAt)));
  return tell;
}

/** Before an invoice is made again. What stands on a government portal is cancelled there first. */
async function voidForRemake(tx: Tx, o: OrderRow, actor: Actor): Promise<(() => void) | undefined> {
  if (!o.invoiceNo) throw conflict("There is no invoice to make again");
  // A credit note names the invoice it corrects.
  const [note] = await tx.select({ no: salesReturns.returnNo }).from(salesReturns).where(eq(salesReturns.orderId, o.id)).limit(1);
  if (note) throw conflict(`Credit note ${note.no} was given against this invoice, so it cannot be made again`);
  const [current] = await tx.select({ at: invoices.createdAt, compliance: invoices.compliance }).from(invoices).where(and(eq(invoices.orderId, o.id), isNull(invoices.voidedAt))).for("update");
  if (current && !mayCancelBill(current.at, actor.user?.permissions.includes("approve.management") ?? false)) throw forbidden("Only a manager can redo an invoice from an earlier day");
  if (onPortal(current?.compliance).some((item) => item !== "file")) throw conflict("Cancel its IRN and e-way bill on the portal and mark them cancelled here first");
  return voidInvoice(tx, o, actor, "Made again");
}

/** Total = items (after offers) - one-off discount + delivery fee. */
function money(lines: PricedLine[], fulfilment: string, settings: Settings, discountPaise: number) {
  const items = itemsTotal(lines);
  if (discountPaise > items) {
    const message = `The discount cannot be more than the items total, ${formatMoney(items)}`;
    throw invalid(message, { discountPaise: message });
  }
  // Nothing is charged for an order given wholly free, its delivery included.
  const fee = fulfilment === "delivery" && !whollyFree(lines) ? settings.deliveryFeePaise : 0;
  return { boxes: totalBoxes(lines), itemsTotalPaise: items, deliveryFeePaise: fee, discountPaise, totalPaise: items - discountPaise + fee };
}

function checkLines(lines: OrderCreate["lines"], catalogue: Catalogue, settings: Settings): void {
  const issues = validateLines(lines, catalogue, settings);
  if (issues.length) {
    const fields = Object.fromEntries(issues.map((i) => [i.line < 0 ? "lines" : `lines.${i.line}`, i.message]));
    throw invalid(issues[0]!.message, fields);
  }
}

function checkDate(date: string): void {
  if (date < todayIso()) throw invalid("The required date is in the past", { requiredDate: "The required date is in the past" });
}

const CUSTOMER_FIELDS: Record<string, FieldSpec> = { name: { label: "Name" }, phone: { label: "Mobile" }, address: { label: "Address" }, companyName: { label: "Company" }, gstin: { label: "GSTIN" } };

const byActor = (actor: Actor) => ({ name: actor.name, id: actor.user?.id });

/** Writes what a booking says about a saved customer, and records what that changed. */
async function keepCurrent(tx: Tx, customer: typeof customers.$inferSelect, set: { name?: string; address?: string }, actor: Actor): Promise<void> {
  const changes = diff({ name: customer.name, address: customer.address ?? "" }, set, CUSTOMER_FIELDS);
  if (!changes.length) return;
  await tx.update(customers).set(set).where(eq(customers.id, customer.id));
  await audit(tx, byActor(actor), { module: "customer", recordId: customer.id, label: set.name ?? customer.name, action: "Details changed", changes });
}

/** One customer per mobile number. Booking an order creates them, or keeps their name and delivery address current. */
async function upsertCustomer(tx: Tx, input: { customerName: string; phone: string; address: string; fulfilment: string }, actor: Actor): Promise<string> {
  const address = input.fulfilment === "delivery" && input.address ? input.address : undefined;
  const find = () => tx.select().from(customers).where(eq(customers.phone, input.phone)).for("update");

  let [before] = await find();
  if (!before) {
    const values = { name: input.customerName, phone: input.phone, address: address ?? null };
    const [created] = await tx
      .insert(customers)
      .values({ ...values, phoneLast4: input.phone.slice(-4) })
      .onConflictDoNothing({ target: customers.phone })
      .returning({ id: customers.id });
    if (created) {
      await audit(tx, byActor(actor), { module: "customer", recordId: created.id, label: input.customerName, action: "Created", changes: diff(null, values, CUSTOMER_FIELDS) });
      return created.id;
    }
    // Another booking for the same number saved them a moment ago.
    [before] = await find();
  }

  await keepCurrent(tx, before!, { name: input.customerName, ...(address ? { address } : {}) }, actor);
  return before!.id;
}

/**
 * What an order keeps about billing: only a business's details. A cash bill is made out from the order itself when the
 * invoice is made, so nothing older can go stale here. The contact is the order's own customer.
 */
function businessBuyer(billing: InvoiceBuyer | null | undefined): InvoiceBuyer | null {
  if (billing?.type !== "gst") return null;
  return { type: "gst", name: "", company: billing.company, gstin: billing.gstin, address: billing.address, stateCode: gstinState(billing.gstin) || billing.stateCode };
}

/** A customer billed as a business is remembered as one, so the next bill fills itself in. What is saved already stays. */
async function keepBusiness(tx: Tx, customerId: string, billing: InvoiceBuyer | null | undefined, actor: Actor): Promise<void> {
  if (billing?.type !== "gst") return;
  const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId)).for("update");
  if (!customer || customer.phone === WALK_IN_PHONE || customer.companyName || customer.gstin) return;
  const set = { kind: "business" as const, companyName: billing.company, gstin: billing.gstin, stateCode: gstinState(billing.gstin) || billing.stateCode };
  await tx.update(customers).set(set).where(eq(customers.id, customerId));
  await audit(tx, byActor(actor), { module: "customer", recordId: customerId, label: customer.name, action: "Details changed", changes: diff({ companyName: "", gstin: "" }, set, CUSTOMER_FIELDS) });
}

/**
 * The customer an amended order belongs to. With the number unchanged it stays theirs, found by id: their mobile may
 * have changed since the booking, and looking the old one up would make a second customer. Only what this change says
 * about them is written back, not the older copy on the order.
 */
async function amendedCustomer(tx: Tx, o: OrderRow, input: OrderAmend, actor: Actor): Promise<string> {
  if (input.phone !== o.phone) return upsertCustomer(tx, input, actor);
  const set = {
    ...(input.customerName !== o.customerName ? { name: input.customerName } : {}),
    ...(input.fulfilment === "delivery" && input.address !== (o.address ?? "") ? { address: input.address } : {}),
  };
  if (Object.keys(set).length) {
    const [customer] = await tx.select().from(customers).where(eq(customers.id, o.customerId)).for("update");
    await keepCurrent(tx, customer!, set, actor);
  }
  return o.customerId;
}

export async function createOrderIn(tx: Tx, input: OrderCreate, actor: Actor): Promise<string> {
  const discount = input.discountPaise;
  if (discount) need(actor, "discounts");
  if (freeOn(input.lines) || ownPricesOn(input.lines)) needBiller(actor);
  checkDate(input.requiredDate);
  const settings = await getSettings(tx);
  const catalogue = activeOnly(await getCatalogue(tx));
  checkLines(input.lines, catalogue, settings);
  const lines = stampPrices(priceLines(input.lines, catalogue, [], input.coupon), [], actor.name);
  await checkCoupon(input.coupon, lines, catalogue, tx);
  const totals = money(lines, input.fulfilment, settings, discount);
  const orderNo = `HH-${await nextNumber(tx, "order", 1001)}`;
  const customerId = await upsertCustomer(tx, input, actor);
  const billing = businessBuyer(input.billing);
  await keepBusiness(tx, customerId, billing, actor);
  const [created] = await tx
    .insert(orders)
    .values({
      orderNo,
      source: input.source,
      status: "draft",
      customerId,
      billing,
      extras: keptExtras({ ...NO_ORDER_EXTRAS, ...input.extras, ...freeNote(lines, input.complimentaryReason, input.fulfilment, settings) }),
      customerName: input.customerName,
      phone: input.phone,
      phoneLast4: input.phone.slice(-4),
      requiredDate: input.requiredDate,
      requiredTime: input.requiredTime,
      fulfilment: input.fulfilment,
      address: input.fulfilment === "delivery" ? input.address : null,
      notes: input.notes || null,
      lines,
      ...totals,
      discountReason: discount ? input.discountReason : null,
      isLate: isLateRequest(input.requiredDate, todayIso(), settings.lateOrderDays),
      createdBy: actor.name,
    })
    .returning({ id: orders.id });
  const given = discount ? ` · discount ${formatMoney(discount)} (${input.discountReason})` : "";
  const byHand = (await attachWritten(tx, created!.id, input, actor.name)) ? " · written by hand" : "";
  const priced = priceNotes(lines, input.complimentaryReason).map((note) => ` · ${note}`).join("");
  await log(tx, created!.id, actor, "created", `Draft ${orderNo} booked (${input.source})${given}${priced}${byHand}`);
  return created!.id;
}

/**
 * Tells those who confirm orders about a draft, unless it has been confirmed in the meantime: "Save and confirm" books
 * the draft a moment before confirming it.
 */
export function announceDraft(id: string, bookedBy: string, bookerId?: string): void {
  setTimeout(() => {
    void getOrder(id)
      .then((o) => {
        if (o.status === "draft") notice(["orders.confirm"], draftNotice(o, orderPath(id), bookedBy), bookerId);
      })
      .catch((err) => console.error("draft notice failed", err instanceof Error ? err.message : err));
  }, 20_000).unref();
}

export async function createOrder(input: OrderCreate, actor: Actor): Promise<OrderDetail> {
  const id = await db().transaction((tx) => createOrderIn(tx, input, actor));
  changed("orders");
  announceDraft(id, `booked by ${actor.name}`, actor.user?.id);
  return getOrder(id);
}

interface Amendment {
  lines: PricedLine[];
  set: Partial<typeof orders.$inferInsert>;
  summary: string;
  type: "amended" | "substituted";
}

/** Applies a change and undoes every step that was done against the previous version. */
async function applyAmendment(tx: Tx, o: OrderRow, actor: Actor, change: Amendment): Promise<(() => void) | undefined> {
  const settings = await getSettings(tx);
  const date = change.set.requiredDate ?? o.requiredDate;
  const late = isLateRequest(date, todayIso(), settings.lateOrderDays);
  const confirmed = o.status === "confirmed";
  const tell = o.invoiceNo ? await voidInvoice(tx, o, actor, `Order amended to revision ${o.revision + 1}`) : undefined;
  await update(tx, o.id, {
    ...change.set,
    lines: change.lines,
    revision: o.revision + 1,
    packedAt: null,
    checkResult: null,
    checkRevision: null,
    checkedBy: null,
    checkedAt: null,
    checkNotes: null,
    invoiceNo: null,
    isLate: late,
    // A late change to a confirmed order needs fresh approval before it can be released.
    ...(late ? { productionBy: null, productionAt: null, managementBy: null, managementAt: null } : {}),
    ...(o.status === "awaiting_approval" && !late ? { status: "draft" } : {}),
  });
  const notes = [change.summary, o.invoiceNo ? `invoice ${o.invoiceNo} voided` : "", late && confirmed ? "late change: needs approval" : ""].filter(Boolean);
  await log(tx, o.id, actor, change.type, notes.join(" · "), {
    revision: o.revision,
    lines: o.lines,
    requiredDate: o.requiredDate,
    discountPaise: o.discountPaise ?? 0,
    totalPaise: o.totalPaise,
  });
  return tell;
}

function assertOpen(o: OrderRow): void {
  if (o.status === "cancelled") throw conflict("This order is cancelled");
  if (o.handoverAt) throw conflict("This order has already been handed over");
}

/** The same content, whatever order the keys were written in. */
const stable = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [z]) => a.localeCompare(z))) : v));

function amendmentSummary(o: OrderRow, lines: PricedLine[], input: OrderAmend): string {
  const changes: string[] = [];
  const text = (l: PricedLine[]) => l.map((x) => `${x.boxes} × ${x.title}`).join(", ");
  if (stable(o.lines) !== stable(lines)) changes.push(text(o.lines) === text(lines) ? "item details changed" : `items: ${text(o.lines)} → ${text(lines)}`);
  const byHand = (l: PricedLine[]) => [freeOn(l), ownPricesOn(l), couponOn(l)].join("/");
  if (byHand(o.lines) !== byHand(lines)) changes.push(priceNotes(lines, input.complimentaryReason).join(" · ") || "charged at the shop's prices again");
  if (o.requiredDate !== input.requiredDate) changes.push(`date: ${o.requiredDate} → ${input.requiredDate}`);
  if (o.requiredTime !== input.requiredTime) changes.push("time changed");
  if (o.fulfilment !== input.fulfilment) changes.push(`${o.fulfilment} → ${input.fulfilment}`);
  if ((o.address ?? "") !== (input.fulfilment === "delivery" ? input.address : "")) changes.push("address changed");
  if (o.customerName !== input.customerName || o.phone !== input.phone) changes.push("customer details changed");
  if ((o.notes ?? "") !== input.notes) changes.push("notes changed");
  const discount = o.discountPaise ?? 0;
  if (discount !== input.discountPaise) {
    changes.push(`discount: ${formatMoney(discount)} → ${formatMoney(input.discountPaise)}${input.discountPaise ? ` (${input.discountReason})` : ""}`);
  } else if (input.discountPaise && (o.discountReason ?? "") !== input.discountReason) {
    changes.push(`discount reason: ${input.discountReason}`);
  }
  return changes.join("; ");
}

/** An order that is no longer delivered keeps nothing about the delivery. */
const NO_DELIVERY = { deliveryStatus: null, deliveryUserId: null, deliveryAgentPhone: null, deliveryNote: null, collectOnDelivery: false, handoverAgent: null, deliveredAt: null };

export async function amendOrder(id: string, input: OrderAmend, actor: Actor): Promise<OrderDetail> {
  need(actor, "orders.write");
  let needsApprovalAgain = false;
  let tellBilling: (() => void) | undefined;
  await db().transaction(async (tx) => {
    const o = await row(tx, id, true);
    assertOpen(o);
    if (o.channel === "pos") throw conflict("A counter bill is changed at the counter, not in the order form");
    if (input.revision !== o.revision) throw conflict("Someone else changed this order. Reload it and apply your change again.");
    if (input.requiredDate !== o.requiredDate) checkDate(input.requiredDate);
    if (o.status === "confirmed" && input.changeNote.length < 3) {
      throw invalid("Say who asked for the change", { changeNote: "Say who asked for the change" });
    }
    const discount = input.discountPaise;
    const discountReason = discount ? input.discountReason : "";
    if (discount !== (o.discountPaise ?? 0) || discountReason !== (o.discountReason ?? "")) need(actor, "discounts");
    const reasonBefore = o.extras?.complimentaryReason ?? "";
    const freeReason = input.lines.some((l) => l.complimentary) ? input.complimentaryReason : "";
    if (freeOn(o.lines) !== freeOn(input.lines) || ownPricesOn(o.lines) !== ownPricesOn(input.lines) || freeReason !== reasonBefore) needBiller(actor);

    const settings = await getSettings(tx);
    const catalogue = await getCatalogue(tx);
    // Switched-off sweets stay usable on an order that already has them.
    const used = new Set(o.lines.flatMap((l) => [l.productId, l.boxTypeId, ...l.varieties.map((v) => v.productId)]));
    // Today's offers come along, for lines that are new: those already on the order keep the price and offer agreed.
    const usable: Catalogue = {
      ...catalogue,
      products: catalogue.products.filter((p) => p.isActive || used.has(p.id)),
      boxTypes: catalogue.boxTypes.filter((b) => b.isActive || used.has(b.id)),
    };
    checkLines(input.lines, usable, settings);
    const lines = stampPrices(priceLines(input.lines, usable, o.lines, input.coupon), o.lines, actor.name);
    // A code already on the order is not asked about again: it may have ended since.
    if (input.coupon !== couponOn(o.lines)) await checkCoupon(input.coupon, lines, usable, tx);
    const billing = input.billing === undefined ? businessBuyer(o.billing) : businessBuyer(input.billing);
    const rebilled = stable(businessBuyer(o.billing)) !== stable(billing);
    const billedTo = billing ? `billed to ${billing.company} (${billing.gstin})` : "billed as a cash customer";
    const typed = input.extras ?? extrasOf(o);
    const extras: StoredOrderExtras = { ...NO_ORDER_EXTRAS, ...typed, ...addedExtras(o.extras) };
    const noted = [extrasSummary(extrasOf(o), typed), freeReason && freeReason !== reasonBefore ? `free because: ${freeReason}` : ""].filter(Boolean).join("; ");
    const changes = amendmentSummary(o, lines, input);
    if (!changes) {
      // Nothing to pack or check again. An invoice made out to other billing details is cancelled; the contact,
      // purchase order and payment date are read from the order each time it is printed.
      if (!rebilled && !noted) return;
      if (rebilled && o.invoiceNo) tellBilling = await voidInvoice(tx, o, actor, "Billing details changed");
      await update(tx, o.id, { extras: keptExtras({ ...extras, complimentaryReason: freeReason || undefined }), ...(rebilled ? { billing, invoiceNo: null } : {}) });
      const said = [rebilled ? billedTo : "", noted, rebilled && o.invoiceNo ? `invoice ${o.invoiceNo} voided` : ""].filter(Boolean).join(" · ");
      await log(tx, o.id, actor, "amended", input.changeNote ? `${said} (${input.changeNote})` : said);
      if (rebilled) await keepBusiness(tx, o.customerId, billing, actor);
      return;
    }
    const totals = money(lines, input.fulfilment, settings, discount);
    // Past confirmation, a price, discount or free item typed by hand needs approving as it is saved.
    const priced = { lines, ...totals };
    const gate = mustBeApproved(o.status)
      ? await requireApproval(tx, { user: actor.user, approvalId: input.approvalId, context: `order:${o.id}`, priced, ok: standing(o) })
      : { priceOk: stillApproved(priced, o.priceOk), approval: null };
    const customerId = await amendedCustomer(tx, o, input, actor);
    if (rebilled) await keepBusiness(tx, customerId, billing, actor);
    const summary = [changes, noted, rebilled ? billedTo : ""].filter(Boolean).join("; ");
    tellBilling = await applyAmendment(tx, o, actor, {
      lines,
      type: "amended",
      summary: input.changeNote ? `${summary} (${input.changeNote})` : summary,
      set: {
        billing,
        extras: keptExtras({ ...extras, ...freeNote(lines, freeReason, input.fulfilment, settings) }),
        customerId,
        customerName: input.customerName,
        phone: input.phone,
        phoneLast4: input.phone.slice(-4),
        requiredDate: input.requiredDate,
        requiredTime: input.requiredTime,
        fulfilment: input.fulfilment,
        address: input.fulfilment === "delivery" ? input.address : null,
        notes: input.notes || null,
        ...totals,
        discountReason: discountReason || null,
        priceOk: gate.priceOk,
        ...(input.fulfilment === "delivery" ? {} : NO_DELIVERY),
      },
    });
    await noteApproval(tx, byActor(actor), { orderId: o.id, module: "order", label: o.orderNo }, gate.approval);
    needsApprovalAgain = o.status !== "draft" && isLateRequest(input.requiredDate, todayIso(), settings.lateOrderDays);
    if (customerId !== o.customerId) await movePromises(tx, o.id, customerId);
    if (totals.totalPaise <= o.paidPaise) await cancelPromises(tx, o.id, actor.name, "nothing is left to pay");
  });
  changed("orders");
  // A confirmed order with other quantities sets aside a different amount of stock.
  stockChanged();
  tellBilling?.();
  const order = await getOrder(id);
  if (needsApprovalAgain) notice(APPROVERS, approvalNotice(order, orderPath(id)), actor.user?.id);
  return order;
}

const APPROVERS: Permission[] = ["approve.production", "approve.management"];

const ACTION_PERMISSION: Record<Action["action"], Permission> = {
  confirm: "orders.confirm",
  hold: "orders.write",
  release: "orders.write",
  cancel: "orders.cancel",
  refund: "billing",
  approve: "orders.view",
  pack: "packing",
  check: "check",
  payment: "billing",
  assign: "billing",
  delivered: "delivery",
  delivery_failed: "delivery",
  invoice: "billing",
  handover: "billing",
  substitute: "orders.write",
  printed: "orders.view",
  details: "orders.write",
  // Checked again inside: whoever bills.
  price: "orders.view",
};

/** Confirmed and not cancelled. Money and the door still matter after an order has left. */
function requireLive(o: OrderRow): void {
  if (o.status === "cancelled") throw conflict("This order is cancelled");
  if (o.status !== "confirmed") throw conflict("Confirm the order first");
}

/** Confirmed, and still here. */
function requireConfirmed(o: OrderRow): void {
  assertOpen(o);
  requireLive(o);
}

function requireCheckPassed(o: OrderRow): void {
  if (!checkPassed(o)) throw conflict("The final check has not passed yet");
}

function requireChecked(o: OrderRow): void {
  requireConfirmed(o);
  requireCheckPassed(o);
}

function requireOut(o: OrderRow): void {
  requireLive(o);
  if (o.fulfilment !== "delivery") throw conflict("This order is for pickup");
  const status = deliveryStatusOf(o);
  if (status === "delivered") throw conflict("This order has already been delivered");
  if (status !== "out") throw conflict("This order is not out for delivery");
}

interface Received {
  method: PaymentMethod;
  amountPaise: number;
  reference: string;
  channel: PaymentChannel;
  collector: { name: string; userId: string | null };
}

/** Records money from the customer, and closes the commitments it covers. `field` names the amount box on the form. */
async function receive(tx: Tx, o: OrderRow, actor: Actor, received: Received, field: string): Promise<void> {
  const { method, amountPaise, reference, channel, collector } = received;
  const balance = o.totalPaise - o.paidPaise;
  if (amountPaise > balance) throw invalid(`Only ${formatMoney(balance)} is due`, { [field]: `Only ${formatMoney(balance)} is due` });
  const paidPaise = o.paidPaise + amountPaise;
  await tx.insert(payments).values({
    orderId: o.id,
    method,
    amountPaise,
    reference: reference || null,
    receivedBy: actor.name,
    channel,
    collectedBy: collector.name,
    collectedByUserId: collector.userId,
  });
  await update(tx, o.id, { paidPaise });
  const by = channel === "delivery" ? ` on delivery, collected by ${collector.name}` : collector.name !== actor.name ? `, collected by ${collector.name}` : "";
  await log(tx, o.id, actor, "payment", `Received ${formatMoney(amountPaise)} by ${PAYMENT_METHOD_LABELS[method]}${by}`);
  await settlePromises(tx, { id: o.id, totalPaise: o.totalPaise, paidPaise }, actor.name);
}

/** Money on a cancelled order goes back: a negative payment, so the day's money and the books come out right. */
async function giveBack(tx: Tx, o: OrderRow, actor: Actor, method: PaymentMethod, amountPaise: number, reference: string): Promise<void> {
  await tx.insert(payments).values({
    orderId: o.id,
    method,
    amountPaise: -amountPaise,
    reference: reference || `Cancelled ${o.orderNo}`,
    receivedBy: actor.name,
    channel: "store",
    collectedBy: actor.name,
    collectedByUserId: actor.user?.id ?? null,
  });
  await update(tx, o.id, { paidPaise: o.paidPaise - amountPaise });
  await log(tx, o.id, actor, "payment", `Gave back ${formatMoney(amountPaise)} by ${PAYMENT_METHOD_LABELS[method]}`);
}

/**
 * Who holds money taken at the door: the name given; else a delivery person recording it themselves; else whoever is
 * delivering.
 */
function doorCollector(o: OrderRow, actor: Actor, named: string): Received["collector"] {
  const self = actor.user && !actor.user.permissions.includes("billing") ? actor.user : null;
  const name = named || self?.name || o.handoverAgent || actor.name;
  if (self && name === self.name) return { name, userId: self.id };
  if (name === o.handoverAgent) return { name, userId: o.deliveryUserId };
  return { name, userId: name === actor.name ? (actor.user?.id ?? null) : null };
}

/** Returns what to do once the change is saved, if anything. */
async function perform(tx: Tx, o: OrderRow, action: Action, actor: Actor): Promise<(() => void) | void> {
  const now = new Date();
  const settings = await getSettings(tx);

  switch (action.action) {
    case "confirm": {
      assertOpen(o);
      if (o.status === "confirmed") return;
      if (o.status === "on_hold") throw conflict("Resolve the query and release the hold first");
      if (o.requiredDate < todayIso()) throw conflict("The required date is in the past. Change the date first.");
      if (o.fulfilment === "delivery" && !action.deliveryFeasible) throw invalid("Check that we can deliver to this address", { deliveryFeasible: "Required" });
      checkLines(o.lines, await getCatalogue(tx), settings);
      // A draft may hold prices typed by hand; it is not confirmed until an administrator has approved them.
      const { priceOk, approval } = await requireApproval(tx, {
        user: actor.user,
        approvalId: action.approvalId,
        context: `order:${o.id}`,
        priced: { lines: o.lines, discountPaise: o.discountPaise ?? 0, itemsTotalPaise: o.itemsTotalPaise, totalPaise: o.totalPaise },
        ok: standing(o),
      });
      await update(tx, o.id, { priceOk });
      await noteApproval(tx, byActor(actor), { orderId: o.id, module: "order", label: o.orderNo }, approval);
      const late = isLateRequest(o.requiredDate, todayIso(), settings.lateOrderDays);
      const approved = Boolean(o.productionAt && o.managementAt);
      if (late && !approved) {
        await update(tx, o.id, { status: "awaiting_approval", isLate: true });
        await log(tx, o.id, actor, "late", "Reviewed with customer. Late request: waiting for production and management");
        return () => notice(APPROVERS, approvalNotice(o, orderPath(o.id)), actor.user?.id);
      } else {
        await update(tx, o.id, { status: "confirmed", isLate: late });
        await log(tx, o.id, actor, "confirmed", "Reviewed with customer, availability verified. Order confirmed");
      }
      return;
    }

    case "approve": {
      assertOpen(o);
      need(actor, action.as === "production" ? "approve.production" : "approve.management");
      if (!o.isLate) throw conflict("This order does not need approval");
      const other = action.as === "production" ? o.managementAt : o.productionAt;
      await update(tx, o.id, {
        ...(action.as === "production" ? { productionBy: actor.name, productionAt: now } : { managementBy: actor.name, managementAt: now }),
        ...(other && o.status === "awaiting_approval" ? { status: "confirmed" } : {}),
      });
      await log(tx, o.id, actor, "approved", `Approved for ${action.as}${other && o.status === "awaiting_approval" ? ". Order confirmed" : ""}`);
      return;
    }

    case "hold":
      assertOpen(o);
      await update(tx, o.id, { status: "on_hold", holdReason: action.reason });
      await log(tx, o.id, actor, "held", `Held: ${action.reason}`);
      return;

    case "release":
      assertOpen(o);
      if (o.status !== "on_hold") throw conflict("This order is not on hold");
      await update(tx, o.id, { status: "draft", holdReason: null });
      await log(tx, o.id, actor, "released", `Hold resolved: ${action.resolution}. Confirm it again`);
      return;

    case "cancel": {
      assertOpen(o);
      const tell = o.invoiceNo ? await voidInvoice(tx, o, actor, "Order cancelled") : undefined;
      await update(tx, o.id, { status: "cancelled", invoiceNo: null });
      const held = o.paidPaise > 0 && !action.refundMethod ? ` · ${formatMoney(o.paidPaise)} still to be given back` : "";
      await log(tx, o.id, actor, "cancelled", `Cancelled: ${action.reason}${held}`);
      await cancelPromises(tx, o.id, actor.name, "the order was cancelled");
      if (action.refundMethod && o.paidPaise > 0) {
        need(actor, "billing");
        await giveBack(tx, o, actor, action.refundMethod, o.paidPaise, "");
      }
      return tell;
    }

    case "refund": {
      if (o.status !== "cancelled") throw conflict("Money is given back here once an order is cancelled");
      if (action.amountPaise > o.paidPaise) throw invalid(o.paidPaise > 0 ? `Only ${formatMoney(o.paidPaise)} is held on this order` : "No money is held on this order", { amountPaise: "More than is held" });
      await giveBack(tx, o, actor, action.method, action.amountPaise, action.reference);
      return;
    }

    case "pack":
      requireConfirmed(o);
      if (action.packed) await update(tx, o.id, { packedAt: now });
      else await update(tx, o.id, { packedAt: null, checkResult: null, checkRevision: null });
      await log(tx, o.id, actor, "packing", action.packed ? "Packed" : "Marked not packed");
      return;

    case "check": {
      requireConfirmed(o);
      if (!o.packedAt) throw conflict("Pack the order before the final check");
      const failed = CHECK_ITEMS.filter((c) => !action.checklist[c.key]).map((c) => c.label);
      if (failed.length && action.notes.length < 3) throw invalid("Say what is wrong", { notes: "Say what is wrong" });
      await update(tx, o.id, {
        checkResult: failed.length ? "failed" : "passed",
        checkRevision: o.revision,
        checkedBy: actor.name,
        checkedAt: now,
        checkNotes: action.notes || null,
        // Something wrong: it goes back to packing, and is checked again after correction.
        ...(failed.length ? { packedAt: null } : {}),
      });
      await log(tx, o.id, actor, failed.length ? "check_failed" : "check", failed.length ? `Final check FAILED (${failed.join(", ")}): ${action.notes}` : "Final check approved");
      return;
    }

    case "payment": {
      // Payment opens after the final check, and stays open once the order has left.
      requireLive(o);
      requireCheckPassed(o);
      const delivery = o.fulfilment === "delivery";
      const collects = delivery && o.collectOnDelivery;
      const atDoor = action.channel === "delivery";
      if (atDoor && !collects) throw invalid("This order is not marked collect on delivery", { channel: "Not collected on delivery" });
      if (atDoor && !o.handoverAt && o.deliveryStatus !== "failed") throw conflict("This order has not gone out for delivery yet");
      if (delivery && !collects && !DELIVERY_PAYMENT_METHODS.includes(action.method)) {
        throw invalid("Delivery orders are not paid in cash", { method: "Choose a way of paying other than cash" });
      }
      const collector = atDoor
        ? doorCollector(o, actor, action.collectedBy)
        : action.collectedBy && action.collectedBy !== actor.name
          ? { name: action.collectedBy, userId: null }
          : { name: actor.name, userId: actor.user?.id ?? null };
      await receive(tx, o, actor, { method: action.method, amountPaise: action.amountPaise, reference: action.reference, channel: action.channel, collector }, "amountPaise");
      return;
    }

    case "invoice": {
      // A counter bill was never packed or checked. Making an invoice again is for after the goods have gone, too.
      if (o.channel === "pos") requireLive(o);
      else if (action.remake) {
        requireLive(o);
        requireCheckPassed(o);
      } else requireChecked(o);
      const tell = action.remake ? await voidForRemake(tx, o, actor) : undefined;
      const issued = await issueInvoice(tx, action.remake ? { ...o, invoiceNo: null } : o, actor.name, action.buyer);
      await keepBusiness(tx, o.customerId, action.buyer, actor);
      await log(tx, o.id, actor, "invoice", `${issued.type === "gst" ? "GST invoice" : "Invoice"} ${issued.invoiceNo} for ${formatMoney(issued.totalPaise)}`);
      return tell;
    }

    case "handover": {
      requireChecked(o);
      if (needsApproval(o)) throw conflict("This late change still needs production and management approval");
      const due = o.totalPaise - o.paidPaise;
      const delivery = o.fulfilment === "delivery";
      if (due > 0 && !(delivery && o.collectOnDelivery)) throw conflict(`Payment pending: ${formatMoney(due)}`);
      if (!o.invoiceNo) throw conflict("Generate the invoice first");
      if (!delivery) {
        if (!action.customerVerified) throw invalid("Verify the customer first", { customerVerified: "Required" });
        await update(tx, o.id, { handoverAt: now, handoverAgent: action.agent || null });
        await takeForOrder(tx, o, actor.name);
        await log(tx, o.id, actor, "handover", "Customer verified. Collected");
        return;
      }
      // With someone already assigned, what is typed at dispatch is a booking number; otherwise it says who takes it.
      const person = o.handoverAgent || action.agent;
      if (due > 0 && !person) throw conflict("Say who is delivering it: they collect the money");
      await update(tx, o.id, { deliveryStatus: "out", handoverAt: now, handoverAgent: person || null, deliveredAt: null });
      await takeForOrder(tx, o, actor.name);
      const booking = o.handoverAgent && action.agent !== o.handoverAgent ? action.agent : "";
      const notes = [`Handed to delivery${person ? `: ${person}` : ""}`, booking ? `booking ${booking}` : "", due > 0 ? `collect ${formatMoney(due)} at the door` : ""];
      await log(tx, o.id, actor, "handover", notes.filter(Boolean).join(" · "));
      return;
    }

    case "assign": {
      if (o.status === "cancelled") throw conflict("This order is cancelled");
      const status = deliveryStatusOf(o);
      if (!status) throw conflict("This order is for pickup");
      if (status === "delivered") throw conflict("This order has already been delivered");
      const member = action.deliveryUserId ? await activePerson(tx, action.deliveryUserId) : null;
      if (action.deliveryUserId && !member) throw invalid("That person is not on the staff list", { deliveryUserId: "Choose from the list" });
      if (!member && action.agentPhone && !action.agentName) throw invalid("Enter the agent's name", { agentName: "Enter the agent's name" });
      const person = member ? member.name : action.agentName;
      const phone = member ? member.phone : action.agentPhone;
      const due = o.totalPaise - o.paidPaise;
      if (status === "out" && due > 0) {
        if (!action.collectOnDelivery) throw conflict("It is already out with money due, so it stays collect on delivery");
        if (!person) throw conflict("Someone has to collect the money: choose who is delivering");
      }
      const next: DeliveryStatus = status === "out" ? "out" : person ? "assigned" : "unassigned";
      const samePerson = person === (o.handoverAgent ?? "") && (member?.id ?? null) === o.deliveryUserId;
      const notes = [
        samePerson ? "" : person ? `Delivery assigned to ${person}` : "Delivery assignment removed",
        action.collectOnDelivery === o.collectOnDelivery ? "" : action.collectOnDelivery ? "Marked collect on delivery" : "No longer collect on delivery",
        samePerson && phone !== (o.deliveryAgentPhone ?? "") ? "Delivery mobile number changed" : "",
        action.note === (o.deliveryNote ?? "") ? "" : "Delivery note changed",
      ].filter(Boolean);
      if (!notes.length && next === status) return;
      await update(tx, o.id, {
        deliveryStatus: next,
        deliveryUserId: member?.id ?? null,
        handoverAgent: person || null,
        deliveryAgentPhone: phone || null,
        collectOnDelivery: action.collectOnDelivery,
        deliveryNote: action.note || null,
      });
      await log(tx, o.id, actor, "delivery", notes.join(" · ") || "Ready to be sent again");

      if (!member || member.id === o.deliveryUserId || member.id === actor.user?.id) return;
      const collect = action.collectOnDelivery ? Math.max(0, due) : 0;
      return () => noticeUser(member.id, deliveryNotice(o, orderPath(o.id), collect));
    }

    case "delivered": {
      requireOut(o);
      const { collected } = action;
      if (collected && !o.collectOnDelivery) throw conflict("This order is not marked collect on delivery");
      await update(tx, o.id, { deliveryStatus: "delivered", deliveredAt: now, deliveryNote: action.note || o.deliveryNote });
      await log(tx, o.id, actor, "delivered", `Delivered${o.handoverAgent ? ` by ${o.handoverAgent}` : ""}${action.note ? `: ${action.note}` : ""}`);
      if (collected) await receive(tx, o, actor, { ...collected, channel: "delivery", collector: doorCollector(o, actor, "") }, "collected.amountPaise");
      return;
    }

    case "delivery_failed": {
      requireOut(o);
      // Back at the shop: it can be assigned and handed over again.
      await update(tx, o.id, { deliveryStatus: "failed", handoverAt: null, deliveryNote: action.reason });
      await returnForOrder(tx, o.id, actor.name);
      await log(tx, o.id, actor, "delivery_failed", `Not delivered${o.handoverAgent ? ` (${o.handoverAgent})` : ""}: ${action.reason}`);
      return;
    }

    case "substitute": {
      assertOpen(o);
      const line = o.lines.find((l) => l.id === action.lineId);
      if (!line) throw notFound("That item");
      const catalogue = await getCatalogue(tx);
      const from = catalogue.products.find((p) => p.id === action.fromProductId);
      const to = catalogue.products.find((p) => p.id === action.toProductId && p.isActive);
      if (!from || !to || (line.productId !== from.id && !line.varieties.some((v) => v.productId === from.id))) {
        throw invalid("Choose the sweet to replace and its replacement");
      }
      const swapped = o.lines.map((l) => {
        if (l.id !== line.id) return l;
        const next = {
          ...l,
          productId: l.productId === from.id ? to.id : l.productId,
          varieties: l.varieties.map((v) => (v.productId === from.id ? { ...v, productId: to.id } : v)),
        };
        // Only the names change. The agreed price, list price and offer stay: a substitution is our change, not the customer's.
        return { ...next, ...describeLine(next, catalogue) };
      });
      checkLines(swapped, catalogue, settings);
      // What was approved was what the line had on it: other sweets free, or at that price, need approving again.
      const priced = { lines: swapped, discountPaise: o.discountPaise ?? 0, itemsTotalPaise: o.itemsTotalPaise, totalPaise: o.totalPaise };
      const gate = mustBeApproved(o.status)
        ? await requireApproval(tx, { user: actor.user, approvalId: action.approvalId, context: `order:${o.id}`, priced, ok: standing(o) })
        : { priceOk: stillApproved(priced, o.priceOk), approval: null };
      const tell = await applyAmendment(tx, o, actor, {
        lines: swapped,
        type: "substituted",
        set: { priceOk: gate.priceOk },
        summary: `${from.name} → ${to.name}, approved by ${action.approvedBy}`,
      });
      await noteApproval(tx, byActor(actor), { orderId: o.id, module: "order", label: o.orderNo }, gate.approval);
      if (o.status !== "draft" && isLateRequest(o.requiredDate, todayIso(), settings.lateOrderDays)) {
        return () => {
          tell?.();
          notice(APPROVERS, approvalNotice(o, orderPath(o.id)), actor.user?.id);
        };
      }
      return tell;
    }

    case "printed":
      await update(tx, o.id, { printedRevision: o.revision });
      return;

    case "details": {
      if (o.status === "cancelled") throw conflict("This order is cancelled");
      const noted = extrasSummary(extrasOf(o), action.extras);
      if (!noted) return;
      await update(tx, o.id, { extras: keptExtras({ ...NO_ORDER_EXTRAS, ...action.extras, ...addedExtras(o.extras) }) });
      await log(tx, o.id, actor, "amended", noted);
      return;
    }

    case "price": {
      needBiller(actor);
      assertOpen(o);
      if (o.invoiceNo) throw conflict("The invoice is already made. Change the order to change a price.");
      const wanted = new Map(action.prices.map((p) => [p.lineId, p.ownPricePaise]));
      for (const [lineId, price] of wanted) {
        const line = o.lines.find((l) => l.id === lineId);
        if (!line) throw notFound("That item");
        if (price && line.complimentary) throw invalid(`${line.title} is free: it has no price to set`);
      }
      const asked = o.lines.map((l) => (wanted.has(l.id) ? { ...l, ownPricePaise: wanted.get(l.id) } : l));
      const lines = stampPrices(priceLines(asked, await getCatalogue(tx), o.lines, couponOn(o.lines)), o.lines, actor.name);
      const changes = lines.flatMap((l, i) => {
        const was = o.lines[i]!.unitPricePaise;
        return l.unitPricePaise === was ? [] : [`${l.title} ${formatMoney(was)} → ${formatMoney(l.unitPricePaise)}`];
      });
      if (!changes.length) return;
      const itemsTotalPaise = itemsTotal(lines);
      const discount = o.discountPaise ?? 0;
      if (discount > itemsTotalPaise) throw invalid(`The discount of ${formatMoney(discount)} is more than the items would come to`);
      const totalPaise = itemsTotalPaise - discount + o.deliveryFeePaise;
      if (totalPaise < o.paidPaise) throw conflict(`${formatMoney(o.paidPaise)} has been taken already: the total cannot go below that`);
      const priced = { lines, discountPaise: discount, itemsTotalPaise, totalPaise };
      const gate = mustBeApproved(o.status)
        ? await requireApproval(tx, { user: actor.user, approvalId: action.approvalId, context: `order:${o.id}`, priced, ok: standing(o) })
        : { priceOk: stillApproved(priced, o.priceOk), approval: null };
      await noteApproval(tx, byActor(actor), { orderId: o.id, module: "order", label: o.orderNo }, gate.approval);
      await update(tx, o.id, {
        priceOk: gate.priceOk,
        lines,
        itemsTotalPaise,
        totalPaise,
        // A new revision, so a form opened before this cannot save over it. The goods are the same: the check stands.
        revision: o.revision + 1,
        ...(o.checkRevision === o.revision ? { checkRevision: o.revision + 1 } : {}),
      });
      await log(tx, o.id, actor, "amended", `Price at billing: ${changes.join(", ")}`, { revision: o.revision, lines: o.lines, totalPaise: o.totalPaise });
      if (totalPaise <= o.paidPaise) await cancelPromises(tx, o.id, actor.name, "nothing is left to pay");
      return;
    }
  }
}

export async function actOnOrder(id: string, action: Action, actor: Actor): Promise<OrderDetail> {
  need(actor, ACTION_PERMISSION[action.action]);
  const after = await db().transaction(async (tx) => {
    const o = await row(tx, id, true);
    // A counter bill is made, cancelled and refunded at the counter, which also puts its stock back.
    if (o.channel === "pos" && action.action !== "printed" && !(action.action === "invoice" && action.remake)) throw conflict("This is a counter bill: handle it at the counter");
    return perform(tx, o, action, actor);
  });
  changed("orders");
  // Confirming, cancelling and handing over all change what stock is free.
  stockChanged();
  after?.();
  return getOrder(id);
}

/** Full records for batch printing. */
export async function getOrdersForDate(date: string): Promise<OrderDetail[]> {
  const rows = await db()
    .select({ id: orders.id })
    .from(orders)
    // Counter bills were handed over as they were made: there is no order slip to print for them.
    .where(and(eq(orders.requiredDate, date), inArray(orders.status, ["confirmed"]), eq(orders.channel, "order")))
    .orderBy(asc(orders.requiredTime), asc(orders.orderNo));
  return Promise.all(rows.map((r) => getOrder(r.id)));
}

export type { OrderAction };
