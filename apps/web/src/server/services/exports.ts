/**
 * Excel workbooks, built on the server. Every sheet has the business name and period on top, a brand header row that
 * stays put, money and dates as real Excel values, and prints landscape on one page width.
 */
import {
  CREDIT_NOTE,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  AUDIT_MODULES,
  AUDIT_MODULE_LABELS,
  DELIVERY_STATUS_LABELS,
  PAYMENT_CHANNEL_LABELS,
  WALK_IN_PHONE,
  addDays,
  bookedListPrice,
  formatDay,
  formatWeight,
  hasOwnPrice,
  ownPriceSaving,
  packLabel,
  todayIso,
  type AuditEntry,
  type AuditModule,
  type CollectionRow,
  type DeliveryStatus,
  type DueRow,
  type ExportFile,
  type ExportKind,
  type Fulfilment,
  type OrderSource,
  type OrderStatus,
  type PaymentChannel,
  type PaymentMethod,
  type PricedLine,
  type ReportQuery,
  type SheetRow, timeLabel,
} from "@hetal/core";
import { and, asc, between, eq, ne } from "drizzle-orm";
import ExcelJS from "exceljs";
import { resolveId } from "../crypto/idParam";
import { db } from "../db/client";
import { customers, orders, payments } from "../db/schema";
import { invalid } from "../http/errors";
import { listAudit } from "./audit";
import { collections, listDues } from "./collections";
import { codesById } from "./itemCodes";
import { productionSheet } from "./kitchen";
import { MAX_ROWS, finishSheet, generated, limited, onA3, startSheet, tableSheet, writeTable, type Built, type Column, type Doc, type Kind } from "./exportSheet";
import { batchesBook, gstBook, invoicesBook, purchasesBook, stockValueBook } from "./exportsStock";
import { advanceBook, monthlyBook, packsBook, platformsBook } from "./exportsSales";
import { creditNotesBook, debitNotesBook } from "./exportsReturns";
import { givenAway } from "./givenAway";
import { balanceSheetBook, dayBookBook, partyDuesBook, profitLossBook, statementBook, trialBalanceBook } from "./exportsAccounts";
import { manualDiscounts } from "./offers";
import { creditedByOrder } from "./returnTotals";
import { DUE_BUCKET_LABELS, ageing, analyse, daysIn, discountShares, dueBucket, incomeOf, lineSaving, offerSaved, parseDate, parseRange, pricingOf } from "./reports";
import { getSettings } from "./settings";

const STATUS: Record<OrderStatus, string> = { draft: "Draft", on_hold: "On hold", awaiting_approval: "Awaiting approval", confirmed: "Confirmed", cancelled: "Cancelled" };
const SOURCE: Record<OrderSource, string> = { counter: "Counter", phone: "Phone", whatsapp: "WhatsApp", online: "Online", swiggy: "Swiggy", zomato: "Zomato" };
const FULFILMENT: Record<Fulfilment, string> = { pickup: "Pickup", delivery: "Delivery" };
const METHOD: Record<PaymentMethod, string> = PAYMENT_METHOD_LABELS;
const LINE_KIND = { single: "Plain", mixed: "Mixed", special: "Special", loose: "Loose" } as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const yes = (value: boolean) => (value ? "Yes" : "");
/** A counter bill is a sale off the shelf: the kitchen never packs or checks it. */
const soldAs = (channel: string) => (channel === "pos" ? "Counter bill" : "Order");

/* ---------------------------------------------------------------- the exports */

function period(query: Record<string, string>) {
  const range = parseRange(query);
  return {
    range,
    suffix: `${range.from}_to_${range.to}`,
    text: `${formatDay(range.from)} to ${formatDay(range.to)}`,
    inRange: between(orders.requiredDate, range.from, range.to),
  };
}

async function salesBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { range, suffix, text } = period(query);
  const [{ summary, products, customers: buyers, pricing, pricingDaily }, codes] = await Promise.all([analyse(range), codesById()]);
  limited(buyers);
  const heading = (title: string, note = "Confirmed orders, by required date.") => [business, `${title} · ${text}`, `${note} ${generated()}`];
  const { totals, previous } = summary;

  interface Measure {
    name: string;
    kind: Kind;
    now: number;
    before: number | null;
  }
  const measure = (name: string, now: number, before: number | null = null, kind: Kind = "int"): Measure => ({ name, kind, now, before });
  const page = startSheet(book, "Summary", heading("Sales summary", `Confirmed orders, by required date. Previous period: ${formatDay(addDays(range.from, -summary.daily.length))} to ${formatDay(addDays(range.from, -1))}.`), [30, 18, 18, 12]);
  const main = writeTable<Measure>(
    page,
    [
      { header: "Measure", width: 30, value: (m) => m.name },
      { header: "This period", width: 18, kind: (m) => m.kind, value: (m) => m.now },
      { header: "Previous period", width: 18, kind: (m) => m.kind, value: (m) => m.before },
      { header: "Change", width: 12, kind: "change", value: (m) => (m.before ? (m.now - m.before) / m.before : null) },
    ],
    [
      measure("Orders", totals.orders, previous.orders),
      measure("Boxes", totals.boxes, previous.boxes),
      // List value - offer discounts - own prices - one-off discounts + delivery fees = sales value.
      measure("List value", pricing.grossPaise, null, "money"),
      measure("Offer discounts", pricing.offerDiscountPaise, null, "money"),
      measure("Own prices below list", pricing.ownPriceDiscountPaise, null, "money"),
      measure("One-off discounts", pricing.manualDiscountPaise, null, "money"),
      measure("Delivery fees", pricing.deliveryFeePaise, null, "money"),
      measure("Sales value", totals.valuePaise, previous.valuePaise, "money"),
      // Credit notes dated in the period, whenever the goods were sold.
      measure("Returns (credit notes)", totals.returnedPaise, previous.returnedPaise, "money"),
      measure("Sales after returns", totals.valuePaise - totals.returnedPaise, previous.valuePaise - previous.returnedPaise, "money"),
      // Both are part of the figures above, not extra to them.
      measure("Counter bills", totals.counterOrders),
      measure("Counter sales", totals.counterPaise, null, "money"),
      measure("Collected", totals.collectedPaise, previous.collectedPaise, "money"),
      measure("Outstanding", totals.outstandingPaise, null, "money"),
      measure("Average order", totals.averageOrderPaise, previous.orders ? Math.round(previous.valuePaise / previous.orders) : null, "money"),
      measure("Late orders", totals.lateOrders),
      measure("Amended orders", totals.amendedOrders),
      measure("Cancelled orders", totals.cancelledOrders),
      measure("Failed final checks", totals.failedChecks),
    ],
  );

  interface Group {
    name: string;
    orders: number | null;
    valuePaise?: number;
    boxes?: number;
  }
  const block = (title: string, rows: Group[], extra: Column<Group>[] = []) =>
    writeTable<Group>(page, [{ header: title, width: 30, value: (g) => g.name }, { header: "Orders", width: 18, kind: "int", value: (g) => g.orders }, ...extra], rows);
  const value: Column<Group> = { header: "Sales value", width: 18, kind: "money", value: (g) => g.valuePaise ?? 0 };
  const boxes: Column<Group> = { header: "Boxes", width: 18, kind: "int", value: (g) => g.boxes ?? 0 };

  block("Channel", summary.bySource.map((s) => ({ name: SOURCE[s.key], orders: s.orders, valuePaise: s.valuePaise })), [value]);
  block("Fulfilment", summary.byFulfilment.map((f) => ({ name: FULFILMENT[f.key], orders: f.orders, valuePaise: f.valuePaise })), [value]);
  block("Status (all orders)", summary.byStatus.map((s) => ({ name: STATUS[s.key], orders: s.orders })));
  block("Day of week", summary.weekdays.map((w) => ({ name: WEEKDAYS[w.weekday]!, orders: w.orders, boxes: w.boxes })), [boxes]);
  writeTable(
    page,
    [
      { header: "Pack size", width: 30, value: (p) => (p.key === "mixed" ? "Mixed box" : p.key === "special" ? "Special box" : p.key === "loose" ? "Loose, by weight" : p.key === "each" ? "By the piece" : packLabel(Number(p.key))) },
      { header: "Boxes", width: 18, kind: "int", value: (p) => p.boxes },
    ],
    summary.packSizes,
  );
  finishSheet(page, main, false);

  // Both lists hold every date of the period, in order.
  const days = summary.daily.map((day, i) => ({ ...day, ...pricingDaily[i]! }));
  type Day = (typeof days)[number];
  tableSheet<Day>(
    book,
    "Daily",
    heading("Sales by day"),
    [
      { header: "Date", width: 16, kind: "date", value: (d) => d.date },
      { header: "Day", width: 12, value: (d) => WEEKDAYS[new Date(`${d.date}T00:00:00Z`).getUTCDay()]! },
      { header: "Orders", width: 10, kind: "int", value: (d) => d.orders, sum: true },
      { header: "Pickup", width: 10, kind: "int", value: (d) => d.pickup, sum: true },
      { header: "Delivery", width: 10, kind: "int", value: (d) => d.delivery, sum: true },
      { header: "Boxes", width: 10, kind: "int", value: (d) => d.boxes, sum: true },
      { header: "List value", width: 17, kind: "money", value: (d) => d.grossPaise, sum: true },
      { header: "Offer discounts", width: 15, kind: "money", value: (d) => d.offerDiscountPaise, sum: true },
      { header: "Own prices below list", width: 15, kind: "money", value: (d) => d.ownPriceDiscountPaise, sum: true },
      { header: "One-off discounts", width: 15, kind: "money", value: (d) => d.manualDiscountPaise, sum: true },
      { header: "Delivery fees", width: 14, kind: "money", value: (d) => d.deliveryFeePaise, sum: true },
      { header: "Sales value", width: 18, kind: "money", value: (d) => d.valuePaise, sum: true },
      { header: "Returns", width: 14, kind: "money", value: (d) => d.returnedPaise, sum: true },
      { header: "Sales after returns", width: 18, kind: "money", value: (d) => d.valuePaise - d.returnedPaise, sum: true },
    ],
    days,
    { totals: [{ label: "Total" }] },
  );

  const itemsNote = "Confirmed orders, by required date. Values are what was charged after offers and discounts, without delivery fees.";
  tableSheet(
    book,
    "Sweets",
    heading("Sales by sweet", itemsNote),
    [
      { header: "Code", width: 10, value: (p) => codes.get(p.productId) ?? "" },
      { header: "Sweet", width: 32, value: (p) => p.name },
      { header: "Category", width: 14, value: (p) => capital(p.category) },
      { header: "Plain boxes", width: 13, kind: "int", value: (p) => p.plainBoxes, sum: true },
      { header: "Weight sold", width: 16, kind: "kg", value: (p) => p.weightGrams, sum: true },
      { header: "Pieces in special boxes", width: 16, kind: "int", value: (p) => p.pieces, sum: true },
      { header: "Discounts", width: 15, kind: "money", value: (p) => p.discountPaise, sum: true },
      { header: "Value", width: 18, kind: "money", value: (p) => p.valuePaise, sum: true },
    ],
    products,
    { totals: [{ label: "Total" }] },
  );

  tableSheet(
    book,
    "Categories",
    heading("Sales by category", itemsNote),
    [
      { header: "Category", width: 24, value: (c) => capital(c.key) },
      { header: "Plain boxes", width: 13, kind: "int", value: (c) => c.boxes, sum: true },
      { header: "Weight sold", width: 16, kind: "kg", value: (c) => c.weightGrams, sum: true },
      { header: "Pieces in special boxes", width: 16, kind: "int", value: (c) => c.pieces, sum: true },
      { header: "Value", width: 18, kind: "money", value: (c) => c.valuePaise, sum: true },
    ],
    summary.byCategory,
    { totals: [{ label: "Total" }] },
  );

  tableSheet(
    book,
    "Payments",
    heading("Payments by method", "Money received against the confirmed orders of the period, whenever it was paid."),
    [
      { header: "Method", width: 24, value: (p) => METHOD[p.key] },
      { header: "Payments", width: 14, kind: "int", value: (p) => p.count, sum: true },
      { header: "Amount", width: 20, kind: "money", value: (p) => p.amountPaise, sum: true },
    ],
    summary.byPaymentMethod,
    { totals: [{ label: "Total" }] },
  );

  tableSheet(
    book,
    "Customers",
    heading("Sales by customer"),
    [
      { header: "Customer", width: 32, value: (c) => c.name },
      { header: "Orders", width: 10, kind: "int", value: (c) => c.orders, sum: true },
      { header: "Boxes", width: 10, kind: "int", value: (c) => c.boxes, sum: true },
      { header: "Discounts", width: 15, kind: "money", value: (c) => c.discountPaise, sum: true },
      { header: "Sales value", width: 18, kind: "money", value: (c) => c.valuePaise, sum: true },
      { header: "Collected", width: 18, kind: "money", value: (c) => c.collectedPaise, sum: true },
      { header: "Outstanding", width: 18, kind: "money", value: (c) => c.outstandingPaise, sum: true },
    ],
    buyers,
    { totals: [{ label: "Total" }] },
  );

  return { suffix, rows: summary.daily.length };
}

const CONFIRMED_ONLY = { column: "Status", value: STATUS.confirmed };

async function ordersBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { suffix, text, inRange } = period(query);
  const rows = limited(
    await db()
      .select({
        id: orders.id,
        orderNo: orders.orderNo,
        source: orders.source,
        status: orders.status,
        channel: orders.channel,
        requiredDate: orders.requiredDate,
        requiredTime: orders.requiredTime,
        fulfilment: orders.fulfilment,
        customerName: orders.customerName,
        phone: orders.phone,
        address: orders.address,
        notes: orders.notes,
        lines: orders.lines,
        boxes: orders.boxes,
        itemsTotalPaise: orders.itemsTotalPaise,
        deliveryFeePaise: orders.deliveryFeePaise,
        discountPaise: orders.discountPaise,
        discountReason: orders.discountReason,
        totalPaise: orders.totalPaise,
        paidPaise: orders.paidPaise,
        deliveryStatus: orders.deliveryStatus,
        deliveryAgentPhone: orders.deliveryAgentPhone,
        collectOnDelivery: orders.collectOnDelivery,
        deliveredAt: orders.deliveredAt,
        handoverAgent: orders.handoverAgent,
        revision: orders.revision,
        isLate: orders.isLate,
        packedAt: orders.packedAt,
        checkResult: orders.checkResult,
        checkRevision: orders.checkRevision,
        invoiceNo: orders.invoiceNo,
        handoverAt: orders.handoverAt,
        createdBy: orders.createdBy,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .where(inRange)
      .orderBy(asc(orders.requiredDate), asc(orders.requiredTime), asc(orders.orderNo))
      .limit(MAX_ROWS + 1),
  );
  type Row = (typeof rows)[number];
  const credited = await creditedByOrder();
  const returned = (o: Row) => credited.get(o.id) ?? 0;

  tableSheet<Row>(
    book,
    "Orders",
    [business, `Orders · ${text}`, `Every order by required date. The total counts confirmed orders only. ${generated()}`],
    [
      { header: "Order no", width: 12, value: (o) => o.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (o) => o.requiredDate },
      { header: "Time", width: 10, value: (o) => timeLabel(o.requiredTime) },
      { header: "Status", width: 18, value: (o) => STATUS[o.status as OrderStatus] },
      { header: "Customer", width: 24, value: (o) => o.customerName },
      { header: "Mobile", width: 13, value: (o) => o.phone },
      { header: "Channel", width: 11, value: (o) => SOURCE[o.source as OrderSource] },
      { header: "Sold as", width: 12, value: (o) => soldAs(o.channel) },
      { header: "Fulfilment", width: 11, value: (o) => FULFILMENT[o.fulfilment as Fulfilment] },
      { header: "Address", width: 34, value: (o) => o.address },
      { header: "Items", width: 44, value: (o) => o.lines.map((l) => `${l.boxes} × ${l.title}${l.complimentary ? " (free)" : ""}`).join(", ") },
      { header: "Boxes", width: 8, kind: "int", value: (o) => o.boxes, sum: true },
      // List value - offer discount - own prices = items value; items value - discount + delivery fee = total.
      { header: "List value", width: 15, kind: "money", value: (o) => pricingOf(o).grossPaise, sum: true },
      { header: "Offer discount", width: 14, kind: "money", value: (o) => offerSaved(o.lines), sum: true },
      { header: "Own prices below list", width: 14, kind: "money", value: (o) => ownPriceSaving(o.lines), sum: true },
      { header: "Items value", width: 15, kind: "money", value: (o) => o.itemsTotalPaise, sum: true },
      { header: "Discount", width: 13, kind: "money", value: (o) => o.discountPaise ?? 0, sum: true },
      { header: "Delivery fee", width: 13, kind: "money", value: (o) => o.deliveryFeePaise, sum: true },
      { header: "Total", width: 15, kind: "money", value: (o) => o.totalPaise, sum: true },
      { header: "Paid", width: 15, kind: "money", value: (o) => o.paidPaise - returned(o), sum: true },
      { header: "Returned", width: 13, kind: "money", value: returned, sum: true },
      { header: "Balance", width: 15, kind: "money", value: (o) => (o.status === "cancelled" ? 0 : Math.max(0, o.totalPaise - o.paidPaise)), sum: true },
      { header: "Payment", width: 11, value: (o) => (o.totalPaise <= 0 ? "No charge" : o.paidPaise <= 0 ? "Unpaid" : o.paidPaise >= o.totalPaise ? "Paid" : "Part paid") },
      { header: "Offers", width: 22, value: (o) => [...new Set(o.lines.map((l) => l.offerName).filter(Boolean))].join(", ") },
      { header: "Discount reason", width: 26, value: (o) => (o.discountPaise ? o.discountReason : "") },
      {
        header: "Delivery status",
        width: 16,
        value: (o) => (o.fulfilment === "delivery" ? DELIVERY_STATUS_LABELS[(o.deliveryStatus ?? (o.handoverAt ? "out" : "unassigned")) as DeliveryStatus] : ""),
      },
      // A member of staff or an outside agent: the order carries the name either way.
      { header: "Delivery by", width: 20, value: (o) => (o.fulfilment === "delivery" ? o.handoverAgent : "") },
      { header: "Agent mobile", width: 13, value: (o) => (o.fulfilment === "delivery" ? o.deliveryAgentPhone : "") },
      { header: "Collect on delivery", width: 11, value: (o) => yes(o.fulfilment === "delivery" && o.collectOnDelivery) },
      { header: "Delivered on", width: 21, kind: "datetime", value: (o) => o.deliveredAt },
      { header: "Packed", width: 8, value: (o) => yes(Boolean(o.packedAt)) },
      { header: "Final check", width: 11, value: (o) => (o.channel === "pos" ? "" : o.checkRevision === o.revision && o.checkResult ? capital(o.checkResult) : "Pending") },
      { header: "Invoice no", width: 16, value: (o) => o.invoiceNo },
      { header: "Handover", width: 12, value: (o) => (o.handoverAt ? (o.fulfilment === "pickup" ? "Collected" : "Dispatched") : "Pending") },
      { header: "Late", width: 6, value: (o) => yes(o.isLate) },
      { header: "Revision", width: 9, kind: "int", value: (o) => o.revision },
      { header: "Booked by", width: 16, value: (o) => o.createdBy },
      { header: "Booked on", width: 21, kind: "datetime", value: (o) => o.createdAt },
      { header: "Notes", width: 30, value: (o) => o.notes },
    ],
    rows,
    { totals: [{ label: "Total (confirmed)", only: CONFIRMED_ONLY }] },
  );
  onA3(book, "Orders");
  return { suffix, rows: rows.length };
}

async function itemsBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { suffix, text, inRange } = period(query);
  const found = limited(
    await db()
      .select({ orderNo: orders.orderNo, status: orders.status, channel: orders.channel, requiredDate: orders.requiredDate, fulfilment: orders.fulfilment, customerName: orders.customerName, lines: orders.lines, discountPaise: orders.discountPaise })
      .from(orders)
      .where(inRange)
      .orderBy(asc(orders.requiredDate), asc(orders.requiredTime), asc(orders.orderNo))
      .limit(MAX_ROWS + 1),
  );
  const rows = limited(
    found.flatMap(({ lines, discountPaise, ...order }) => {
      // The order's one-off discount, shared over its lines.
      const off = discountShares(lines, discountPaise);
      return lines.map((line, i) => ({ order, line, off: off[i]! }));
    }),
  );
  type Row = (typeof rows)[number];
  const codes = await codesById();

  tableSheet<Row>(
    book,
    "Items",
    [business, `Order items · ${text}`, `Every order line by required date. The total counts confirmed orders only. Value is after offers; net value is also after the order's discount. Delivery fees are left out. ${generated()}`],
    [
      { header: "Order no", width: 12, value: (r) => r.order.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (r) => r.order.requiredDate },
      { header: "Status", width: 18, value: (r) => STATUS[r.order.status as OrderStatus] },
      { header: "Customer", width: 24, value: (r) => r.order.customerName },
      { header: "Fulfilment", width: 11, value: (r) => FULFILMENT[r.order.fulfilment as Fulfilment] },
      { header: "Sold as", width: 12, value: (r) => soldAs(r.order.channel) },
      { header: "Code", width: 10, value: (r) => codes.get(r.line.productId ?? "") ?? "" },
      { header: "Item", width: 30, value: (r) => r.line.title },
      { header: "Varieties", width: 40, value: (r) => r.line.detail },
      { header: "Type", width: 9, value: (r) => LINE_KIND[r.line.kind] },
      { header: "Pack", width: 8, value: (r) => (r.line.packGrams === null ? "" : r.line.kind === "loose" ? formatWeight(r.line.packGrams) : packLabel(r.line.packGrams)) },
      { header: "Boxes", width: 8, kind: "int", value: (r) => r.line.boxes, sum: true },
      { header: "List price per box", width: 15, kind: "money", value: (r) => bookedListPrice(r.line) },
      { header: "Offer", width: 20, value: (r) => r.line.offerName ?? "" },
      { header: "Price per box", width: 15, kind: "money", value: (r) => r.line.unitPricePaise },
      { header: "Free or own price", width: 14, value: (r) => (r.line.complimentary ? "Complimentary" : hasOwnPrice(r.line) ? "Own price" : "") },
      { header: "Offer discount", width: 14, kind: "money", value: (r) => lineSaving(r.line), sum: true },
      { header: "Value", width: 15, kind: "money", value: (r) => r.line.unitPricePaise * r.line.boxes, sum: true },
      { header: "Discount", width: 13, kind: "money", value: (r) => r.off, sum: true },
      { header: "Net value", width: 15, kind: "money", value: (r) => r.line.unitPricePaise * r.line.boxes - r.off, sum: true },
      { header: "Sleeve", width: 8, value: (r) => yes(r.line.sleeve) },
      { header: "Separate bag", width: 10, value: (r) => yes(r.line.separateBag) },
      { header: "Sticker", width: 20, value: (r) => r.line.sticker },
      { header: "Note", width: 24, value: (r) => r.line.note },
    ],
    rows,
    { totals: [{ label: "Total (confirmed)", only: CONFIRMED_ONLY }] },
  );
  onA3(book, "Items");
  return { suffix, rows: rows.length };
}

async function paymentsBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { suffix, text, inRange } = period(query);
  const rows = limited(
    await db()
      .select({
        at: payments.createdAt,
        method: payments.method,
        amountPaise: payments.amountPaise,
        reference: payments.reference,
        receivedBy: payments.receivedBy,
        channel: payments.channel,
        collectedBy: payments.collectedBy,
        handedInAt: payments.handedInAt,
        handedInBy: payments.handedInBy,
        orderNo: orders.orderNo,
        requiredDate: orders.requiredDate,
        customerName: orders.customerName,
        status: orders.status,
      })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      // A credit note is not money received.
      .where(and(inRange, ne(payments.method, CREDIT_NOTE)))
      .orderBy(asc(payments.createdAt))
      .limit(MAX_ROWS + 1),
  );
  type Row = (typeof rows)[number];

  tableSheet<Row>(
    book,
    "Payments",
    [business, `Payments · orders required ${text}`, `Includes money held against cancelled orders, which may need a refund. ${generated()}`],
    [
      { header: "Received on", width: 22, kind: "datetime", value: (p) => p.at },
      { header: "Order no", width: 12, value: (p) => p.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (p) => p.requiredDate },
      { header: "Customer", width: 26, value: (p) => p.customerName },
      { header: "Status", width: 18, value: (p) => STATUS[p.status as OrderStatus] },
      { header: "Method", width: 10, value: (p) => METHOD[p.method as PaymentMethod] },
      { header: "Amount", width: 16, kind: "money", value: (p) => p.amountPaise, sum: true },
      { header: "Reference", width: 22, value: (p) => p.reference },
      { header: "Where", width: 13, value: (p) => PAYMENT_CHANNEL_LABELS[(p.channel ?? "store") as PaymentChannel] },
      { header: "Collected by", width: 18, value: (p) => p.collectedBy || p.receivedBy },
      { header: "Recorded by", width: 18, value: (p) => p.receivedBy },
      { header: "Handed in on", width: 21, kind: "datetime", value: (p) => p.handedInAt },
      { header: "Handed in to", width: 18, value: (p) => p.handedInBy },
    ],
    rows,
    { totals: [{ label: "Total (confirmed)", only: CONFIRMED_ONLY }, { label: "Total received" }] },
  );
  onA3(book, "Payments");
  return { suffix, rows: rows.length };
}

async function customersBook({ book, business }: Doc): Promise<Built> {
  const [people, booked] = await Promise.all([
    db()
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phone,
        altPhone: customers.altPhone,
        email: customers.email,
        address: customers.address,
        gstin: customers.gstin,
        companyName: customers.companyName,
        birthday: customers.birthday,
        anniversary: customers.anniversary,
        notes: customers.notes,
        createdAt: customers.createdAt,
      })
      .from(customers)
      // The walk-in record is where nameless counter sales are filed, not a customer.
      .where(ne(customers.phone, WALK_IN_PHONE))
      .limit(MAX_ROWS + 1),
    db()
      .select({
        customerId: orders.customerId,
        status: orders.status,
        channel: orders.channel,
        requiredDate: orders.requiredDate,
        lines: orders.lines,
        discountPaise: orders.discountPaise,
        totalPaise: orders.totalPaise,
        paidPaise: orders.paidPaise,
      })
      .from(orders),
  ]);
  // Names and amounts are encrypted: added up and put in order here, not in the database.
  const none = { orders: 0, valuePaise: 0, discountPaise: 0, duePaise: 0, lastOrderDate: null as string | null };
  const stats = new Map<string, typeof none>();
  for (const o of booked) {
    if (o.status === "cancelled" || (o.channel === "pos" && o.status !== "confirmed")) continue;
    const s = stats.get(o.customerId) ?? { ...none };
    s.orders++;
    if (o.status === "confirmed") {
      s.valuePaise += o.totalPaise;
      s.discountPaise += offerSaved(o.lines) + (o.discountPaise ?? 0);
      s.duePaise += Math.max(0, o.totalPaise - o.paidPaise);
    }
    if (!s.lastOrderDate || o.requiredDate > s.lastOrderDate) s.lastOrderDate = o.requiredDate;
    stats.set(o.customerId, s);
  }
  const rows = limited(
    people
      .map((c) => ({ ...c, ...(stats.get(c.id) ?? none) }))
      .sort((a, z) => a.name.localeCompare(z.name) || a.createdAt.getTime() - z.createdAt.getTime()),
    "The customer list is too long for one workbook.",
  );
  type Row = (typeof rows)[number];
  const today = todayIso();

  tableSheet<Row>(
    book,
    "Customers",
    [business, `Customer list · ${formatDay(today)}`, `Orders leaves out cancelled ones; sales value, discounts and balance count confirmed orders. ${generated()}`],
    [
      { header: "Customer", width: 28, value: (c) => c.name },
      { header: "Company", width: 26, value: (c) => c.companyName },
      { header: "Mobile", width: 14, value: (c) => c.phone },
      { header: "Other mobile", width: 14, value: (c) => c.altPhone },
      { header: "E-mail", width: 26, value: (c) => c.email },
      { header: "GSTIN", width: 18, value: (c) => c.gstin },
      { header: "Birthday", width: 13, kind: "date", value: (c) => c.birthday },
      { header: "Anniversary", width: 13, kind: "date", value: (c) => c.anniversary },
      { header: "Address", width: 44, value: (c) => c.address },
      { header: "Notes", width: 30, value: (c) => c.notes },
      { header: "Orders", width: 9, kind: "int", value: (c) => c.orders, sum: true },
      { header: "Sales value", width: 17, kind: "money", value: (c) => c.valuePaise, sum: true },
      { header: "Discount given", width: 15, kind: "money", value: (c) => c.discountPaise, sum: true },
      { header: "Balance due", width: 15, kind: "money", value: (c) => c.duePaise, sum: true },
      { header: "Last order", width: 14, kind: "date", value: (c) => c.lastOrderDate },
      { header: "Customer since", width: 15, kind: "date", value: (c) => todayIso(c.createdAt) },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );
  onA3(book, "Customers");
  return { suffix: today, rows: rows.length };
}

/** The kitchen's Production Packing Sheet, laid out to be printed and ticked off with a pen. */
async function productionBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const date = parseDate(query.date);
  const sheet = await productionSheet(date);
  limited(sheet.rows);
  const count = (value: number) => value || null;

  const columns: Column<SheetRow>[] = [
    { header: "Sweet", width: 30, value: (r) => r.name },
    { header: "Code", width: 10, value: (r) => r.code },
    { header: "Category", width: 12, value: (r) => capital(r.category) },
    { header: "250 g boxes", width: 9, kind: "int", value: (r) => count(r.boxes250), sum: true },
    { header: "300 g boxes", width: 9, kind: "int", value: (r) => count(r.boxes300), sum: true },
    { header: "500 g boxes", width: 9, kind: "int", value: (r) => count(r.boxes500), sum: true },
    { header: "1 kg boxes", width: 9, kind: "int", value: (r) => count(r.boxes1000), sum: true },
    { header: "By the piece", width: 9, kind: "int", value: (r) => count(r.boxesEach), sum: true },
    { header: "Loose (bulk)", width: 12, kind: "kg", value: (r) => count(r.looseGrams), sum: true },
    { header: "Mixed box portions", width: 20, value: (r) => r.mixed.map((m) => `${m.portions} × ${Number(m.portionGrams.toFixed(1))} g`).join("\n") },
    { header: "Mixed weight", width: 12, kind: "kg", value: (r) => count(r.mixedGrams), sum: true },
    { header: "Special boxes (pieces)", width: 26, value: (r) => r.special.map((s) => `${s.boxName}: ${s.pieces}`).join("\n") },
    { header: "Pieces", width: 9, kind: "int", value: (r) => count(r.specialPieces), sum: true },
    { header: "Weight to make", width: 13, kind: "kg", value: (r) => count(r.weightGrams), sum: true },
    { header: "Done", width: 8, value: () => null },
  ];

  const heading = [
    business,
    `Production Packing Sheet · ${formatDay(date)}`,
    `Confirmed orders: ${sheet.orderCount} · Boxes: ${sheet.totalBoxes} · Weight: ${Number((sheet.totalWeightGrams / 1000).toFixed(3))} kg · Special box pieces: ${sheet.totalPieces}`,
    generated(),
  ];
  if (sheet.unconfirmedCount) heading.push(`NOT INCLUDED: ${sheet.unconfirmedCount} order(s) for this date are still unconfirmed.`);

  const page = startSheet(
    book,
    "Production",
    heading,
    columns.map((c) => c.width),
  );
  if (sheet.unconfirmedCount) page.ws.getCell(heading.length, 1).font = { bold: true, size: 12, color: { argb: "FFB00020" } };
  const main = writeTable(page, columns, sheet.rows, { totals: [{ label: "Total" }], grid: true, font: () => ({ size: 12 }) });

  if (sheet.specialBoxes.length) {
    writeTable(
      page,
      [
        { header: "Special box", width: 30, value: (b) => b.boxName },
        { header: "Boxes", width: 12, kind: "int", value: (b) => b.boxes },
        { header: "Pieces", width: 9, kind: "int", value: (b) => b.pieces },
      ],
      sheet.specialBoxes,
      { grid: true, font: () => ({ size: 12 }) },
    );
  }
  finishSheet(page, main);
  return { suffix: date, rows: sheet.rows.length };
}

/* ---------------------------------------------------------------- money in and money owed */

const WITH_DELIVERY = "With delivery person";
/** Where the money of a payment is now. */
const moneyNow = (p: CollectionRow) => (p.channel !== "delivery" ? "Paid at the shop" : p.handedInAt ? "Handed in" : WITH_DELIVERY);

async function collectionsBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { range, suffix, text } = period(query);
  // The same figures the Collections screen shows.
  const { received, byPerson, withDelivery } = await collections(range);
  const rows = limited(received);
  const income = incomeOf(rows, range);
  const heading = (title: string) => [business, `${title} · ${text}`, `Money received, by the day it was taken. ${generated()}`];

  tableSheet<CollectionRow>(
    book,
    "Collections",
    heading("Collections"),
    [
      { header: "Received on", width: 21, kind: "datetime", value: (p) => p.at },
      { header: "Order no", width: 12, value: (p) => p.orderNo },
      { header: "Customer", width: 26, value: (p) => p.customerName },
      { header: "Fulfilment", width: 11, value: (p) => FULFILMENT[p.fulfilment] },
      { header: "Method", width: 10, value: (p) => METHOD[p.method] },
      { header: "Amount", width: 16, kind: "money", value: (p) => p.amountPaise, sum: true },
      { header: "Where", width: 13, value: (p) => PAYMENT_CHANNEL_LABELS[p.channel] },
      { header: "Collected by", width: 18, value: (p) => p.collectedBy },
      { header: "Recorded by", width: 18, value: (p) => p.recordedBy },
      { header: "Money now", width: 21, value: moneyNow },
      { header: "Handed in on", width: 21, kind: "datetime", value: (p) => p.handedInAt },
      { header: "Handed in to", width: 18, value: (p) => p.handedInBy },
      { header: "Reference", width: 22, value: (p) => p.reference },
    ],
    rows,
    { totals: [{ label: "Total received" }, { label: "Total still with delivery", only: { column: "Money now", value: WITH_DELIVERY } }] },
  );
  onA3(book, "Collections");

  tableSheet(
    book,
    "By person",
    [business, `Collections by person · ${text}`, `Payments and amount are for the period; "still to hand in" is everything taken at the door and not yet with the office, whatever the period. ${generated()}`],
    [
      { header: "Collected by", width: 28, value: (p) => p.name },
      { header: "Payments", width: 12, kind: "int", value: (p) => p.count, sum: true },
      { header: "Amount", width: 18, kind: "money", value: (p) => p.amountPaise, sum: true },
      { header: "Still to hand in", width: 18, kind: "money", value: (p) => p.pendingPaise, sum: true },
    ],
    byPerson,
    { totals: [{ label: "Total" }] },
  );

  tableSheet<CollectionRow>(
    book,
    "With delivery",
    [business, `Money still with delivery · ${formatDay(todayIso())}`, `Taken at the door and not yet handed in, whatever the period. ${generated()}`],
    [
      { header: "Received on", width: 21, kind: "datetime", value: (p) => p.at },
      { header: "Order no", width: 12, value: (p) => p.orderNo },
      { header: "Customer", width: 28, value: (p) => p.customerName },
      { header: "Method", width: 10, value: (p) => METHOD[p.method] },
      { header: "Amount", width: 16, kind: "money", value: (p) => p.amountPaise, sum: true },
      { header: "Collected by", width: 22, value: (p) => p.collectedBy },
      { header: "Reference", width: 22, value: (p) => p.reference },
    ],
    withDelivery,
    { totals: [{ label: "Total" }] },
  );

  type Day = (typeof income.daily)[number];
  tableSheet<Day>(
    book,
    "By day",
    heading("Collections by day"),
    [
      { header: "Date", width: 16, kind: "date", value: (d) => d.date },
      ...PAYMENT_METHODS.map((m): Column<Day> => ({ header: METHOD[m], width: 14, kind: "money", value: (d) => d[`${m}Paise`], sum: true })),
      { header: "Total", width: 18, kind: "money", value: (d) => d.totalPaise, sum: true },
    ],
    income.daily,
    { totals: [{ label: "Total" }] },
  );

  tableSheet(
    book,
    "By method",
    heading("Collections by method"),
    [
      { header: "Method", width: 24, value: (p) => METHOD[p.key] },
      { header: "Payments", width: 14, kind: "int", value: (p) => p.count, sum: true },
      { header: "Amount", width: 20, kind: "money", value: (p) => p.amountPaise, sum: true },
    ],
    income.byMethod,
    { totals: [{ label: "Total" }] },
  );

  return { suffix, rows: rows.length };
}

async function duesBook({ book, business }: Doc): Promise<Built> {
  const today = todayIso();
  // Earliest required date first, as the Collections screen lists them.
  const rows = limited(await listDues(), "There are too many unpaid orders for one workbook.");
  const heading = (title: string) => [business, `${title} · ${formatDay(today)}`, `Unpaid balances on confirmed orders, whatever the period. Days are counted from the required date. ${generated()}`];
  const age = (d: DueRow) => Math.max(0, daysIn({ from: d.requiredDate, to: today }) - 1);

  tableSheet<DueRow>(
    book,
    "Dues",
    heading("Payments due"),
    [
      { header: "Order no", width: 12, value: (d) => d.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (d) => d.requiredDate },
      { header: "Days since", width: 8, kind: "int", value: age },
      { header: "Age", width: 14, value: (d) => DUE_BUCKET_LABELS[dueBucket(d.requiredDate, today)] },
      { header: "Customer", width: 26, value: (d) => d.customerName },
      { header: "Mobile", width: 13, value: (d) => d.phone },
      { header: "Fulfilment", width: 11, value: (d) => FULFILMENT[d.fulfilment] },
      { header: "Total", width: 15, kind: "money", value: (d) => d.totalPaise, sum: true },
      { header: "Paid", width: 15, kind: "money", value: (d) => d.paidPaise, sum: true },
      { header: "Balance due", width: 15, kind: "money", value: (d) => d.duePaise, sum: true },
      { header: "Pay by", width: 14, kind: "date", value: (d) => d.paymentDueDate || null },
      { header: "Handed over", width: 9, value: (d) => yes(d.handedOver) },
      { header: "Collect on delivery", width: 11, value: (d) => yes(d.collectOnDelivery) },
      { header: "Delivery by", width: 18, value: (d) => d.deliveryPerson },
      { header: "Promised amount", width: 15, kind: "money", value: (d) => d.promise?.amountPaise ?? null, sum: true },
      { header: "Promised on", width: 14, kind: "date", value: (d) => d.promise?.dueDate ?? null },
      { header: "Promised time", width: 10, value: (d) => timeLabel(d.promise?.dueTime ?? "") },
      { header: "Follow up by", width: 18, value: (d) => (d.promise ? d.promise.assignedName || "Billing" : "") },
      { header: "Commitment note", width: 28, value: (d) => d.promise?.note ?? "" },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );
  onA3(book, "Dues");

  tableSheet(
    book,
    "Ageing",
    heading("Dues by age"),
    [
      { header: "Age", width: 24, value: (b) => DUE_BUCKET_LABELS[b.key] },
      { header: "Orders", width: 12, kind: "int", value: (b) => b.orders, sum: true },
      { header: "Amount due", width: 20, kind: "money", value: (b) => b.amountPaise, sum: true },
    ],
    ageing(rows, today),
    { totals: [{ label: "Total" }] },
  );

  const owing = new Map<string, { name: string; phone: string; orders: number; duePaise: number; oldest: string }>();
  // Oldest first, so the date a customer is first met with is their oldest.
  for (const d of rows) {
    const c = owing.get(d.customerRef) ?? { name: d.customerName, phone: d.phone, orders: 0, duePaise: 0, oldest: d.requiredDate };
    c.orders++;
    c.duePaise += d.duePaise;
    owing.set(d.customerRef, c);
  }
  tableSheet(
    book,
    "By customer",
    heading("Dues by customer"),
    [
      { header: "Customer", width: 30, value: (c) => c.name },
      { header: "Mobile", width: 14, value: (c) => c.phone },
      { header: "Orders", width: 10, kind: "int", value: (c) => c.orders, sum: true },
      { header: "Balance due", width: 18, kind: "money", value: (c) => c.duePaise, sum: true },
      { header: "Oldest required date", width: 14, kind: "date", value: (c) => c.oldest },
    ],
    [...owing.values()].sort((a, z) => z.duePaise - a.duePaise || a.name.localeCompare(z.name)),
    { totals: [{ label: "Total" }] },
  );

  return { suffix: today, rows: rows.length };
}

/* ---------------------------------------------------------------- discounts */

async function discountsBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { suffix, text, inRange } = period(query);
  const found = await db()
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      status: orders.status,
      requiredDate: orders.requiredDate,
      customerName: orders.customerName,
      phone: orders.phone,
      lines: orders.lines,
      itemsTotalPaise: orders.itemsTotalPaise,
      discountPaise: orders.discountPaise,
      discountReason: orders.discountReason,
      deliveryFeePaise: orders.deliveryFeePaise,
      totalPaise: orders.totalPaise,
      createdBy: orders.createdBy,
    })
    .from(orders)
    .where(and(inRange, ne(orders.status, "cancelled")))
    .orderBy(asc(orders.requiredDate), asc(orders.orderNo));
  const rows = limited(found.map((o) => ({ ...o, ...pricingOf(o) })).filter((o) => o.offerDiscountPaise || o.ownPriceDiscountPaise || o.manualDiscountPaise));
  // Who gave each one-off discount, worked out the same way as on the Offers screen.
  const givenBy = new Map((await manualDiscounts(parseRange(query))).map((d) => [d.orderNo, d.by]));
  type Row = (typeof rows)[number];
  const given = (o: Row) => o.offerDiscountPaise + o.ownPriceDiscountPaise + o.manualDiscountPaise;
  const heading = (title: string, note: string) => [business, `${title} · ${text}`, `${note} ${generated()}`];

  tableSheet<Row>(
    book,
    "Discounted orders",
    heading("Discounts given", "Orders by required date that had an offer, a typed price or a one-off discount; cancelled ones are left out. The total counts confirmed orders only."),
    [
      { header: "Order no", width: 12, value: (o) => o.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (o) => o.requiredDate },
      { header: "Status", width: 18, value: (o) => STATUS[o.status as OrderStatus] },
      { header: "Customer", width: 24, value: (o) => o.customerName },
      { header: "Mobile", width: 13, value: (o) => o.phone },
      { header: "List value", width: 15, kind: "money", value: (o) => o.grossPaise, sum: true },
      { header: "Offers", width: 22, value: (o) => [...new Set(o.lines.map((l) => l.offerName).filter(Boolean))].join(", ") },
      { header: "Offer discount", width: 14, kind: "money", value: (o) => o.offerDiscountPaise, sum: true },
      { header: "Own prices below list", width: 14, kind: "money", value: (o) => o.ownPriceDiscountPaise, sum: true },
      { header: "One-off discount", width: 14, kind: "money", value: (o) => o.manualDiscountPaise, sum: true },
      { header: "Reason", width: 30, value: (o) => (o.manualDiscountPaise ? o.discountReason : "") },
      { header: "Given by", width: 16, value: (o) => givenBy.get(o.orderNo) ?? "" },
      { header: "Total discount", width: 14, kind: "money", value: given, sum: true },
      { header: "Off list", width: 9, kind: "percent", value: (o) => (o.grossPaise ? given(o) / o.grossPaise : 0) },
      { header: "Delivery fee", width: 13, kind: "money", value: (o) => o.deliveryFeePaise, sum: true },
      { header: "Total charged", width: 15, kind: "money", value: (o) => o.netPaise, sum: true },
      { header: "Booked by", width: 16, value: (o) => o.createdBy },
    ],
    rows,
    { totals: [{ label: "Total (confirmed)", only: CONFIRMED_ONLY }] },
  );
  onA3(book, "Discounted orders");

  const lines = rows.flatMap((o) => o.lines.filter((l) => l.offerId).map((line) => ({ order: o, line })));
  const offers = new Map<string, { name: string; orders: Set<string>; boxes: number; savedPaise: number }>();
  for (const { order, line } of lines) {
    if (order.status !== "confirmed") continue;
    const offer = offers.get(line.offerId!) ?? { name: "", orders: new Set<string>(), boxes: 0, savedPaise: 0 };
    offer.name = line.offerName ?? offer.name;
    offer.orders.add(order.id);
    offer.boxes += line.boxes;
    offer.savedPaise += lineSaving(line);
    offers.set(line.offerId!, offer);
  }
  tableSheet(
    book,
    "By offer",
    heading("Discounts by offer", "Confirmed orders, by required date."),
    [
      { header: "Offer", width: 34, value: (o) => o.name },
      { header: "Orders", width: 10, kind: "int", value: (o) => o.orders.size },
      { header: "Boxes", width: 10, kind: "int", value: (o) => o.boxes, sum: true },
      { header: "Saved", width: 18, kind: "money", value: (o) => o.savedPaise, sum: true },
    ],
    [...offers.values()].sort((a, z) => z.savedPaise - a.savedPaise || a.name.localeCompare(z.name)),
    { totals: [{ label: "Total" }] },
  );

  type Line = (typeof lines)[number];
  tableSheet<Line>(
    book,
    "Offer lines",
    heading("Order lines sold on an offer", "The total counts confirmed orders only."),
    [
      { header: "Order no", width: 12, value: (r) => r.order.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (r) => r.order.requiredDate },
      { header: "Status", width: 18, value: (r) => STATUS[r.order.status as OrderStatus] },
      { header: "Customer", width: 24, value: (r) => r.order.customerName },
      { header: "Offer", width: 24, value: (r) => r.line.offerName ?? "" },
      { header: "Item", width: 30, value: (r) => r.line.title },
      { header: "Boxes", width: 8, kind: "int", value: (r) => r.line.boxes, sum: true },
      { header: "List price per box", width: 15, kind: "money", value: (r) => bookedListPrice(r.line) },
      { header: "Price per box", width: 15, kind: "money", value: (r) => r.line.unitPricePaise },
      { header: "Saved", width: 15, kind: "money", value: (r) => lineSaving(r.line), sum: true },
    ],
    lines,
    { totals: [{ label: "Total (confirmed)", only: CONFIRMED_ONLY }] },
  );

  const away = await givenAway(parseRange(query));
  tableSheet(
    book,
    "Given free",
    heading("Given free", "Confirmed orders, by required date, at list price. None of it is counted as sales."),
    [
      { header: "Order no", width: 12, value: (r) => r.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (r) => r.date },
      { header: "Customer", width: 24, value: (r) => r.customerName },
      { header: "Items", width: 44, value: (r) => r.items },
      { header: "Boxes", width: 8, kind: "int", value: (r) => r.boxes, sum: true },
      { header: "List value", width: 15, kind: "money", value: (r) => r.listPaise, sum: true },
      { header: "Whole bill", width: 11, value: (r) => yes(r.whole) },
      { header: "Reason", width: 34, value: (r) => r.reason },
      { header: "Given by", width: 18, value: (r) => r.by },
    ],
    away.free,
    { totals: [{ label: "Total" }] },
  );
  tableSheet(
    book,
    "Own prices",
    heading("Sold at own prices", "Confirmed orders, by required date. Taken off is below zero where the price was raised."),
    [
      { header: "Order no", width: 12, value: (r) => r.orderNo },
      { header: "Required date", width: 14, kind: "date", value: (r) => r.date },
      { header: "Customer", width: 24, value: (r) => r.customerName },
      { header: "Item", width: 30, value: (r) => r.item },
      { header: "Boxes", width: 8, kind: "int", value: (r) => r.boxes, sum: true },
      { header: "List price per box", width: 15, kind: "money", value: (r) => r.listPaise },
      { header: "Price per box", width: 15, kind: "money", value: (r) => r.pricePaise },
      { header: "Taken off", width: 15, kind: "money", value: (r) => r.savedPaise, sum: true },
      { header: "Set by", width: 18, value: (r) => r.by },
    ],
    away.ownPrices,
    { totals: [{ label: "Total" }] },
  );

  return { suffix, rows: rows.length };
}

/* ---------------------------------------------------------------- the audit trail */

/** The most `listAudit` answers at a time. */
const AUDIT_PAGE = 1000;

/** A busy period is read in halves until every entry is in; `cut` names the days that alone hold more than a page. */
async function auditEntries(range: ReportQuery, filter: { module?: AuditModule; recordId?: string }, keep: (entry: AuditEntry) => boolean) {
  const entries: AuditEntry[] = [];
  const cut: string[] = [];
  const read = async (span: ReportQuery): Promise<void> => {
    const page = await listAudit({ ...filter, ...span, limit: AUDIT_PAGE });
    if (page.more && span.from < span.to) {
      const middle = addDays(span.from, Math.floor(daysIn(span) / 2) - 1);
      // The newer half first, so the list stays newest first.
      await read({ from: addDays(middle, 1), to: span.to });
      await read({ from: span.from, to: middle });
      return;
    }
    if (page.more) cut.push(span.from);
    entries.push(...page.entries.filter(keep));
    limited(entries);
  };
  await read(range);
  return { entries, cut };
}

/** Excel holds 32,767 characters in a cell. */
const changesText = (entry: AuditEntry) =>
  entry.changes
    .map((c) => `${c.field}: ${c.from ? `${c.from} → ` : ""}${c.to || "(removed)"}`)
    .join("\n")
    .slice(0, 32_000);

/** Takes the screen's own filters: `module`, `recordId`, `search`, `from`, `to`. Without dates it is everything, as on screen. */
async function auditBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const from = query.from ? parseDate(query.from, "from") : "";
  const to = query.to ? parseDate(query.to, "to") : todayIso();
  const range = { from: from || "2000-01-01", to };
  if (range.from > range.to) throw invalid("The start date is after the end date", { to: "Choose a later date" });
  const periodText = from ? `${formatDay(from)} to ${formatDay(to)}` : `Everything up to ${formatDay(to)}`;
  const module = AUDIT_MODULES.find((m) => m === query.module);
  if (query.module && !module) throw invalid("Choose a section", { module: "Choose a section" });
  const recordId = query.recordId ? resolveId(query.recordId) : null;
  if (query.recordId && !recordId) throw invalid("That record is not known", { recordId: "Unknown" });
  const needle = (query.search ?? "").trim().toLowerCase();
  const matches = (e: AuditEntry) => !needle || [e.label, e.action, e.by, ...e.changes.flatMap((c) => [c.field, c.from, c.to])].some((text) => text.toLowerCase().includes(needle));
  const { entries, cut } = await auditEntries(range, { ...(module ? { module } : {}), ...(recordId ? { recordId } : {}) }, matches);

  const about = [module ? AUDIT_MODULE_LABELS[module] : "Every section", needle ? `matching "${query.search!.trim()}"` : ""].filter(Boolean).join(", ");
  const heading = (title: string) => {
    const lines = [business, `${title} · ${periodText}`, `${about}. Newest first. ${generated()}`];
    if (cut.length) lines.push(`NOT COMPLETE: only the newest ${AUDIT_PAGE.toLocaleString("en-IN")} entries of ${cut.map((d) => formatDay(d)).join(", ")} are included.`);
    return lines;
  };

  tableSheet<AuditEntry>(
    book,
    "Audit trail",
    heading("Audit trail"),
    [
      { header: "When", width: 21, kind: "datetime", value: (e) => e.at },
      { header: "Who", width: 20, value: (e) => e.by },
      { header: "Section", width: 12, value: (e) => AUDIT_MODULE_LABELS[e.module] ?? e.module },
      { header: "Record", width: 24, value: (e) => e.label },
      { header: "Action", width: 40, value: (e) => e.action },
      { header: "Changes", width: 70, value: changesText },
    ],
    entries,
  );
  onA3(book, "Audit trail");

  const tally = (values: string[]) => {
    const counted = new Map<string, number>();
    for (const value of values) counted.set(value, (counted.get(value) ?? 0) + 1);
    return [...counted].map(([name, count]) => ({ name, count })).sort((a, z) => z.count - a.count || a.name.localeCompare(z.name));
  };
  const page = startSheet(book, "Summary", heading("Audit summary"), [30, 14]);
  const block = (title: string, rows: { name: string; count: number }[]) =>
    writeTable(
      page,
      [
        { header: title, width: 30, value: (g: { name: string; count: number }) => g.name },
        { header: "Entries", width: 14, kind: "int", value: (g: { name: string; count: number }) => g.count, sum: true },
      ],
      rows,
      { totals: [{ label: "Total" }] },
    );
  const first = block("Section", tally(entries.map((e) => AUDIT_MODULE_LABELS[e.module] ?? e.module)));
  block("Who", tally(entries.map((e) => e.by)));
  finishSheet(page, first, false);

  return { suffix: `${from || "all"}_to_${to}`, rows: entries.length };
}

const BUILDERS: Record<ExportKind, (doc: Doc, query: Record<string, string>) => Promise<Built>> = {
  sales: salesBook,
  orders: ordersBook,
  items: itemsBook,
  payments: paymentsBook,
  invoices: invoicesBook,
  customers: customersBook,
  production: productionBook,
  collections: collectionsBook,
  dues: duesBook,
  discounts: discountsBook,
  audit: auditBook,
  purchases: purchasesBook,
  stock: stockValueBook,
  batches: batchesBook,
  gst: gstBook,
  advance: advanceBook,
  packs: packsBook,
  monthly: monthlyBook,
  platforms: platformsBook,
  creditnotes: creditNotesBook,
  debitnotes: debitNotesBook,
  daybook: dayBookBook,
  statement: statementBook,
  trialbalance: trialBalanceBook,
  profitloss: profitLossBook,
  balancesheet: balanceSheetBook,
  partydues: partyDuesBook,
};

export async function buildExport(kind: ExportKind, query: Record<string, string>): Promise<ExportFile> {
  const settings = await getSettings();
  const book = new ExcelJS.Workbook();
  book.creator = settings.businessName;
  book.created = new Date();
  const { suffix, rows } = await BUILDERS[kind]({ book, business: settings.businessName, gstin: settings.gstin }, query);
  const bytes = await book.xlsx.writeBuffer();
  return { fileName: `Hetals-${kind}-${suffix}.xlsx`, base64: Buffer.from(bytes).toString("base64"), rows };
}
