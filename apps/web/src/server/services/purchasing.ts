/**
 * Purchases: draft → ordered → part received → received, or cancelled. Receiving puts batches into stock at what was
 * paid, so production and sales use the oldest cost first. Lines, rates and amounts are encrypted: sums are made here.
 *
 * Every change locks the purchase's row first, so two people (or two clicks) cannot receive or pay the same thing twice.
 */
import {
  DEBIT_NOTE,
  perUnit,
  PURCHASE_STATUS_LABELS,
  SUPPLIER_PAYMENT_METHOD_LABELS,
  amountFor,
  formatDay,
  formatMoney,
  formatQty,
  gstinState,
  payableUpTo,
  purchaseTax,
  purchaseTotals,
  receivedValue,
  splitTax,
  stockUnit,
  todayIso,
  type ItemKey,
  type PurchaseDetail,
  type PurchaseItem,
  type PurchaseLine,
  type PurchaseList,
  type PurchaseOptions,
  type PurchaseRow,
  type PurchaseStatus,
  type SupplierPaymentInput,
  type SupplierPaymentMethod,
  type SupplierPaymentRow,
  type UnitKind,
  type purchaseActionSchema,
  type purchaseSchema,
} from "@hetal/core";
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { materials, products, purchaseReturns, purchases, stockLots, stockMoves, supplierPayments, suppliers } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, diff, historyOf, showMoney, type By, type FieldSpec } from "./audit";
import { returnedByPurchase } from "./returnTotals";
import { getSettings } from "./settings";
import { keyOf, lockItem, receiveStock, stockItems, untouched, withdrawLot } from "./stock";
import { stockChanged } from "./stockAlerts";
import { nextNumber } from "./util";

export type PurchaseRecord = typeof purchases.$inferSelect;
type Input = z.output<typeof purchaseSchema>;
type Action = z.output<typeof purchaseActionSchema>;
type Payment = Required<SupplierPaymentInput>;

/* ---------------------------------------------------------------- what a purchase is worth */

/** Under a rupee is rounding, not money: that much short is settled (rounded off), and that much over is not credit. */
const overARupee = (paise: number): number => (paise >= 100 ? paise : 0);

/** For goods received and not yet paid for, before any credit. */
const dueOf =(r: PurchaseRecord): number => (r.status === "draft" || r.status === "cancelled" ? 0 : overARupee(receivedValue(r.lines) - r.paidPaise));

/** Paid beyond the goods, on a purchase nothing more is coming on (closed short, say): the supplier holds it for the shop. */
export const creditOf = (r: PurchaseRecord): number => (r.status === "received" ? overARupee(r.paidPaise - receivedValue(r.lines)) : 0);

export interface Settled {
  /** By purchase id: what is still to pay. */
  due: Map<string, number>;
  /** By purchase id: how much of what it was short the supplier's credit covers. */
  setOff: Map<string, number>;
  /** By supplier id: the credit they hold, and what is left of it after that. */
  credit: Map<string, { paise: number; leftPaise: number }>;
}

/**
 * What is owed once each supplier's credit is set off, against their oldest dues first. Worked out, never stored: remove
 * the payment that made the credit and the dues come back. Pass every purchase of the suppliers asked about.
 */
export function settle(records: readonly PurchaseRecord[]): Settled {
  const out: Settled = { due: new Map(), setOff: new Map(), credit: new Map() };
  for (const r of records) {
    const paise = creditOf(r);
    if (!paise || !r.supplierId) continue;
    const held = (out.credit.get(r.supplierId)?.paise ?? 0) + paise;
    out.credit.set(r.supplierId, { paise: held, leftPaise: held });
  }
  const oldest = [...records].sort((a, z) => a.orderDate.localeCompare(z.orderDate) || a.createdAt.getTime() - z.createdAt.getTime() || a.id.localeCompare(z.id));
  for (const r of oldest) {
    const short = dueOf(r);
    if (!short) continue;
    const credit = r.supplierId ? out.credit.get(r.supplierId) : undefined;
    const off = Math.min(short, credit?.leftPaise ?? 0);
    if (credit) credit.leftPaise -= off;
    if (off) out.setOff.set(r.id, off);
    const due = overARupee(short - off);
    if (due) out.due.set(r.id, due);
  }
  return out;
}

/** Ordered and still to arrive, less whatever was paid in advance. */
export const onOrderOf = (r: PurchaseRecord): number =>
  r.status === "ordered" || r.status === "part_received" ? Math.max(0, r.totalPaise - Math.max(r.paidPaise, receivedValue(r.lines))) : 0;

const isOpen = (status: PurchaseStatus) => status === "draft" || status === "ordered" || status === "part_received";

/** `settled` comes from `settle` over at least this supplier's purchases, so that their credit is taken off. */
export function toPurchaseRow(r: PurchaseRecord, supplierNames: ReadonlyMap<string, string>, settled: Settled = settle([r]), returned: ReadonlyMap<string, number> = new Map()): PurchaseRow {
  const back = returned.get(r.id) ?? 0;
  const shown = r.lines.slice(0, 2).map((l) => `${l.name} ${formatQty(l.qty, l.unit)}`);
  return {
    id: r.id,
    ref: encryptId(r.id),
    purchaseNo: r.purchaseNo,
    status: r.status,
    supplierId: r.supplierId,
    supplierRef: r.supplierId ? encryptId(r.supplierId) : null,
    supplierName: r.supplierId ? (supplierNames.get(r.supplierId) ?? "") : "",
    orderDate: r.orderDate,
    expectedDate: r.expectedDate,
    billNo: r.billNo,
    billDate: r.billDate,
    summary: shown.join(", ") + (r.lines.length > 2 ? ` +${r.lines.length - 2} more` : ""),
    itemNames: r.lines.map((l) => l.name).join(", "),
    amountPaise: r.amountPaise,
    taxPaise: r.taxPaise,
    totalPaise: r.totalPaise,
    // Money only: what was sent back counts towards what is paid, but no money moved.
    paidPaise: r.paidPaise - back,
    returnedPaise: back,
    duePaise: settled.due.get(r.id) ?? 0,
    createdBy: r.createdBy,
  };
}

export async function supplierNames(executor: Executor = db()): Promise<Map<string, string>> {
  const rows = await executor.select({ id: suppliers.id, name: suppliers.name }).from(suppliers);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Newest first. */
export const allPurchases = (executor: Executor = db()): Promise<PurchaseRecord[]> =>
  executor.select().from(purchases).orderBy(desc(purchases.orderDate), desc(purchases.createdAt));

export const toPaymentRow = (p: typeof supplierPayments.$inferSelect, purchaseNo: string): SupplierPaymentRow => ({
  id: p.id,
  purchaseRef: encryptId(p.purchaseId),
  purchaseNo,
  method: p.method as SupplierPaymentMethod,
  amountPaise: p.amountPaise,
  reference: p.reference,
  paidOn: p.paidOn,
  by: p.createdBy,
});

/* ---------------------------------------------------------------- reading */

export async function listPurchases(filter: { view?: string; from?: string; to?: string }): Promise<PurchaseList> {
  const [records, names] = await Promise.all([allPurchases(), supplierNames()]);
  const settled = settle(records);
  const returned = await returnedByPurchase();
  const rows = records.map((r) => toPurchaseRow(r, names, settled, returned));
  const open = rows.filter((r) => isOpen(r.status));
  const due = rows.filter((r) => r.duePaise > 0);
  // What is still open or unpaid is wanted however old it is.
  const shown =
    filter.view === "open" ? open : filter.view === "due" ? due : rows.filter((r) => (!filter.from || r.orderDate >= filter.from) && (!filter.to || r.orderDate <= filter.to));
  return {
    rows: shown,
    owedPaise: due.reduce((sum, r) => sum + r.duePaise, 0),
    onOrderPaise: records.reduce((sum, r) => sum + onOrderOf(r), 0),
    openCount: open.length,
    dueCount: due.length,
  };
}

/** The batches the latest delivery put into stock. One taken back has nothing to count (`qtyIn` 0) and is passed over. */
async function lastDelivery(executor: Executor, purchaseId: string): Promise<(typeof stockLots.$inferSelect)[]> {
  // Everything received in one go carries the same time.
  const rows = await executor
    .select({ lot: stockLots, at: stockMoves.at })
    .from(stockMoves)
    .innerJoin(stockLots, eq(stockLots.id, stockMoves.lotId))
    .where(and(eq(stockMoves.refType, "purchase"), eq(stockMoves.refId, purchaseId), eq(stockMoves.reason, "purchase")));
  const counted = rows.filter((r) => r.lot.qtyIn > 0);
  const latest = Math.max(...counted.map((r) => r.at.getTime()));
  return counted.filter((r) => r.at.getTime() === latest).map((r) => r.lot);
}

export async function getPurchase(id: string): Promise<PurchaseDetail> {
  const [row] = await db().select().from(purchases).where(eq(purchases.id, id));
  if (!row) throw notFound("That purchase");
  const [supplier, lots, paid, settings, history] = await Promise.all([
    row.supplierId ? db().select().from(suppliers).where(eq(suppliers.id, row.supplierId)) : Promise.resolve([]),
    db()
      .select()
      .from(stockLots)
      .where(and(eq(stockLots.refType, "purchase"), eq(stockLots.refId, id)))
      .orderBy(asc(stockLots.receivedAt)),
    db().select().from(supplierPayments).where(eq(supplierPayments.purchaseId, id)).orderBy(asc(supplierPayments.paidOn), asc(supplierPayments.createdAt)),
    getSettings(),
    historyOf("purchase", id),
  ]);
  const from = supplier[0];
  const state = from ? gstinState(from.gstin) || from.stateCode : "";
  const interState = Boolean(state) && state !== settings.stateCode;
  const names = new Map(from ? [[from.id, from.name]] : []);
  const settled = settle(row.supplierId ? await db().select().from(purchases).where(eq(purchases.supplierId, row.supplierId)) : [row]);
  const last = await lastDelivery(db(), id);
  return {
    ...toPurchaseRow(row, names, settled, new Map([[row.id, paid.reduce((sum, p) => sum + (p.method === DEBIT_NOTE ? p.amountPaise : 0), 0)]])),
    creditPaise: creditOf(row),
    setOffPaise: settled.setOff.get(row.id) ?? 0,
    supplierCreditPaise: row.supplierId ? (settled.credit.get(row.supplierId)?.leftPaise ?? 0) : 0,
    lastReceipt: last.length
      ? {
          items: last
            .map((lot) => {
              const line = row.lines.find((l) => keyOf(l) === keyOf(lot));
              return `${line?.name ?? "Removed item"} ${formatQty(lot.qtyIn, line?.unit ?? "count")}`;
            })
            .join(", "),
          untouched: last.every(untouched),
        }
      : null,
    lines: row.lines,
    notes: row.notes,
    interState,
    ...splitTax(row.taxPaise, interState),
    supplier: from ? { gstin: from.gstin, phone: from.phone, stateCode: state } : null,
    receipts: lots
      .filter((lot) => lot.qtyIn > 0)
      .map((lot) => {
        const line = row.lines.find((l) => l.kind === lot.kind && l.itemId === lot.itemId);
        return {
          id: lot.id,
          kind: lot.kind,
          itemId: lot.itemId,
          name: line?.name ?? "",
          unit: line?.unit ?? "count",
          qty: lot.qtyIn,
          leftQty: Math.max(0, lot.qtyLeft),
          costPaise: lot.costPaise,
          receivedAt: lot.receivedAt.toISOString(),
          expiresOn: lot.expiresOn,
        };
      }),
    // A debit note is not a payment: it is shown with the debit notes.
    payments: paid.filter((p) => p.method !== DEBIT_NOTE).map((p) => toPaymentRow(p, row.purchaseNo)),
    history,
  };
}

/** What the purchase form and the list of things to buy are filled from. */
export async function purchaseOptions(): Promise<PurchaseOptions> {
  const [items, mats, sweets, records, sups, settings] = await Promise.all([
    stockItems(),
    db().select().from(materials),
    db().select({ id: products.id, gstRate: products.gstRate }).from(products),
    allPurchases(),
    db().select().from(suppliers),
    getSettings(),
  ]);
  const material = new Map(mats.map((m) => [m.id, m]));
  const sweet = new Map(sweets.map((p) => [p.id, p]));

  const last = new Map<string, { ratePaise: number; supplierId: string | null }>();
  const onOrder = new Map<string, number>();
  for (const r of records) {
    if (r.status === "draft" || r.status === "cancelled") continue;
    for (const line of r.lines) {
      // Newest first, so the first seen is the last rate paid.
      if (!last.has(keyOf(line))) last.set(keyOf(line), { ratePaise: line.ratePaise, supplierId: r.supplierId });
      const toCome = line.qty - line.receivedQty;
      if ((r.status === "ordered" || r.status === "part_received") && toCome > 0) onOrder.set(keyOf(line), (onOrder.get(keyOf(line)) ?? 0) + toCome);
    }
  }

  return {
    items: items.map((i): PurchaseItem => {
      const m = i.kind === "material" ? material.get(i.itemId) : undefined;
      const paid = last.get(keyOf(i));
      return {
        kind: i.kind,
        itemId: i.itemId,
        code: i.code,
        name: i.name,
        unit: i.unit,
        group: i.group,
        isActive: i.isActive,
        onHandQty: i.onHandQty,
        minQty: i.minQty,
        reorderQty: m?.reorderQty || null,
        onOrderQty: onOrder.get(keyOf(i)) ?? 0,
        gstRate: m ? m.gstRate : (sweet.get(i.itemId)?.gstRate ?? settings.gstRatePercent),
        ratePaise: paid?.ratePaise ?? i.ratePaise,
        supplierId: m?.supplierId ?? paid?.supplierId ?? null,
      };
    }),
    suppliers: sups
      .map((s) => ({ id: s.id, name: s.name, gstin: s.gstin, stateCode: gstinState(s.gstin) || s.stateCode, isActive: s.isActive }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    stateCode: settings.stateCode,
  };
}

/* ---------------------------------------------------------------- history */

const day = (value: unknown) => (typeof value === "string" && value ? formatDay(value) : "");

const FIELDS: Record<string, FieldSpec> = {
  supplier: { label: "Supplier" },
  status: { label: "Status", show: (value) => (value ? PURCHASE_STATUS_LABELS[value as PurchaseStatus] : "") },
  orderDate: { label: "Date", show: day },
  expectedDate: { label: "Expected", show: day },
  items: { label: "Items" },
  totalPaise: { label: "Total", show: showMoney },
  billNo: { label: "Supplier's bill" },
  billDate: { label: "Bill date", show: day },
  notes: { label: "Notes" },
};

/** The purchase as its history describes it: names and amounts, not ids and paise. */
const inWords = (r: PurchaseRecord, supplier: string) => ({
  supplier,
  status: r.status,
  orderDate: r.orderDate,
  expectedDate: r.expectedDate,
  items: r.lines.map((l) => `${l.name} ${formatQty(l.qty, l.unit)} at ${formatMoney(l.ratePaise)}/${perUnit(l.unit)}`).join(", "),
  totalPaise: r.totalPaise,
  billNo: r.billNo,
  billDate: r.billDate,
  notes: r.notes,
});

const record = (tx: Tx, by: By, r: PurchaseRecord, action: string, changes: { field: string; from: string; to: string }[]) =>
  audit(tx, by, { module: "purchase", recordId: r.id, label: r.purchaseNo, action, changes });

/* ---------------------------------------------------------------- checking what was typed */

async function supplierFor(tx: Tx, id: string | null, current: string | null) {
  if (!id) return null;
  const [found] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
  if (!found) throw invalid("That supplier no longer exists", { supplierId: "Choose the supplier" });
  if (!found.isActive && id !== current) throw invalid(`${found.name} is switched off`, { supplierId: "This supplier is switched off" });
  return found;
}

/** What each item is called and how it is measured. */
async function itemsFor(tx: Tx, keys: ItemKey[]): Promise<Map<string, { name: string; unit: UnitKind; isActive: boolean }>> {
  const ids = (kind: ItemKey["kind"]) => [...new Set(keys.filter((k) => k.kind === kind).map((k) => k.itemId))];
  const found = new Map<string, { name: string; unit: UnitKind; isActive: boolean }>();
  const mats = ids("material");
  if (mats.length) {
    for (const m of await tx.select().from(materials).where(inArray(materials.id, mats))) found.set(`material:${m.id}`, { name: m.name, unit: m.unit, isActive: m.isActive });
  }
  const sweets = ids("product");
  if (sweets.length) {
    for (const p of await tx.select().from(products).where(inArray(products.id, sweets))) found.set(`product:${p.id}`, { name: p.name, unit: stockUnit(p), isActive: p.isActive });
  }
  return found;
}

async function linesFor(tx: Tx, input: Input["lines"], current: PurchaseRecord | null): Promise<PurchaseLine[]> {
  const items = await itemsFor(tx, input);
  const had = new Set((current?.lines ?? []).map(keyOf));
  const used = new Set<string>();
  return input.map((l, i) => {
    const item = items.get(keyOf(l));
    if (!item) throw invalid("One of the items no longer exists", { [`lines.${i}.itemId`]: "Choose the item" });
    if (!item.isActive && !had.has(keyOf(l))) throw invalid(`${item.name} is switched off`, { [`lines.${i}.itemId`]: "Switched off" });
    const id = l.id && !used.has(l.id) ? l.id : crypto.randomUUID();
    used.add(id);
    return { id, kind: l.kind, itemId: l.itemId, name: item.name, unit: item.unit, qty: l.qty, ratePaise: l.ratePaise, gstRate: l.gstRate, amountPaise: amountFor(l.qty, l.ratePaise, item.unit), receivedQty: 0 };
  });
}

function notAhead(date: string, field: string): void {
  if (date > todayIso()) throw invalid("That day has not come yet", { [field]: "This date is in the future" });
}

/* ---------------------------------------------------------------- steps, on a locked row */

async function locked(tx: Tx, id: string): Promise<PurchaseRecord> {
  const [row] = await tx.select().from(purchases).where(eq(purchases.id, id)).for("update");
  if (!row) throw notFound("That purchase");
  return row;
}

async function update(tx: Tx, id: string, values: Partial<typeof purchases.$inferInsert>): Promise<PurchaseRecord> {
  const [row] = await tx
    .update(purchases)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(purchases.id, id))
    .returning();
  return row!;
}

interface Arrival {
  id: string;
  qty: number;
  /** Received already, as whoever is receiving saw it. */
  before: number;
  ratePaise?: number;
  expiresOn: string | null;
}

/** Puts what has arrived into stock, one batch per line, and moves the purchase on. */
async function receive(tx: Tx, row: PurchaseRecord, arrivals: Arrival[], on: { receivedOn: string; billNo: string; billDate: string | null }, by: By): Promise<PurchaseRecord> {
  notAhead(on.receivedOn, "receivedOn");
  if (on.billDate) notAhead(on.billDate, "billDate");
  const { stockCostIncludesTax } = await getSettings(tx);
  const lines = row.lines.map((l) => ({ ...l }));
  const seen = new Set<string>();
  const batches: { line: PurchaseLine; qty: number; costPaise: number; expiresOn: string | null; was: { qty: number; ratePaise: number } }[] = [];
  const changes: { field: string; from: string; to: string }[] = [];

  for (const arrival of arrivals) {
    const line = lines.find((l) => l.id === arrival.id);
    if (!line || seen.has(arrival.id)) throw conflict("This purchase has changed. Check what is still to come and try again.");
    seen.add(arrival.id);
    if (line.receivedQty !== arrival.before) throw conflict(`${line.name} was received a moment ago. Check what is still to come and try again.`);
    const was = { qty: line.qty, ratePaise: line.ratePaise };
    if (arrival.ratePaise !== undefined && arrival.ratePaise !== line.ratePaise && !line.receivedQty) {
      changes.push({ field: `${line.name} rate`, from: formatMoney(line.ratePaise), to: formatMoney(arrival.ratePaise) });
      line.ratePaise = arrival.ratePaise;
    }
    const before = line.receivedQty;
    line.receivedQty += arrival.qty;
    // More came than was ordered: the order grows to what has to be paid for.
    line.qty = Math.max(line.qty, line.receivedQty);
    line.amountPaise = amountFor(line.qty, line.ratePaise, line.unit);
    // Worked out as running totals, so several part deliveries add up to the line exactly.
    const worth = (qty: number) => amountFor(qty, line.ratePaise, line.unit);
    const amount = worth(line.receivedQty) - worth(before);
    const tax = purchaseTax(worth(line.receivedQty), line.gstRate) - purchaseTax(worth(before), line.gstRate);
    batches.push({ line, qty: arrival.qty, costPaise: stockCostIncludesTax ? amount + tax : amount, expiresOn: arrival.expiresOn, was });
    changes.push({ field: line.name, from: `${formatQty(before, line.unit)} received`, to: `${formatQty(line.receivedQty, line.unit)} received${arrival.expiresOn ? `, expires ${formatDay(arrival.expiresOn)}` : ""}` });
  }

  // A back-dated receipt is older stock, and is used first. Noon, so the day is right in any time zone.
  const receivedAt = on.receivedOn < todayIso() ? new Date(`${on.receivedOn}T12:00:00+05:30`) : undefined;
  const billNo = on.billNo || row.billNo;
  // The same order everywhere, so two receipts never wait on each other's items.
  for (const b of batches.sort((a, z) => keyOf(a.line).localeCompare(keyOf(z.line)))) {
    const lotId = await receiveStock(tx, {
      kind: b.line.kind,
      itemId: b.line.itemId,
      qty: b.qty,
      costPaise: b.costPaise,
      reason: "purchase",
      ref: { type: "purchase", id: row.id, label: row.purchaseNo },
      byName: by.name,
      expiresOn: b.expiresOn,
      receivedAt,
      note: billNo ? `Bill ${billNo}` : "",
    });
    if (lotId) b.line.before = { ...b.line.before, [lotId]: b.was };
  }

  const status: PurchaseStatus = lines.every((l) => l.receivedQty >= l.qty) ? "received" : "part_received";
  const totals = purchaseTotals(lines);
  const after = await update(tx, row.id, { lines, ...totals, status, billNo, billDate: on.billDate ?? row.billDate });
  if (totals.totalPaise !== row.totalPaise) changes.push({ field: "Total", from: formatMoney(row.totalPaise), to: formatMoney(totals.totalPaise) });
  await record(tx, by, after, status === "received" ? "Goods received" : "Goods part received", changes);
  return after;
}

/**
 * Takes the latest delivery back out: its batches leave stock and the lines, status and dues go back to what they were.
 * Only while nothing of it has been used or sold. A cash buy with no supplier goes back to a draft, its money with it.
 */
async function undoReceipt(tx: Tx, row: PurchaseRecord, reason: string, by: By): Promise<void> {
  // Locked in the one order stock is locked in, then read again: nothing can be sold from a batch being taken back.
  const [note] = await tx.select({ no: purchaseReturns.returnNo }).from(purchaseReturns).where(eq(purchaseReturns.purchaseId, row.id)).limit(1);
  if (note) throw conflict(`Goods have been sent back on this purchase (${note.no}), so a receipt cannot be undone. Correct the stock count instead.`);
  const found = await lastDelivery(tx, row.id);
  const items = new Map(found.map((lot) => [keyOf(lot), lot]));
  for (const key of [...items.keys()].sort((a, b) => a.localeCompare(b))) await lockItem(tx, items.get(key)!);
  const lots = await lastDelivery(tx, row.id);
  if (!lots.length) throw conflict("Nothing has been received on this purchase");
  const nameOf = (lot: ItemKey) => row.lines.find((l) => keyOf(l) === keyOf(lot))?.name ?? "an item";
  const touched = lots.filter((lot) => !untouched(lot));
  if (touched.length) throw conflict(`Some of the ${touched.map(nameOf).join(", ")} from that delivery has already been used or sold, so it cannot be undone. Correct the stock count instead.`);

  // Closing short is undone with it: what had been ordered is to come again.
  const lines: PurchaseLine[] = row.lines.map(({ orderedQty, ...l }) => ({ ...l, qty: orderedQty ?? l.qty, before: { ...l.before } }));
  const changes: { field: string; from: string; to: string }[] = [{ field: "Reason", from: "", to: reason }];
  for (const lot of lots) {
    const line = lines.find((l) => l.before?.[lot.id]) ?? lines.find((l) => keyOf(l) === keyOf(lot) && l.receivedQty >= lot.qtyIn);
    if (!line) throw conflict("This delivery no longer matches the purchase. Correct the stock count instead.");
    const was = line.before?.[lot.id];
    changes.push({ field: line.name, from: `${formatQty(line.receivedQty, line.unit)} received`, to: `${formatQty(line.receivedQty - lot.qtyIn, line.unit)} received` });
    line.receivedQty -= lot.qtyIn;
    if (was) {
      if (was.ratePaise !== line.ratePaise) changes.push({ field: `${line.name} rate`, from: formatMoney(line.ratePaise), to: formatMoney(was.ratePaise) });
      line.qty = was.qty;
      line.ratePaise = was.ratePaise;
      delete line.before![lot.id];
    }
    await withdrawLot(tx, lot, "purchase", by.name, "Receipt undone");
  }
  for (const line of lines) line.amountPaise = amountFor(line.qty, line.ratePaise, line.unit);

  const anything = lines.some((l) => l.receivedQty > 0);
  const status: PurchaseStatus = !anything ? (row.supplierId ? "ordered" : "draft") : lines.every((l) => l.receivedQty >= l.qty) ? "received" : "part_received";
  const totals = purchaseTotals(lines);
  // With no supplier there is nobody to hold money paid in advance: it is written out with the receipt it paid for.
  const unpay = status === "draft" && row.paidPaise > 0;
  if (unpay) {
    await tx.delete(supplierPayments).where(eq(supplierPayments.purchaseId, row.id));
    changes.push({ field: "Paid", from: formatMoney(row.paidPaise), to: formatMoney(0) });
  }
  const after = await update(tx, row.id, { lines, ...totals, status, ...(unpay ? { paidPaise: 0 } : {}) });
  if (status !== row.status) changes.push({ field: "Status", from: PURCHASE_STATUS_LABELS[row.status], to: PURCHASE_STATUS_LABELS[status] });
  if (totals.totalPaise !== row.totalPaise) changes.push({ field: "Total", from: formatMoney(row.totalPaise), to: formatMoney(totals.totalPaise) });
  await record(tx, by, after, "Receipt undone", changes);
}

/** Records one payment against a purchase. The caller has checked that this much may be paid. */
export async function recordPayment(tx: Tx, row: PurchaseRecord, payment: Payment, by: By): Promise<PurchaseRecord> {
  notAhead(payment.paidOn, "paidOn");
  await tx.insert(supplierPayments).values({ purchaseId: row.id, method: payment.method, amountPaise: payment.amountPaise, reference: payment.reference, paidOn: payment.paidOn, createdBy: by.name });
  const after = await update(tx, row.id, { paidPaise: row.paidPaise + payment.amountPaise });
  // The history shows money: what was sent back counts towards what is paid, but none moved for it.
  const back = (await returnedByPurchase(tx)).get(row.id) ?? 0;
  // Below nothing is money the supplier gave back.
  await record(tx, by, after, payment.amountPaise < 0 ? "Money received back" : "Payment made", [
    { field: "Paid", from: formatMoney(row.paidPaise - back), to: formatMoney(after.paidPaise - back) },
    { field: "How", from: "", to: [SUPPLIER_PAYMENT_METHOD_LABELS[payment.method], payment.reference, formatDay(payment.paidOn)].filter(Boolean).join(" · ") },
  ]);
  return after;
}

async function pay(tx: Tx, row: PurchaseRecord, payment: Payment, by: By): Promise<PurchaseRecord> {
  if (row.status === "draft") throw conflict("Place the order before paying for it");
  if (row.status === "cancelled") throw conflict("This purchase was cancelled");
  const left = payableUpTo(row.totalPaise) - row.paidPaise;
  if (payment.amountPaise > left) throw invalid(left > 0 ? `Only ${formatMoney(row.totalPaise - row.paidPaise)} is left to pay` : `${row.purchaseNo} is already paid`, { amountPaise: "More than is left to pay" });
  return recordPayment(tx, row, payment, by);
}

/** The goods of a cash buy are already here: receive all of it and take the money. */
async function receiveAndPay(tx: Tx, row: PurchaseRecord, input: Input, by: By): Promise<void> {
  const arrivals = row.lines.map((l, i) => ({ id: l.id, qty: l.qty, before: 0, expiresOn: input.lines[i]!.expiresOn }));
  let after = await receive(tx, row, arrivals, { receivedOn: input.orderDate, billNo: input.billNo, billDate: input.billDate }, by);
  // Something may have been paid in advance on an order.
  if (input.payment) after = await pay(tx, after, { ...input.payment, paidOn: input.orderDate }, by);
  // With no supplier there is nobody to owe: it has to be paid, give or take the round-off.
  if (!after.supplierId && overARupee(after.totalPaise - after.paidPaise)) {
    throw invalid("Without a supplier it has to be paid in full. Choose a supplier to pay later.", { supplierId: "Choose a supplier, or mark it paid" });
  }
}

function checkSave(input: Input): void {
  if (input.save === "ordered" && !input.supplierId) throw invalid("Choose the supplier you are ordering from", { supplierId: "Choose the supplier" });
  if (input.payment && input.save !== "received") throw invalid("A payment goes with goods that are received now", { payment: "Receive the goods to pay here" });
  if (input.save === "received") {
    notAhead(input.orderDate, "orderDate");
    if (input.billDate) notAhead(input.billDate, "billDate");
  }
}

const valuesOf = (input: Input, lines: PurchaseLine[]) => ({
  supplierId: input.supplierId,
  orderDate: input.orderDate,
  expectedDate: input.save === "ordered" ? input.expectedDate : null,
  lines,
  ...purchaseTotals(lines),
  billNo: input.billNo,
  billDate: input.billDate,
  notes: input.notes,
});

/* ---------------------------------------------------------------- writing */

/** Screens re-read; stock that moved is also checked for low levels. */
export function purchasesChanged(stockMoved = false): void {
  changed("purchases");
  if (stockMoved) stockChanged();
}

export async function createPurchase(input: Input, by: By): Promise<PurchaseDetail> {
  checkSave(input);
  const id = await db().transaction(async (tx) => {
    const supplier = await supplierFor(tx, input.supplierId, null);
    const lines = await linesFor(tx, input.lines, null);
    const purchaseNo = `PO-${String(await nextNumber(tx, "purchase", 1)).padStart(4, "0")}`;
    const [row] = await tx
      .insert(purchases)
      .values({ ...valuesOf(input, lines), purchaseNo, status: input.save === "draft" ? "draft" : "ordered", paidPaise: 0, createdBy: by.name })
      .returning();
    await record(tx, by, row!, "Created", diff(null, inWords(row!, supplier?.name ?? ""), FIELDS));
    if (input.save === "received") await receiveAndPay(tx, row!, input, by);
    return row!.id;
  });
  purchasesChanged(input.save === "received");
  return getPurchase(id);
}

export async function updatePurchase(id: string, input: Input, by: By): Promise<PurchaseDetail> {
  checkSave(input);
  await db().transaction(async (tx) => {
    const before = await locked(tx, id);
    if (before.status === "cancelled") throw conflict("This purchase was cancelled");
    if (before.status !== "draft" && before.status !== "ordered") throw conflict("Goods have been received on this purchase, so its items can no longer be changed");
    if (before.paidPaise > 0 && input.supplierId !== before.supplierId) throw invalid("Money has been paid on this purchase. Remove the payment before changing the supplier.", { supplierId: "Already paid to the earlier supplier" });
    if (before.paidPaise > 0 && input.save === "draft") throw conflict("Money has been paid on this order, so it cannot go back to a draft");
    const supplier = await supplierFor(tx, input.supplierId, before.supplierId);
    const lines = await linesFor(tx, input.lines, before);
    const values = valuesOf(input, lines);
    if (before.paidPaise > payableUpTo(values.totalPaise)) throw invalid(`${formatMoney(before.paidPaise)} has already been paid, more than the new total`, { lines: "Less than has been paid" });
    const names = await supplierNames(tx);
    const after = await update(tx, id, { ...values, status: input.save === "draft" ? "draft" : "ordered" });
    const changes = diff(inWords(before, before.supplierId ? (names.get(before.supplierId) ?? "") : ""), inWords(after, supplier?.name ?? ""), FIELDS);
    if (changes.length) await record(tx, by, after, "Details changed", changes);
    if (input.save === "received") await receiveAndPay(tx, after, input, by);
  });
  purchasesChanged(input.save === "received");
  return getPurchase(id);
}

export async function purchaseAction(id: string, action: Action, by: By): Promise<PurchaseDetail> {
  await db().transaction(async (tx) => {
    const row = await locked(tx, id);
    if (row.status === "cancelled") throw conflict("This purchase was cancelled");
    const to = (status: PurchaseStatus) => ({ field: "Status", from: PURCHASE_STATUS_LABELS[row.status], to: PURCHASE_STATUS_LABELS[status] });
    switch (action.action) {
      case "order": {
        if (row.status !== "draft") throw conflict("The order has already been placed");
        if (!row.supplierId) throw invalid("Choose the supplier you are ordering from", { supplierId: "Choose the supplier" });
        await record(tx, by, await update(tx, id, { status: "ordered" }), "Ordered", [to("ordered")]);
        return;
      }
      case "cancel": {
        if (row.status !== "draft" && row.status !== "ordered") throw conflict("Goods have arrived on this purchase: close it instead of cancelling");
        if (row.paidPaise > 0) throw conflict("Money has been paid on this purchase. Remove the payment first.");
        await record(tx, by, await update(tx, id, { status: "cancelled" }), "Cancelled", [to("cancelled")]);
        return;
      }
      case "close": {
        if (row.status !== "part_received") throw conflict("Only a part-received order can be closed");
        const short = row.lines.filter((l) => l.receivedQty < l.qty);
        const lines = row.lines.map((l) => ({ ...l, ...(l.receivedQty < l.qty ? { orderedQty: l.qty } : {}), qty: l.receivedQty, amountPaise: amountFor(l.receivedQty, l.ratePaise, l.unit) }));
        const totals = purchaseTotals(lines);
        const after = await update(tx, id, { lines, ...totals, status: "received" });
        await record(tx, by, after, "Closed: the rest is not coming", [
          ...short.map((l) => ({ field: l.name, from: `${formatQty(l.qty, l.unit)} ordered`, to: `${formatQty(l.receivedQty, l.unit)} received` })),
          { field: "Total", from: formatMoney(row.totalPaise), to: formatMoney(totals.totalPaise) },
        ]);
        return;
      }
      case "receive": {
        if (row.status === "draft") throw conflict("Place the order before receiving it");
        if (row.status === "received") throw conflict("Everything on this purchase has already been received");
        await receive(tx, row, action.lines, action, by);
        return;
      }
      case "undo": {
        await undoReceipt(tx, row, action.reason, by);
        return;
      }
      case "pay": {
        await pay(tx, row, action, by);
        return;
      }
      case "unpay": {
        const [payment] = await tx
          .delete(supplierPayments)
          .where(and(eq(supplierPayments.id, action.paymentId), eq(supplierPayments.purchaseId, id), ne(supplierPayments.method, DEBIT_NOTE)))
          .returning();
        if (!payment) throw notFound("That payment");
        const after = await update(tx, id, { paidPaise: Math.max(0, row.paidPaise - payment.amountPaise) });
        const back = (await returnedByPurchase(tx)).get(id) ?? 0;
        await record(tx, by, after, "Payment removed", [{ field: "Paid", from: formatMoney(row.paidPaise - back), to: formatMoney(after.paidPaise - back) }]);
        return;
      }
      case "bill": {
        if (action.billDate) notAhead(action.billDate, "billDate");
        const names = await supplierNames(tx);
        const name = row.supplierId ? (names.get(row.supplierId) ?? "") : "";
        const after = await update(tx, id, { billNo: action.billNo, billDate: action.billDate, notes: action.notes });
        const changes = diff(inWords(row, name), inWords(after, name), FIELDS);
        if (changes.length) await record(tx, by, after, "Details changed", changes);
        return;
      }
    }
  });
  purchasesChanged(action.action === "receive" || action.action === "undo");
  return getPurchase(id);
}
