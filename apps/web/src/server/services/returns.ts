/**
 * Goods coming back. A sales return is a credit note against the order's invoice: its value comes off what is due,
 * anything paid beyond that is handed back, and the sweets can go back into stock. A purchase return is a debit note:
 * the goods leave stock and their value comes off what the supplier is owed. Each is entered beside the payments, as a
 * CREDIT_NOTE or DEBIT_NOTE row, so every sum of what is due already allows for it. No money moves with that row.
 */
import {
  CREDIT_NOTE,
  DEBIT_NOTE,
  DELIVERY_LINE,
  OLD_BILL_NOTE,
  PAYMENT_METHOD_LABELS,
  WALK_IN_PHONE,
  billTax,
  deliveryReturned,
  formatMoney,
  formatQty,
  mayCancelBill,
  orderNeeds,
  purchaseReturnValue,
  returnShare,
  todayIso,
  type PaymentMethod,
  type PurchaseReturn,
  type PurchaseReturnDoc,
  type PurchaseReturnable,
  type ReturnLine,
  type SalesReturn,
  type SalesReturnDoc,
  type SalesReturnable,
  type purchaseReturnSchema,
  type salesReturnSchema,
} from "@hetal/core";
import { and, asc, desc, eq, gte, isNull, lte } from "drizzle-orm";
import type { z } from "zod";
import type { AuthUser } from "../auth/sessions";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { invoices, materials, orderEvents, orders, payments, products, purchaseReturns, purchases, salesReturns, stockLots, supplierPayments, suppliers } from "../db/schema";
import { conflict, forbidden, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit } from "./audit";
import { getCatalogue } from "./catalogue";
import { portalPrint, snapshotOf } from "./invoicing";
import { cancelPromises } from "./promises";
import { purchasesChanged, supplierNames } from "./purchasing";
import { getSettings } from "./settings";
import { keyOf, levelOf, lockItem, putBackSome, receiveStock, stockLevels, takeFromLot, takeStock } from "./stock";
import { stockChanged } from "./stockAlerts";
import { nextNumber } from "./util";

type OrderRow = typeof orders.$inferSelect;
type PurchaseRecord = typeof purchases.$inferSelect;

const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((total, row) => total + of(row), 0);
const between = (column: typeof salesReturns.date | typeof purchaseReturns.date, from?: string, to?: string) => and(from ? gte(column, from) : undefined, to ? lte(column, to) : undefined);

/* ---------------------------------------------------------------- sales returns: reading */

function toSalesReturn(r: typeof salesReturns.$inferSelect, o: { orderNo: string; customerName: string; phone: string }): SalesReturn {
  return {
    id: r.id,
    returnNo: r.returnNo,
    date: r.date,
    orderRef: encryptId(r.orderId),
    orderNo: o.orderNo,
    invoiceNo: r.invoiceNo,
    customerName: o.customerName,
    phone: o.phone === WALK_IN_PHONE ? "" : o.phone,
    lines: r.lines,
    totalPaise: r.totalPaise,
    taxPaise: r.taxPaise,
    reason: r.reason,
    restocked: r.restocked,
    refundMethod: (r.refundMethod as PaymentMethod | null) ?? null,
    refundPaise: r.refundPaise,
    by: r.createdBy,
    at: r.createdAt.toISOString(),
  };
}

/** What can still come back of an order, and why nothing can when nothing can. */
async function salesState(executor: Executor, order: OrderRow) {
  const [invoice] = await executor
    .select()
    .from(invoices)
    .where(and(eq(invoices.orderId, order.id), isNull(invoices.voidedAt)))
    .orderBy(desc(invoices.createdAt))
    .limit(1);
  const rows = await executor.select().from(salesReturns).where(eq(salesReturns.orderId, order.id)).orderBy(desc(salesReturns.createdAt));
  const snapshot = invoice ? await snapshotOf(invoice.snapshot, order.orderNo) : null;
  const back = new Map<string, number>();
  for (const line of rows.flatMap((r) => r.lines)) back.set(line.lineId, (back.get(line.lineId) ?? 0) + line.qty);
  // An invoice's lines stand in the order's own order: an order cannot be changed after it has left.
  const matches = snapshot?.bill.lines.length === order.lines.length;
  const lines = matches
    ? order.lines.map((l, i) => {
        const bill = snapshot.bill.lines[i]!;
        return { lineId: l.id, name: bill.title, detail: l.detail, qty: l.boxes, returnedQty: back.get(l.id) ?? 0, valuePaise: bill.totalPaise, gstRate: bill.gstRate, hsn: bill.hsn };
      })
    : [];
  const blocked =
    order.status === "cancelled"
      ? "This order was cancelled"
      : order.status !== "confirmed" || !order.handoverAt
        ? "Nothing has left the shop yet"
        : order.fulfilment === "delivery" && order.channel !== "pos" && order.deliveryStatus !== "delivered"
          ? "Mark it delivered first. If it came back undelivered, use Not delivered."
          : !invoice
            ? "There is no invoice to give a credit note against"
            : !matches
              ? "The invoice no longer matches the order"
              : lines.every((l) => l.returnedQty >= l.qty)
                ? "Everything on this bill has already come back"
                : "";
  return { invoice, snapshot, lines, delivery: matches ? snapshot.bill.delivery : null, notes: rows, blocked };
}

async function orderRow(executor: Executor, id: string, lock = false): Promise<OrderRow> {
  const query = executor.select().from(orders).where(eq(orders.id, id));
  const [found] = lock ? await query.for("update") : await query;
  if (!found) throw notFound("That order");
  return found;
}

export async function salesReturnable(orderId: string): Promise<SalesReturnable> {
  const order = await orderRow(db(), orderId);
  const state = await salesState(db(), order);
  return {
    blocked: state.blocked,
    duePaise: order.status === "confirmed" ? Math.max(0, order.totalPaise - order.paidPaise) : 0,
    deliveryPaise: state.delivery?.totalPaise ?? 0,
    ...(order.extras?.platform ? { platform: order.extras.platform.platform } : {}),
    lines: state.lines.map(({ gstRate: _rate, hsn: _hsn, ...line }) => line),
    notes: state.notes.map((r) => toSalesReturn(r, order)),
  };
}

const salesRows = () =>
  db()
    .select({ note: salesReturns, orderNo: orders.orderNo, customerName: orders.customerName, phone: orders.phone })
    .from(salesReturns)
    .innerJoin(orders, eq(orders.id, salesReturns.orderId));

/** Credit notes, newest first. Both ends of the period are optional. */
export async function listSalesReturns(from?: string, to?: string): Promise<SalesReturn[]> {
  const rows = await salesRows().where(between(salesReturns.date, from, to)).orderBy(desc(salesReturns.date), desc(salesReturns.createdAt));
  return rows.map((r) => toSalesReturn(r.note, r));
}

/** A credit note with what its paper needs: the seller and buyer as they stand on the invoice it corrects. */
export async function salesReturnDoc(id: string): Promise<SalesReturnDoc> {
  const [row] = await salesRows().where(eq(salesReturns.id, id));
  if (!row) throw notFound("That credit note");
  const [invoice] = await db().select().from(invoices).where(eq(invoices.invoiceNo, row.note.invoiceNo));
  if (!invoice) throw notFound("Its invoice");
  const snapshot = await snapshotOf(invoice.snapshot, row.orderNo);
  return {
    ...toSalesReturn(row.note, row),
    seller: snapshot.seller,
    buyer: snapshot.buyer,
    invoiceAt: invoice.createdAt.toISOString(),
    interState: snapshot.buyer.stateCode !== snapshot.seller.stateCode,
    einvoice: (await portalPrint({ einvoice: invoice.compliance?.creditNotes?.[row.note.returnNo]?.einvoice })).einvoice,
  };
}

/* ---------------------------------------------------------------- sales returns: writing */

/** Billing staff at any time; the counter for its own bills, on the same terms as cancelling one. */
function mayReturn(user: AuthUser, order: OrderRow, billedAt: Date): void {
  if (user.permissions.includes("billing")) return;
  if (order.channel !== "pos" || !user.permissions.includes("pos")) throw forbidden("Only billing staff can take goods back on this order");
  if (!mayCancelBill(billedAt, user.permissions.includes("approve.management"))) throw forbidden(OLD_BILL_NOTE.replace("cancel a bill", "take goods back on a bill"));
}

/**
 * The sweets of the returned boxes go back into the batches they were sold from. Packing is not used again.
 * `earlier` is what had come back of each line before this note.
 */
async function restock(tx: Tx, order: OrderRow, lines: readonly ReturnLine[], earlier: ReadonlyMap<string, number>, returnNo: string, byName: string): Promise<void> {
  const catalogue = await getCatalogue(tx);
  const wanted = new Map<string, number>();
  for (const l of order.lines) {
    const returned = lines.find((r) => r.lineId === l.id);
    if (!returned) continue;
    // As running totals, line by line: rounded on its own, each part could add up to more than was taken out.
    const taken = (boxes: number) => orderNeeds([{ ...l, boxes }], catalogue).qty;
    const before = earlier.get(l.id) ?? 0;
    const already = taken(before);
    for (const [id, total] of taken(before + returned.qty)) wanted.set(id, (wanted.get(id) ?? 0) + total - (already.get(id) ?? 0));
  }
  // Always locked in the same order, so two returns cannot wait on each other.
  const needs = [...wanted].sort(([a], [z]) => a.localeCompare(z));
  const levels = await stockLevels(tx, { kind: "product", itemIds: needs.map(([id]) => id) });
  const note = `Returned, ${returnNo}`;
  for (const [itemId, qty] of needs) {
    const item = { kind: "product" as const, itemId };
    const ref = { type: "order" as const, id: order.id, label: order.orderNo };
    const restored = await putBackSome(tx, ref, item, qty, byName, note);
    // Sold before stock was kept: it still comes onto the shelf, at what such stock costs now. Where the sale did take
    // stock, no more goes back than it took, whatever the catalogue says about weights today.
    if (!order.stockOutAt && restored < qty) await receiveStock(tx, { ...item, qty: qty - restored, costPaise: Math.round((qty - restored) * levelOf(levels, item).unitCost), reason: "returned", ref, byName, note });
  }
}

export async function createSalesReturn(orderId: string, input: z.output<typeof salesReturnSchema>, user: AuthUser): Promise<SalesReturn> {
  const note = await db().transaction(async (tx) => {
    // Locked, so two returns (or two clicks) cannot give the same box back twice.
    const order = await orderRow(tx, orderId, true);
    const state = await salesState(tx, order);
    if (state.blocked || !state.invoice || !state.snapshot) throw conflict(state.blocked);
    // Counted from the first invoice, as cancelling a bill is: making it again does not make the sale new.
    const [first] = await tx.select({ at: invoices.createdAt }).from(invoices).where(eq(invoices.orderId, orderId)).orderBy(asc(invoices.createdAt)).limit(1);
    mayReturn(user, order, first?.at ?? state.invoice.createdAt);
    const interState = state.snapshot.buyer.stateCode !== state.snapshot.seller.stateCode;

    const lines: ReturnLine[] = input.lines.map((asked) => {
      const line = state.lines.find((l) => l.lineId === asked.lineId);
      if (!line) throw conflict("This order has changed. Close this and start again.");
      if (line.returnedQty !== asked.before) throw conflict(`${line.name} was returned a moment ago. Check what is left and try again.`);
      const left = line.qty - line.returnedQty;
      if (asked.qty > left) throw invalid(`Only ${left} of ${line.name} can come back`, { lines: "More than was sold" });
      const amountPaise = returnShare(line.valuePaise, line.qty, line.returnedQty, asked.qty);
      const tax = billTax(amountPaise, line.gstRate, interState);
      return {
        lineId: line.lineId,
        name: line.name,
        detail: line.detail,
        qty: asked.qty,
        ratePaise: Math.round(line.valuePaise / line.qty),
        amountPaise,
        taxPaise: tax.cgstPaise + tax.sgstPaise + tax.igstPaise,
        gstRate: line.gstRate,
        hsn: line.hsn,
      };
    });

    // When asked for, the delivery charge goes back in the same proportion as the goods, taxed as the invoice taxed it.
    const fee = input.returnDelivery ? state.delivery : null;
    const feeBack = fee ? deliveryReturned(fee.totalPaise, state.lines, new Map(input.lines.map((l) => [l.lineId, l.qty]))) : 0;
    if (fee && feeBack) {
      const tax = billTax(feeBack, fee.gstRate, interState);
      lines.push({ lineId: DELIVERY_LINE, name: fee.title, detail: "", qty: 1, ratePaise: feeBack, amountPaise: feeBack, taxPaise: tax.cgstPaise + tax.sgstPaise + tax.igstPaise, gstRate: fee.gstRate, hsn: fee.hsn });
    }

    const totalPaise = sum(lines, (l) => l.amountPaise);
    // It comes off what is still owed first; only what has been paid beyond that is handed back.
    const refundPaise = Math.max(0, totalPaise - Math.max(0, order.totalPaise - order.paidPaise));
    // A platform was the one that took the customer's money, so it is the one that gives it back: never the till.
    const platform = order.extras?.platform?.platform;
    const method = refundPaise ? (platform ?? input.refundMethod) : null;
    if (refundPaise && !method) throw invalid(`${formatMoney(refundPaise)} has been paid for these: choose how it is given back`, { refundMethod: "Choose how the money is given back" });
    const today = todayIso();
    const returnNo = `CN/${today.slice(0, 4)}/${String(await nextNumber(tx, "credit_note", 1)).padStart(5, "0")}`;
    const [row] = await tx
      .insert(salesReturns)
      .values({
        returnNo,
        date: today,
        orderId,
        invoiceNo: state.invoice.invoiceNo,
        lines,
        totalPaise,
        taxPaise: sum(lines, (l) => l.taxPaise),
        reason: input.reason,
        restocked: input.restock,
        refundMethod: method,
        refundPaise,
        createdBy: user.name,
      })
      .returning();

    const entry = { orderId, reference: returnNo, receivedBy: user.name, channel: "store" as const, collectedBy: user.name, collectedByUserId: user.id };
    // The order's total stands as billed: the note counts towards what is paid, so reports take it off once only.
    if (totalPaise) await tx.insert(payments).values({ ...entry, method: CREDIT_NOTE, amountPaise: totalPaise });
    // Money going back: a negative payment, so the day's money comes out right.
    if (method) await tx.insert(payments).values({ ...entry, method, amountPaise: -refundPaise });
    const paidPaise = order.paidPaise + totalPaise - refundPaise;
    await tx.update(orders).set({ paidPaise, updatedAt: new Date() }).where(eq(orders.id, orderId));
    if (paidPaise >= order.totalPaise) await cancelPromises(tx, orderId, user.name, "goods were returned");
    if (input.restock) await restock(tx, order, lines, new Map(state.lines.map((l) => [l.lineId, l.returnedQty])), returnNo, user.name);

    const items = lines.filter((l) => l.lineId !== DELIVERY_LINE).map((l) => `${l.qty} × ${l.name}`).join(", ");
    const given = method ? `${formatMoney(refundPaise)} ${platform ? "to be taken back by" : "given back by"} ${PAYMENT_METHOD_LABELS[method]}` : "";
    const text = [`Goods returned, credit note ${returnNo}: ${items}`, `${formatMoney(totalPaise)} off the bill${fee && feeBack ? `, ${formatMoney(feeBack)} of it ${fee.title.toLowerCase()}` : ""}`, given, input.restock ? "back in stock" : "", `Reason: ${input.reason}`];
    await tx.insert(orderEvents).values({ orderId, type: "return", text: text.filter(Boolean).join(" · "), userName: user.name });
    if (order.channel === "pos") {
      await audit(tx, user, {
        module: "bill",
        recordId: orderId,
        label: order.orderNo,
        action: `Goods returned (${returnNo})`,
        changes: [
          { field: "Items", from: "", to: items },
          { field: "Value", from: "", to: formatMoney(totalPaise) },
          { field: "Money returned", from: "", to: given },
          { field: "Reason", from: "", to: input.reason },
        ],
      });
    }
    return toSalesReturn(row!, order);
  });
  changed("orders");
  if (input.restock) stockChanged();
  return note;
}

/* ---------------------------------------------------------------- purchase returns: reading */

function toPurchaseReturn(r: typeof purchaseReturns.$inferSelect, p: PurchaseRecord, names: ReadonlyMap<string, string>): PurchaseReturn {
  return {
    id: r.id,
    returnNo: r.returnNo,
    date: r.date,
    purchaseRef: encryptId(p.id),
    purchaseNo: p.purchaseNo,
    billNo: p.billNo,
    billDate: p.billDate,
    supplierRef: p.supplierId ? encryptId(p.supplierId) : null,
    supplierName: p.supplierId ? (names.get(p.supplierId) ?? "") : "",
    lines: r.lines,
    totalPaise: r.totalPaise,
    taxPaise: r.taxPaise,
    reason: r.reason,
    by: r.createdBy,
    at: r.createdAt.toISOString(),
  };
}

async function purchaseRow(executor: Executor, id: string, lock = false): Promise<PurchaseRecord> {
  const query = executor.select().from(purchases).where(eq(purchases.id, id));
  const [found] = lock ? await query.for("update") : await query;
  if (!found) throw notFound("That purchase");
  return found;
}

async function purchaseState(executor: Executor, row: PurchaseRecord) {
  const notes = await executor.select().from(purchaseReturns).where(eq(purchaseReturns.purchaseId, row.id)).orderBy(desc(purchaseReturns.createdAt));
  const back = new Map<string, number>();
  for (const line of notes.flatMap((r) => r.lines)) back.set(line.lineId, (back.get(line.lineId) ?? 0) + line.qty);
  const received = row.lines.filter((l) => l.receivedQty > 0);
  const levels = await stockLevels(executor, { itemIds: received.map((l) => l.itemId) });
  const lines = received.map((l) => ({
    lineId: l.id,
    name: l.name,
    unit: l.unit,
    receivedQty: l.receivedQty,
    returnedQty: back.get(l.id) ?? 0,
    onHandQty: Math.max(0, levelOf(levels, l).qty),
    ratePaise: l.ratePaise,
    gstRate: l.gstRate,
  }));
  const blocked =
    row.status === "cancelled"
      ? "This purchase was cancelled"
      : !lines.length
        ? "Nothing has been received on this purchase yet"
        : lines.every((l) => l.returnedQty >= l.receivedQty)
          ? "Everything received has been sent back"
          : "";
  return { lines, notes, blocked };
}

export async function purchaseReturnable(purchaseId: string): Promise<PurchaseReturnable> {
  const row = await purchaseRow(db(), purchaseId);
  const [state, names] = await Promise.all([purchaseState(db(), row), supplierNames()]);
  return { blocked: state.blocked, lines: state.lines, notes: state.notes.map((r) => toPurchaseReturn(r, row, names)) };
}

const purchaseRows = () => db().select({ note: purchaseReturns, purchase: purchases }).from(purchaseReturns).innerJoin(purchases, eq(purchases.id, purchaseReturns.purchaseId));

/** Debit notes, newest first. */
export async function listPurchaseReturns(from?: string, to?: string): Promise<PurchaseReturn[]> {
  const [rows, names] = await Promise.all([purchaseRows().where(between(purchaseReturns.date, from, to)).orderBy(desc(purchaseReturns.date), desc(purchaseReturns.createdAt)), supplierNames()]);
  return rows.map((r) => toPurchaseReturn(r.note, r.purchase, names));
}

export async function purchaseReturnDoc(id: string): Promise<PurchaseReturnDoc> {
  const [row] = await purchaseRows().where(eq(purchaseReturns.id, id));
  if (!row) throw notFound("That debit note");
  const settings = await getSettings();
  const [firm] = row.purchase.supplierId ? await db().select().from(suppliers).where(eq(suppliers.id, row.purchase.supplierId)) : [];
  const stateCode = firm?.stateCode ?? "";
  return {
    ...toPurchaseReturn(row.note, row.purchase, new Map(firm ? [[firm.id, firm.name]] : [])),
    shop: { name: settings.businessName, address: settings.address, phone: settings.phone, gstin: settings.gstin, stateCode: settings.stateCode },
    supplier: { name: firm?.name ?? "", address: firm?.address ?? "", phone: firm?.phone ?? "", gstin: firm?.gstin ?? "", stateCode },
    interState: Boolean(stateCode) && stateCode !== settings.stateCode,
  };
}

/* ---------------------------------------------------------------- purchase returns: writing */

/** Out of the batches this purchase brought in, oldest first; what is no longer there comes out of the oldest others. */
async function sendBack(tx: Tx, row: PurchaseRecord, line: PurchaseRecord["lines"][number], qty: number, note: string, byName: string): Promise<void> {
  const issue = { kind: line.kind, itemId: line.itemId, reason: "sent_back" as const, ref: { type: "purchase" as const, id: row.id, label: row.purchaseNo }, byName, note };
  const own = await tx
    .select({ id: stockLots.id, qtyLeft: stockLots.qtyLeft })
    .from(stockLots)
    .where(and(eq(stockLots.refType, "purchase"), eq(stockLots.refId, row.id), eq(stockLots.kind, line.kind), eq(stockLots.itemId, line.itemId), eq(stockLots.open, true)))
    .orderBy(asc(stockLots.receivedAt));
  let left = qty;
  for (const lot of own) {
    const part = Math.min(left, lot.qtyLeft);
    if (part <= 0) continue;
    await takeFromLot(tx, lot.id, { ...issue, qty: part });
    left -= part;
  }
  if (left > 0) await takeStock(tx, { ...issue, qty: left });
}

/** By `keyOf`: the HSN code printed for each thing that is bought. */
async function hsnCodes(tx: Tx): Promise<Map<string, string>> {
  const mats = await tx.select({ id: materials.id, hsn: materials.hsn }).from(materials);
  const sweets = await tx.select({ id: products.id, hsn: products.hsn }).from(products);
  const { defaultHsn } = await getSettings(tx);
  return new Map([...mats.map((m) => [`material:${m.id}`, m.hsn] as const), ...sweets.map((p) => [`product:${p.id}`, p.hsn || defaultHsn] as const)]);
}

export async function createPurchaseReturn(purchaseId: string, input: z.output<typeof purchaseReturnSchema>, user: AuthUser): Promise<PurchaseReturn> {
  const note = await db().transaction(async (tx) => {
    const row = await purchaseRow(tx, purchaseId, true);
    const asked = input.lines.map((a) => {
      const line = row.lines.find((l) => l.id === a.lineId);
      if (!line) throw conflict("This purchase has changed. Close this and start again.");
      return { ...a, line };
    });
    // Stock is locked, in the one order, before it is counted.
    asked.sort((a, z) => keyOf(a.line).localeCompare(keyOf(z.line)));
    for (const { line } of asked) await lockItem(tx, line);
    const state = await purchaseState(tx, row);
    if (state.blocked) throw conflict(state.blocked);

    const hsn = await hsnCodes(tx);
    const taking = new Map<string, number>();
    const lines: ReturnLine[] = asked.map(({ line, qty, before }) => {
      const now = state.lines.find((l) => l.lineId === line.id);
      if (!now) throw conflict(`Nothing of ${line.name} has been received`);
      if (now.returnedQty !== before) throw conflict(`${line.name} was sent back a moment ago. Check what is left and try again.`);
      const left = now.receivedQty - now.returnedQty;
      if (qty > left) throw invalid(`Only ${formatQty(left, line.unit)} of ${line.name} came on this purchase`, { lines: "More than was received" });
      const out = (taking.get(keyOf(line)) ?? 0) + qty;
      taking.set(keyOf(line), out);
      if (out > now.onHandQty) throw invalid(`Only ${formatQty(now.onHandQty, line.unit)} of ${line.name} is in stock: the rest has been used or sold`, { lines: "More than is in stock" });
      return { lineId: line.id, name: line.name, unit: line.unit, qty, ratePaise: line.ratePaise, gstRate: line.gstRate, hsn: hsn.get(keyOf(line)) ?? "", ...purchaseReturnValue(line, before, qty) };
    });

    const totalPaise = sum(lines, (l) => l.amountPaise);
    const returnNo = `DN-${String(await nextNumber(tx, "debit_note", 1)).padStart(4, "0")}`;
    for (const { line, qty } of asked) await sendBack(tx, row, line, qty, `${returnNo}: ${input.reason}`, user.name);

    const today = todayIso();
    const [saved] = await tx
      .insert(purchaseReturns)
      .values({ returnNo, date: today, purchaseId, lines, totalPaise, taxPaise: sum(lines, (l) => l.taxPaise), reason: input.reason, createdBy: user.name })
      .returning();
    if (totalPaise) {
      await tx.insert(supplierPayments).values({ purchaseId, method: DEBIT_NOTE, amountPaise: totalPaise, reference: returnNo, paidOn: today, createdBy: user.name });
      await tx
        .update(purchases)
        .set({ paidPaise: row.paidPaise + totalPaise, updatedAt: new Date() })
        .where(eq(purchases.id, purchaseId));
    }
    await audit(tx, user, {
      module: "purchase",
      recordId: purchaseId,
      label: row.purchaseNo,
      action: `Goods sent back (${returnNo})`,
      changes: [
        { field: "Items", from: "", to: lines.map((l) => `${l.name} ${formatQty(l.qty, l.unit ?? "count")}`).join(", ") },
        { field: "Value", from: "", to: formatMoney(totalPaise) },
        { field: "Reason", from: "", to: input.reason },
      ],
    });
    return toPurchaseReturn(saved!, row, await supplierNames(tx));
  });
  purchasesChanged(true);
  return note;
}
