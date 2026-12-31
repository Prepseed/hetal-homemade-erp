/**
 * The purchase, stock, production and GST reports, behind both the screens and the Excel sheets. Quantities and money
 * are sealed in the database, so everything is added up here.
 */
import {
  BASE_PER_UNIT,
  CATEGORY_LABELS,
  MATERIAL_KIND_LABELS,
  WALK_IN_PHONE,
  amountFor,
  apportion,
  billTax,
  gstinState,
  purchaseTax,
  ratePerUnit,
  receivedValue,
  splitTax,
  stockUnit,
  todayIso,
  type BoughtGroup,
  type Category,
  type GstNote,
  type GstPurchase,
  type GstRateRow,
  type GstReport,
  type GstSale,
  type GstTax,
  type InvoiceSnapshot,
  type InvoiceType,
  type ItemKey,
  type PricedLine,
  type ProductionReport,
  type PurchaseReport,
  type ReportQuery,
  type ReturnLine,
  type StockMovementRow,
  type StockReport,
  type TaxRow,
  type UnitKind,
} from "@hetal/core";
import { and, asc, eq, gte, inArray, lt, lte } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db, type Executor } from "../db/client";
import { invoices, materials, orders, productionRuns, products, purchaseReturns, purchases, salesReturns, stockMoves, suppliers } from "../db/schema";
import { getCatalogue } from "./catalogue";
import { snapshotOf } from "./invoicing";
import { allPurchases, onOrderOf, settle, type PurchaseRecord } from "./purchasing";
import { eachDate, indiaDay, offerSaved } from "./reports";
import { returnedByPurchase } from "./returnTotals";
import { getSettings } from "./settings";
import { keyOf, levelOf, stockLevels } from "./stock";
import { endOfDay, startOfDay } from "./util";

const sumOf = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

const DAY = 86_400_000;
const daysSince = (date: string) => Math.max(0, Math.round((Date.parse(todayIso()) - Date.parse(date)) / DAY));

/** A map that makes its entry the first time it is asked for. */
function into<T>(map: Map<string, T>, key: string, make: () => T): T {
  let found = map.get(key);
  if (!found) map.set(key, (found = make()));
  return found;
}

interface Item extends ItemKey {
  name: string;
  unit: UnitKind;
  /** "Raw material", "Packaging" or the catalogue category. */
  group: string;
}

/** Every material and catalogue item by `keyOf`, and which part of the books each belongs to. */
async function itemBook(executor: Executor = db()) {
  // One after the other: inside a transaction there is only one connection.
  const mats = await executor.select().from(materials);
  const sweets = await executor.select().from(products);
  const kinds = new Map(mats.map((m) => [m.id, m.kind]));
  const items: Item[] = [
    ...mats.map((m) => ({ kind: "material" as const, itemId: m.id, name: m.name, unit: m.unit, group: MATERIAL_KIND_LABELS[m.kind] })),
    ...sweets.map((p) => ({ kind: "product" as const, itemId: p.id, name: p.name, unit: stockUnit(p), group: CATEGORY_LABELS[p.category as Category] ?? p.category })),
  ];
  const sectionOf = (item: ItemKey): BoughtGroup => (item.kind === "product" ? "finished" : (kinds.get(item.itemId) ?? "raw"));
  return { byKey: new Map(items.map((i) => [keyOf(i), i])), sectionOf };
}

/* ---------------------------------------------------------------- purchases */

/** A purchase is dated by the supplier's bill, or by the order until there is one. */
const purchaseDate = (p: PurchaseRecord) => p.billDate ?? p.orderDate;

/** The lines with something received, each valued as `receivedValue` values it. */
function arrived(p: PurchaseRecord) {
  return p.lines
    .filter((l) => l.receivedQty > 0)
    .map((line) => {
      const amountPaise = line.receivedQty >= line.qty ? line.amountPaise : amountFor(line.receivedQty, line.ratePaise, line.unit);
      return { line, amountPaise, taxPaise: purchaseTax(amountPaise, line.gstRate) };
    });
}

/** The period's purchases with something received, oldest first. */
function receivedIn(all: PurchaseRecord[], { from, to }: ReportQuery) {
  return all
    .filter((p) => p.status !== "draft" && p.status !== "cancelled" && purchaseDate(p) >= from && purchaseDate(p) <= to)
    .map((p) => ({ p, date: purchaseDate(p), lines: arrived(p) }))
    .filter((r) => r.lines.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.p.purchaseNo.localeCompare(b.p.purchaseNo, "en", { numeric: true }));
}

const supplierBook = async () => new Map((await db().select().from(suppliers)).map((s) => [s.id, s]));

/** Every line received in the period, for the Excel sheet. */
export async function receivedLines(range: ReportQuery) {
  const [all, firms] = await Promise.all([allPurchases(), supplierBook()]);
  return receivedIn(all, range).flatMap(({ p, date, lines }) =>
    lines.map((l) => ({ ...l, date, purchaseNo: p.purchaseNo, billNo: p.billNo, supplier: (p.supplierId && firms.get(p.supplierId)?.name) || "No supplier" })),
  );
}

export async function purchaseReport(range: ReportQuery): Promise<PurchaseReport> {
  const [all, names, book] = await Promise.all([allPurchases(), supplierBook(), itemBook()]);
  const nameOf = (id: string | null) => (id ? (names.get(id)?.name ?? "") : "") || "No supplier";

  const daily = new Map(eachDate(range).map((date) => [date, { date, rawPaise: 0, packagingPaise: 0, finishedPaise: 0 }]));
  const bySupplier = new Map<string, PurchaseReport["suppliers"][number]>();
  const supplierRow = (id: string | null) =>
    into(bySupplier, id ?? "", () => ({ key: id ?? "none", ref: id ? encryptId(id) : "", name: nameOf(id), bills: 0, amountPaise: 0, taxPaise: 0, totalPaise: 0, paidPaise: 0, duePaise: 0, lastDate: null }));
  const byItem = new Map<string, PurchaseReport["items"][number]>();
  const totals = { bills: 0, amountPaise: 0, taxPaise: 0, totalPaise: 0, paidPaise: 0, payablePaise: 0, onOrderPaise: 0 };

  // Paid is money: what was sent back is not.
  const returned = await returnedByPurchase();
  const paid = (p: (typeof all)[number]) => p.paidPaise - (returned.get(p.id) ?? 0);

  for (const { p, date, lines } of receivedIn(all, range)) {
    const supplier = supplierRow(p.supplierId);
    supplier.bills++;
    supplier.paidPaise += paid(p);
    supplier.lastDate = date;
    totals.bills++;
    totals.paidPaise += paid(p);
    const day = daily.get(date);
    for (const { line, amountPaise, taxPaise } of lines) {
      const totalPaise = amountPaise + taxPaise;
      supplier.amountPaise += amountPaise;
      supplier.taxPaise += taxPaise;
      supplier.totalPaise += totalPaise;
      totals.amountPaise += amountPaise;
      totals.taxPaise += taxPaise;
      totals.totalPaise += totalPaise;
      const group = book.sectionOf(line);
      if (day) day[`${group}Paise`] += totalPaise;

      const item = into(byItem, keyOf(line), () => ({
        key: keyOf(line),
        kind: line.kind,
        name: book.byKey.get(keyOf(line))?.name ?? line.name,
        group,
        unit: line.unit,
        qty: 0,
        amountPaise: 0,
        ratePaise: 0,
        lowestPaise: line.ratePaise,
        highestPaise: line.ratePaise,
        lastPaise: line.ratePaise,
        lastDate: date,
        suppliers: [],
      }));
      item.qty += line.receivedQty;
      item.amountPaise += amountPaise;
      item.ratePaise = ratePerUnit(item.amountPaise, item.qty, item.unit);
      item.lowestPaise = Math.min(item.lowestPaise, line.ratePaise);
      item.highestPaise = Math.max(item.highestPaise, line.ratePaise);
      // Oldest first, so the last one seen is the latest rate.
      item.lastPaise = line.ratePaise;
      item.lastDate = date;
      if (!item.suppliers.includes(supplier.name)) item.suppliers.push(supplier.name);
    }
  }

  // What is owed and what is coming are as things stand today, whatever the period.
  const payable: PurchaseReport["payable"] = [];
  // Net of any credit each supplier holds, as the Purchases screen shows it.
  const { due } = settle(all);
  for (const p of all) {
    totals.onOrderPaise += onOrderOf(p);
    const duePaise = due.get(p.id) ?? 0;
    if (duePaise <= 0) continue;
    totals.payablePaise += duePaise;
    supplierRow(p.supplierId).duePaise += duePaise;
    const date = purchaseDate(p);
    payable.push({ ref: encryptId(p.id), purchaseNo: p.purchaseNo, billNo: p.billNo, supplier: nameOf(p.supplierId), date, days: daysSince(date), totalPaise: receivedValue(p.lines) - (returned.get(p.id) ?? 0), paidPaise: paid(p), duePaise });
  }

  return {
    ...range,
    totals,
    daily: [...daily.values()],
    suppliers: [...bySupplier.values()].sort((a, b) => b.totalPaise - a.totalPaise || b.duePaise - a.duePaise || a.name.localeCompare(b.name)),
    items: [...byItem.values()].sort((a, b) => b.amountPaise - a.amountPaise || a.name.localeCompare(b.name)),
    payable: payable.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/* ---------------------------------------------------------------- stock */

type Movement = "in" | "used" | "sold" | "wasted" | "adjusted";

/** Which column a movement belongs in. What comes back from an order or a batch is taken off where it went. */
function movementOf(m: { reason: string; kind: string; refType: string }): Movement {
  if (m.reason === "used" || m.reason === "packed") return "used";
  if (m.reason === "sold" || m.reason === "wasted" || m.reason === "adjusted") return m.reason;
  if (m.reason === "returned") return m.refType === "production" || m.kind === "material" ? "used" : "sold";
  // Sent back to a supplier comes off what came in.
  if (m.reason === "sent_back") return "in";
  return "in";
}

export async function stockReport(range: ReportQuery): Promise<StockReport> {
  // One snapshot, so what is on the shelf and the movements that explain it cannot disagree.
  const { book, levels, moves } = await db().transaction(
    async (tx) => ({
      book: await itemBook(tx),
      levels: await stockLevels(tx),
      moves: await tx.select().from(stockMoves).where(gte(stockMoves.at, startOfDay(range.from))).orderBy(asc(stockMoves.at), asc(stockMoves.id)),
    }),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  const until = endOfDay(range.to);

  const rows = new Map<string, StockMovementRow>();
  for (const [key, item] of book.byKey) {
    const section = book.sectionOf(item);
    // Start from what is there now; movements after the period are taken back off, then the period's own.
    rows.set(key, {
      key,
      kind: item.kind,
      name: item.name,
      group: item.group,
      section,
      unit: item.unit,
      openingQty: 0,
      openingPaise: 0,
      inQty: 0,
      inPaise: 0,
      usedQty: 0,
      usedPaise: 0,
      soldQty: 0,
      soldPaise: 0,
      wastedQty: 0,
      wastedPaise: 0,
      adjustedQty: 0,
      adjustedPaise: 0,
      closingQty: levelOf(levels, item).qty,
      closingPaise: levelOf(levels, item).costPaise,
    });
  }

  const daily = new Map(eachDate(range).map((date) => [date, { date, inPaise: 0, outPaise: 0, usedPaise: 0, soldPaise: 0, wastedPaise: 0 }]));
  const waste = new Map<string, StockReport["waste"][number]>();
  const inPeriod: typeof moves = [];
  for (const m of moves) {
    const row = rows.get(keyOf(m));
    if (!row) continue;
    if (m.at >= until) {
      row.closingQty -= m.qty;
      row.closingPaise -= m.costPaise;
    } else inPeriod.push(m);
  }

  for (const m of inPeriod) {
    const row = rows.get(keyOf(m))!;
    const column = movementOf(m);
    // Used, sold and wasted are shown as how much went, so their sign is turned.
    const sign = column === "in" || column === "adjusted" ? 1 : -1;
    row[`${column}Qty`] += sign * m.qty;
    row[`${column}Paise`] += sign * m.costPaise;

    const day = daily.get(indiaDay(m.at));
    if (day) {
      if (column === "in") day.inPaise += m.costPaise;
      else if (column !== "adjusted") {
        day[`${column}Paise`] -= m.costPaise;
        day.outPaise -= m.costPaise;
      }
    }

    if (m.reason === "wasted" || m.reason === "adjusted") {
      // One event can come out of several batches: shown as one line.
      const line = into(waste, [m.kind, m.itemId, m.at.getTime(), m.reason, m.note, m.byName].join("|"), () => ({
        key: m.id,
        at: m.at.toISOString(),
        name: row.name,
        unit: row.unit,
        section: row.section,
        reason: m.reason as "wasted" | "adjusted",
        qty: 0,
        costPaise: 0,
        note: m.note,
        by: m.byName,
      }));
      line.qty += m.qty;
      line.costPaise += m.costPaise;
    }
  }

  const items: StockMovementRow[] = [];
  for (const row of rows.values()) {
    row.openingQty = row.closingQty - row.inQty + row.usedQty + row.soldQty + row.wastedQty - row.adjustedQty;
    row.openingPaise = row.closingPaise - row.inPaise + row.usedPaise + row.soldPaise + row.wastedPaise - row.adjustedPaise;
    const moved = row.openingQty || row.closingQty || row.openingPaise || row.closingPaise || row.inQty || row.usedQty || row.soldQty || row.wastedQty || row.adjustedQty;
    if (moved) items.push(row);
  }

  const valueOf = (section: BoughtGroup) => sumOf(items, (r) => (r.section === section ? r.closingPaise : 0));
  return {
    ...range,
    totals: {
      rawPaise: valueOf("raw"),
      packagingPaise: valueOf("packaging"),
      finishedPaise: valueOf("finished"),
      openingPaise: sumOf(items, (r) => r.openingPaise),
      inPaise: sumOf(items, (r) => r.inPaise),
      usedPaise: sumOf(items, (r) => r.usedPaise),
      soldPaise: sumOf(items, (r) => r.soldPaise),
      wastedPaise: sumOf(items, (r) => r.wastedPaise),
      adjustedPaise: sumOf(items, (r) => r.adjustedPaise),
    },
    daily: [...daily.values()],
    items: items.sort((a, b) => a.name.localeCompare(b.name)),
    waste: [...waste.values()].reverse(),
  };
}

/* ---------------------------------------------------------------- production */

export async function productionReport(range: ReportQuery): Promise<ProductionReport> {
  const [runs, book] = await Promise.all([
    db()
      .select()
      .from(productionRuns)
      .where(and(gte(productionRuns.date, range.from), lte(productionRuns.date, range.to)))
      .orderBy(asc(productionRuns.date), asc(productionRuns.createdAt)),
    itemBook(),
  ]);
  const done = runs.filter((r) => r.status === "done");

  // The batch's cost is read from the stock movements: material used before its purchase was entered is priced later.
  // What was put back when a batch was undone is taken off, should it have been made again since.
  const moves = done.length
    ? await db()
        .select()
        .from(stockMoves)
        .where(and(eq(stockMoves.refType, "production"), inArray(stockMoves.reason, ["used", "returned"]), inArray(stockMoves.refId, done.map((r) => r.id))))
    : [];
  const spent = new Map<string, number>();
  for (const m of moves) spent.set(`${m.refId}|${keyOf(m)}`, (spent.get(`${m.refId}|${keyOf(m)}`) ?? 0) - m.costPaise);

  const totals = { batches: 0, grams: 0, pieces: 0, millilitres: 0, materialCostPaise: 0, otherCostPaise: 0, totalCostPaise: 0, planned: runs.filter((r) => r.status === "planned").length };
  const byProduct = new Map<string, ProductionReport["products"][number]>();
  const byMaterial = new Map<string, ProductionReport["materials"][number]>();
  const batches: ProductionReport["batches"] = [];

  for (const run of done) {
    const product = book.byKey.get(keyOf({ kind: "product", itemId: run.productId }));
    const name = product?.name ?? "";
    const unit: UnitKind = product?.unit ?? "weight";
    const madeQty = run.madeQty ?? 0;

    let materialCostPaise = 0;
    for (const input of run.inputs) {
      const key = keyOf(input);
      const costPaise = spent.get(`${run.id}|${key}`) ?? 0;
      materialCostPaise += costPaise;
      const item = book.byKey.get(key);
      const material = into(byMaterial, key, () => ({ key, kind: input.kind, name: item?.name ?? input.name, group: item?.group ?? "", unit: input.unit, batches: 0, plannedQty: 0, usedQty: 0, costPaise: 0 }));
      if (input.usedQty) material.batches++;
      material.plannedQty += input.plannedQty;
      material.usedQty += input.usedQty ?? 0;
      material.costPaise += costPaise;
    }
    const otherCostPaise = sumOf(run.otherCosts, (c) => c.amountPaise);
    const totalCostPaise = materialCostPaise + otherCostPaise;
    const unitCostPaise = ratePerUnit(totalCostPaise, madeQty, unit);

    totals.batches++;
    totals.materialCostPaise += materialCostPaise;
    totals.otherCostPaise += otherCostPaise;
    totals.totalCostPaise += totalCostPaise;
    totals[unit === "weight" ? "grams" : unit === "volume" ? "millilitres" : "pieces"] += madeQty;

    batches.push({
      key: run.runNo,
      ref: encryptId(run.id),
      runNo: run.runNo,
      date: run.date,
      productId: run.productId,
      name,
      unit,
      plannedQty: run.plannedQty,
      madeQty,
      materialCostPaise,
      otherCostPaise,
      totalCostPaise,
      unitCostPaise,
      doneBy: run.doneBy ?? "",
      expiresOn: run.expiresOn,
    });

    const sweet = into(byProduct, run.productId, () => ({ productId: run.productId, name, unit, batches: 0, madeQty: 0, totalCostPaise: 0, unitCostPaise: 0, lowestPaise: unitCostPaise, highestPaise: unitCostPaise }));
    sweet.batches++;
    sweet.madeQty += madeQty;
    sweet.totalCostPaise += totalCostPaise;
    sweet.unitCostPaise = Math.round((sweet.totalCostPaise * BASE_PER_UNIT[unit]) / (sweet.madeQty || 1));
    sweet.lowestPaise = Math.min(sweet.lowestPaise, unitCostPaise);
    sweet.highestPaise = Math.max(sweet.highestPaise, unitCostPaise);
  }

  return {
    ...range,
    totals,
    batches: batches.reverse(),
    products: [...byProduct.values()].sort((a, b) => b.totalCostPaise - a.totalCostPaise),
    materials: [...byMaterial.values()].filter((m) => m.usedQty || m.plannedQty).sort((a, b) => b.costPaise - a.costPaise || a.name.localeCompare(b.name)),
  };
}

/* ---------------------------------------------------------------- GST */

const noTax = (): GstTax => ({ taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, taxPaise: 0 });

function addTax(to: GstTax, from: GstTax): void {
  to.taxablePaise += from.taxablePaise;
  to.cgstPaise += from.cgstPaise;
  to.sgstPaise += from.sgstPaise;
  to.igstPaise += from.igstPaise;
  to.taxPaise += from.taxPaise;
}

const byHsnThenRate = (a: GstRateRow, b: GstRateRow) => a.hsn.localeCompare(b.hsn) || a.gstRate - b.gstRate;

const less = (t: GstTax): GstTax => ({ taxablePaise: -t.taxablePaise, cgstPaise: -t.cgstPaise, sgstPaise: -t.sgstPaise, igstPaise: -t.igstPaise, taxPaise: -t.taxPaise });

/** A credit or debit note's lines summed by HSN and rate. */
function noteRates(lines: readonly ReturnLine[], split: (line: ReturnLine) => Omit<GstTax, "taxPaise">): GstRateRow[] {
  const sums = new Map<string, GstRateRow>();
  for (const line of lines) {
    const tax = split(line);
    addTax(into(sums, `${line.hsn}|${line.gstRate}`, () => ({ hsn: line.hsn, gstRate: line.gstRate, ...noTax() })), { ...tax, taxPaise: tax.cgstPaise + tax.sgstPaise + tax.igstPaise });
  }
  return [...sums.values()].sort(byHsnThenRate);
}

const taxOf = (rates: readonly GstRateRow[]): GstTax => {
  const tax = noTax();
  for (const rate of rates) addTax(tax, rate);
  return tax;
};

/**
 * The bill's tax by HSN and rate, adding up to what the invoice was issued for. Old invoices kept only their totals, so
 * their rates are worked out from today's catalogue and then held to the figures on the invoice.
 */
function ratesOf(snapshot: InvoiceSnapshot, issued: { totalPaise: number; taxPaise: number }): GstRateRow[] {
  const rows: TaxRow[] = snapshot.bill.summary;
  const copy = (r: TaxRow): GstRateRow => ({ hsn: r.hsn, gstRate: r.gstRate, taxablePaise: r.taxablePaise, cgstPaise: r.cgstPaise, sgstPaise: r.sgstPaise, igstPaise: r.igstPaise, taxPaise: r.taxPaise });
  if (snapshot.bill.taxPaise === issued.taxPaise && snapshot.bill.totalPaise === issued.totalPaise) return rows.map(copy);
  const interState = snapshot.buyer.stateCode !== snapshot.seller.stateCode;
  const totals = apportion(issued.totalPaise, rows.map((r) => r.taxablePaise + r.taxPaise));
  const tax = rows.some((r) => r.taxPaise) ? rows.map((r) => r.taxPaise) : rows.map((r) => r.taxablePaise);
  const taxes = apportion(issued.taxPaise, tax);
  return rows.map((r, i) => ({ hsn: r.hsn, gstRate: r.gstRate, taxablePaise: totals[i]! - taxes[i]!, ...splitTax(taxes[i]!, interState), taxPaise: taxes[i]! }));
}

export async function salesRegister(range: ReportQuery): Promise<GstReport["sales"]> {
  const found = await db()
    .select({ invoice: invoices, orderNo: orders.orderNo, orderId: orders.id, channel: orders.channel, lines: orders.lines })
    .from(invoices)
    .innerJoin(orders, eq(invoices.orderId, orders.id))
    .where(and(gte(invoices.createdAt, startOfDay(range.from)), lt(invoices.createdAt, endOfDay(range.to))))
    .orderBy(asc(invoices.createdAt), asc(invoices.invoiceNo));

  const rows: GstSale[] = [];
  const byRate = new Map<string, GstReport["sales"]["byRate"][number]>();
  // Old invoices are read back with today's settings and catalogue: fetched once for all of them.
  const [settings, catalogue] = await Promise.all([getSettings(), getCatalogue()]);
  for (const { invoice, orderNo, orderId, channel, lines } of found) {
    const snapshot = await snapshotOf(invoice.snapshot, orderNo, { settings, catalogue });
    const voided = invoice.voidedAt !== null;
    const type: InvoiceType = invoice.type === "gst" ? "gst" : "cash";
    const rates = ratesOf(snapshot, invoice).sort(byHsnThenRate);
    const tax = noTax();
    for (const rate of rates) addTax(tax, rate);
    // A cancelled invoice's order may have changed since, so only what the bill itself took off is shown.
    const old = (invoice.snapshot as { bill?: unknown; lines?: PricedLine[] }).bill ? null : (invoice.snapshot as { lines?: PricedLine[] }).lines;
    const offers = voided ? 0 : offerSaved(old ?? lines);
    rows.push({
      key: invoice.invoiceNo,
      invoiceNo: invoice.invoiceNo,
      date: indiaDay(invoice.createdAt),
      type,
      channel,
      orderNo,
      orderRef: encryptId(orderId),
      name: (type === "gst" && snapshot.buyer.company) || snapshot.buyer.name || snapshot.customerName,
      contact: snapshot.phone === WALK_IN_PHONE ? "" : snapshot.phone,
      gstin: snapshot.buyer.gstin,
      stateCode: snapshot.buyer.stateCode,
      discountPaise: offers + snapshot.bill.discountPaise,
      totalPaise: invoice.totalPaise,
      voidedOn: invoice.voidedAt ? indiaDay(invoice.voidedAt) : null,
      voidReason: invoice.voidReason ?? "",
      ...tax,
      rates,
    });
    if (voided) continue;
    for (const rate of rates) addTax(into(byRate, `${type}|${rate.hsn}|${rate.gstRate}`, () => ({ type, hsn: rate.hsn, gstRate: rate.gstRate, ...noTax() })), rate);
  }

  // A credit note counts in the period it was given in, whenever its invoice was raised.
  const given = await db()
    .select({ note: salesReturns, invoice: invoices, orderNo: orders.orderNo })
    .from(salesReturns)
    .innerJoin(invoices, eq(invoices.invoiceNo, salesReturns.invoiceNo))
    .innerJoin(orders, eq(orders.id, salesReturns.orderId))
    .where(and(gte(salesReturns.date, range.from), lte(salesReturns.date, range.to)))
    .orderBy(asc(salesReturns.date), asc(salesReturns.returnNo));
  const notes: GstNote[] = [];
  for (const { note, invoice, orderNo } of given) {
    const snapshot = await snapshotOf(invoice.snapshot, orderNo, { settings, catalogue });
    const type: InvoiceType = invoice.type === "gst" ? "gst" : "cash";
    const interState = snapshot.buyer.stateCode !== snapshot.seller.stateCode;
    const rates = noteRates(note.lines, (l) => billTax(l.amountPaise, l.gstRate, interState));
    notes.push({
      key: note.returnNo,
      noteNo: note.returnNo,
      date: note.date,
      againstNo: note.invoiceNo,
      ref: encryptId(note.orderId),
      name: (type === "gst" && snapshot.buyer.company) || snapshot.buyer.name || snapshot.customerName,
      gstin: snapshot.buyer.gstin,
      stateCode: snapshot.buyer.stateCode,
      type,
      totalPaise: note.totalPaise,
      rates,
      ...taxOf(rates),
    });
    for (const rate of rates) addTax(into(byRate, `${type}|${rate.hsn}|${rate.gstRate}`, () => ({ type, hsn: rate.hsn, gstRate: rate.gstRate, ...noTax() })), less(rate));
  }
  return { rows, notes, byRate: [...byRate.values()].sort((a, b) => a.type.localeCompare(b.type) || byHsnThenRate(a, b)) };
}

async function purchaseRegister(range: ReportQuery): Promise<GstReport["purchases"]> {
  const [all, firms, mats, sweets, settings] = await Promise.all([
    allPurchases(),
    supplierBook(),
    db().select({ id: materials.id, hsn: materials.hsn }).from(materials),
    db().select({ id: products.id, hsn: products.hsn }).from(products),
    getSettings(),
  ]);
  const hsnOf = new Map<string, string>([...mats.map((m) => [`material:${m.id}`, m.hsn] as const), ...sweets.map((p) => [`product:${p.id}`, p.hsn || settings.defaultHsn] as const)]);
  const byRate = new Map<string, GstRateRow>();

  const rows = receivedIn(all, range).map(({ p, date, lines }): GstPurchase => {
    const firm = p.supplierId ? firms.get(p.supplierId) : undefined;
    const stateCode = gstinState(firm?.gstin ?? "") || firm?.stateCode || "";
    const interState = stateCode !== "" && stateCode !== settings.stateCode;
    const sums = new Map<string, { hsn: string; gstRate: number; taxablePaise: number; taxPaise: number }>();
    for (const { line, amountPaise, taxPaise } of lines) {
      const hsn = hsnOf.get(keyOf(line)) ?? "";
      const sum = into(sums, `${hsn}|${line.gstRate}`, () => ({ hsn, gstRate: line.gstRate, taxablePaise: 0, taxPaise: 0 }));
      sum.taxablePaise += amountPaise;
      sum.taxPaise += taxPaise;
    }
    const rates: GstRateRow[] = [...sums.values()].map((r) => ({ ...r, ...splitTax(r.taxPaise, interState) })).sort(byHsnThenRate);
    const tax = noTax();
    for (const rate of rates) {
      addTax(tax, rate);
      addTax(into(byRate, `${rate.hsn}|${rate.gstRate}`, () => ({ hsn: rate.hsn, gstRate: rate.gstRate, ...noTax() })), rate);
    }
    return {
      key: p.purchaseNo,
      ref: encryptId(p.id),
      purchaseNo: p.purchaseNo,
      billNo: p.billNo,
      date,
      supplier: firm?.name ?? "No supplier",
      gstin: firm?.gstin ?? "",
      stateCode: stateCode || settings.stateCode,
      totalPaise: tax.taxablePaise + tax.taxPaise,
      rates,
      ...tax,
    };
  });

  const sent = await db()
    .select({ note: purchaseReturns, billNo: purchases.billNo, purchaseNo: purchases.purchaseNo, supplierId: purchases.supplierId })
    .from(purchaseReturns)
    .innerJoin(purchases, eq(purchases.id, purchaseReturns.purchaseId))
    .where(and(gte(purchaseReturns.date, range.from), lte(purchaseReturns.date, range.to)))
    .orderBy(asc(purchaseReturns.date), asc(purchaseReturns.returnNo));
  const notes = sent.map(({ note, billNo, purchaseNo, supplierId }): GstNote => {
    const firm = supplierId ? firms.get(supplierId) : undefined;
    const stateCode = gstinState(firm?.gstin ?? "") || firm?.stateCode || "";
    const interState = stateCode !== "" && stateCode !== settings.stateCode;
    const rates = noteRates(note.lines, (l) => ({ taxablePaise: l.amountPaise - l.taxPaise, ...splitTax(l.taxPaise, interState) }));
    for (const rate of rates) addTax(into(byRate, `${rate.hsn}|${rate.gstRate}`, () => ({ hsn: rate.hsn, gstRate: rate.gstRate, ...noTax() })), less(rate));
    return {
      key: note.returnNo,
      noteNo: note.returnNo,
      date: note.date,
      againstNo: billNo || purchaseNo,
      ref: encryptId(note.purchaseId),
      name: firm?.name ?? "No supplier",
      gstin: firm?.gstin ?? "",
      stateCode: stateCode || settings.stateCode,
      totalPaise: note.totalPaise,
      rates,
      ...taxOf(rates),
    };
  });
  return { rows, notes, byRate: [...byRate.values()].sort(byHsnThenRate) };
}

export async function gstReport(range: ReportQuery): Promise<GstReport> {
  const [sales, purchases] = await Promise.all([salesRegister(range), purchaseRegister(range)]);
  return { ...range, sales, purchases };
}
