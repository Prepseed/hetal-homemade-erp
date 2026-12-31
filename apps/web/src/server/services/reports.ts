/**
 * Sales and income for a period: the contract is `@hetal/core/reports`. The dashboard charts, the money report and the
 * workbooks all come from `analyse`, so a number on screen and the same number in Excel cannot disagree.
 */
import {
  CREDIT_NOTE,
  FULFILMENTS,
  ORDER_SOURCES,
  ORDER_STATUSES,
  PAYMENT_CHANNELS,
  PAYMENT_METHODS,
  emptyMethodTotals,
  CATEGORIES,
  REPORT_MAX_DAYS,
  WALK_IN_NAME,
  WALK_IN_PHONE,
  addDays,
  bookedListPrice,
  isoDate,
  ownPriceSaving,
  todayIso,
  totalBoxes,
  type Category,
  type CollectionRow,
  type DueRow,
  type MoneyReport,
  type PricedLine,
  type ReportQuery,
  type ReportSummary,
} from "@hetal/core";
import { and, asc, between, count, eq, gte, isNull, lt, ne, or } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { invoices, orderEvents, orders, payments, salesReturns } from "../db/schema";
import { invalid } from "../http/errors";
import { creditedByOrder, salesReturnsByDate } from "./returnTotals";
import { getCatalogue } from "./catalogue";
import { listCollections, listDues } from "./collections";
import { endOfDay, startOfDay } from "./util";

export function parseDate(value: string | undefined, field = "date"): string {
  const parsed = isoDate.safeParse(value);
  // The pattern alone lets 2026-02-30 through, which the database would answer with a server error.
  const time = parsed.success ? Date.parse(`${parsed.data}T00:00:00Z`) : NaN;
  if (!parsed.success || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== parsed.data || parsed.data < "2000-01-01") {
    throw invalid("Choose a date", { [field]: "Choose a date" });
  }
  return parsed.data;
}

export const daysIn = ({ from, to }: ReportQuery) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Every date of the period, in order. */
export const eachDate = (range: ReportQuery) => Array.from({ length: daysIn(range) }, (_, i) => addDays(range.from, i));

export function parseRange(query: Record<string, string>): ReportQuery {
  const range = { from: parseDate(query.from, "from"), to: parseDate(query.to, "to") };
  if (range.from > range.to) throw invalid("The start date is after the end date", { to: "Choose a later date" });
  if (daysIn(range) > REPORT_MAX_DAYS) throw invalid(`Choose a period of at most ${REPORT_MAX_DAYS} days`, { to: "The period is too long" });
  return range;
}

/** The same number of days immediately before. */
export const previousRange = (range: ReportQuery): ReportQuery => ({ from: addDays(range.from, -daysIn(range)), to: addDays(range.from, -1) });

/* India is five and a half hours ahead of UTC all year round, so the clock there is plain arithmetic. */
const inIndia = (at: string | Date) => new Date(new Date(at).getTime() + 5.5 * 3_600_000);
export const indiaDay = (at: string | Date) => inIndia(at).toISOString().slice(0, 10);
export const indiaHour = (at: string | Date) => inIndia(at).getUTCHours();

/** The hour an order is needed: "17:00", or older free text such as "5 pm". Null when it cannot be told. */
function hourNeeded(time: string): number | null {
  const found = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?(m)?/i.exec(time);
  if (!found) return null;
  const half = found[4] ? found[3]?.toLowerCase() : undefined;
  if (!half && found[2] === undefined) return null;
  const hour = half ? (Number(found[1]) % 12) + (half === "p" ? 12 : 0) : Number(found[1]);
  return hour <= 23 ? hour : null;
}

/* Amounts are encrypted in the database, so every money total is added up here. */
const sumOf = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

/** Splits a line's value over its sweets so that the parts add back to exactly the line. */
function split(total: number, weights: number[]): number[] {
  const whole = weights.reduce((a, b) => a + b, 0);
  let running = 0;
  let given = 0;
  return weights.map((weight) => {
    running += weight;
    const upTo = whole ? Math.round((total * running) / whole) : 0;
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/* ---------------------------------------------------------------- what an order was charged */

/** What an offer took off a line. A line no offer touched counts nothing, even if a substitution changed its list price. */
export const lineSaving = (line: PricedLine) => (line.offerId ? Math.max(0, bookedListPrice(line) - line.unitPricePaise) * line.boxes : 0);

export const offerSaved = (lines: readonly PricedLine[]) => sumOf(lines, lineSaving);

/** The order's one-off discount, spread over its lines by value so that item figures add up to what was charged. */
export function discountShares(lines: readonly PricedLine[], discountPaise: number | null): number[] {
  const values = lines.map((l) => l.unitPricePaise * l.boxes);
  return split(Math.min(Math.max(discountPaise ?? 0, 0), sumOf(values, (v) => v)), values);
}

/**
 * What was given free is not a sale: free lines are left out of the sales figures, and so is an order with nothing
 * charged on it. Stock, the kitchen and the report of what was given free still see them.
 */
export function soldOnly<T extends { lines: PricedLine[]; boxes: number }>(rows: readonly T[]): T[] {
  return rows.flatMap((o) => {
    if (!o.lines.some((l) => l.complimentary)) return [o];
    const lines = o.lines.filter((l) => !l.complimentary);
    return lines.length ? [{ ...o, lines, boxes: totalBoxes(lines) }] : [];
  });
}

/** `gross - offer - own price - manual + delivery fee = net`. */
export interface Pricing {
  /** List value of the items. */
  grossPaise: number;
  offerDiscountPaise: number;
  /** What typed prices took off the list value; below zero when they added to it. */
  ownPriceDiscountPaise: number;
  manualDiscountPaise: number;
  deliveryFeePaise: number;
  /** What was charged. */
  netPaise: number;
}

export function pricingOf(o: { lines: PricedLine[]; itemsTotalPaise: number; discountPaise: number | null; deliveryFeePaise: number; totalPaise: number }): Pricing {
  const offer = offerSaved(o.lines);
  const own = ownPriceSaving(o.lines);
  return { grossPaise: o.itemsTotalPaise + offer + own, offerDiscountPaise: offer, ownPriceDiscountPaise: own, manualDiscountPaise: o.discountPaise ?? 0, deliveryFeePaise: o.deliveryFeePaise, netPaise: o.totalPaise };
}

const noPricing = (): Pricing => ({ grossPaise: 0, offerDiscountPaise: 0, ownPriceDiscountPaise: 0, manualDiscountPaise: 0, deliveryFeePaise: 0, netPaise: 0 });

function addPricing(into: Pricing, from: Pricing): void {
  into.grossPaise += from.grossPaise;
  into.offerDiscountPaise += from.offerDiscountPaise;
  into.ownPriceDiscountPaise += from.ownPriceDiscountPaise;
  into.manualDiscountPaise += from.manualDiscountPaise;
  into.deliveryFeePaise += from.deliveryFeePaise;
  into.netPaise += from.netPaise;
}

/* ---------------------------------------------------------------- the analysis */

export interface ProductSales {
  productId: string;
  name: string;
  category: Category;
  plainBoxes: number;
  weightGrams: number;
  pieces: number;
  /** After offers and discounts, its share of mixed and special boxes included. */
  valuePaise: number;
  discountPaise: number;
}

export interface CustomerSales {
  customerId: string;
  name: string;
  /** The one customer every unnamed counter sale is filed under. */
  walkIn: boolean;
  orders: number;
  boxes: number;
  valuePaise: number;
  collectedPaise: number;
  outstandingPaise: number;
  discountPaise: number;
}

export interface Analysis {
  summary: ReportSummary;
  /** Every sweet and customer of the period, best first: the summary only carries the top ten. */
  products: ProductSales[];
  customers: CustomerSales[];
  /** Sweets and special boxes side by side. A special box's money is on the box, so the values add up to the items sold. */
  items: MoneyReport["items"];
  offers: MoneyReport["offers"];
  pricing: Pricing;
  /** Every date of the period. */
  pricingDaily: (Pricing & { date: string })[];
  /** Hours 0–23, by the time orders are needed. An order with no time is in none of them. */
  hourly: { hour: number; orders: number; salesPaise: number }[];
}

const within = ({ from, to }: ReportQuery) => between(orders.requiredDate, from, to);

/** A counter bill still held, or thrown away, is not an order: it counts only once it is billed. */
export const notHeldBill = () => or(ne(orders.channel, "pos"), eq(orders.status, "confirmed"));

export async function analyse(range: ReportQuery): Promise<Analysis> {
  const before = previousRange(range);
  const confirmed = eq(orders.status, "confirmed");

  const [booked, bookedEarlier, statuses, received, checks, catalogue] = await Promise.all([
    // Only the columns needed.
    db()
      .select({
        id: orders.id,
        source: orders.source,
        fulfilment: orders.fulfilment,
        requiredDate: orders.requiredDate,
        requiredTime: orders.requiredTime,
        customerId: orders.customerId,
        customerName: orders.customerName,
        phone: orders.phone,
        channel: orders.channel,
        handoverAt: orders.handoverAt,
        createdAt: orders.createdAt,
        lines: orders.lines,
        boxes: orders.boxes,
        itemsTotalPaise: orders.itemsTotalPaise,
        discountPaise: orders.discountPaise,
        deliveryFeePaise: orders.deliveryFeePaise,
        totalPaise: orders.totalPaise,
        paidPaise: orders.paidPaise,
        isLate: orders.isLate,
        revision: orders.revision,
      })
      .from(orders)
      .where(and(within(range), confirmed))
      .orderBy(asc(orders.requiredDate), asc(orders.createdAt)),
    db()
      .select({ id: orders.id, lines: orders.lines, boxes: orders.boxes, totalPaise: orders.totalPaise, paidPaise: orders.paidPaise })
      .from(orders)
      .where(and(within(before), confirmed)),
    db().select({ key: orders.status, orders: count() }).from(orders).where(and(within(range), notHeldBill())).groupBy(orders.status),
    db()
      .select({ key: payments.method, amountPaise: payments.amountPaise })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .where(and(within(range), confirmed, ne(payments.method, CREDIT_NOTE))),
    db()
      .select({ id: orderEvents.id })
      .from(orderEvents)
      .innerJoin(orders, eq(orders.id, orderEvents.orderId))
      .where(and(within(range), eq(orderEvents.type, "check_failed"))),
    getCatalogue(),
  ]);
  const [sales, earlier] = [soldOnly(booked), soldOnly(bookedEarlier)];

  const [returned, returnedEarlier] = await Promise.all([salesReturnsByDate(range.from, range.to), salesReturnsByDate(before.from, before.to)]);
  const added = (byDate: Map<string, number>) => sumOf([...byDate.values()], (paise) => paise);

  // Collected is money: what credit notes took off is not.
  const credited = await creditedByOrder();
  const collected = (o: { id: string; paidPaise: number }) => o.paidPaise - (credited.get(o.id) ?? 0);

  const dates = eachDate(range);
  const daily = new Map(dates.map((date) => [date, { date, orders: 0, boxes: 0, valuePaise: 0, returnedPaise: returned.get(date) ?? 0, pickup: 0, delivery: 0 }]));
  const pricingDaily = new Map(dates.map((date) => [date, { date, ...noPricing() }]));
  const pricing = noPricing();
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, salesPaise: 0 }));
  const bySource = new Map(ORDER_SOURCES.map((key) => [key as string, { key, orders: 0, valuePaise: 0 }]));
  const byFulfilment = new Map(FULFILMENTS.map((key) => [key as string, { key, orders: 0, valuePaise: 0 }]));
  const weekdays = Array.from({ length: 7 }, (_, weekday) => ({ weekday, orders: 0, boxes: 0 }));
  const packs = new Map((["250", "300", "500", "1000", "each", "mixed", "special", "loose"] as const).map((key) => [key as string, { key, boxes: 0 }]));
  const byCategory = new Map(CATEGORIES.map((key) => [key, { key, boxes: 0, weightGrams: 0, pieces: 0, valuePaise: 0 }]));
  const catalogued = new Map(catalogue.products.map((p) => [p.id, p]));
  const boxNames = new Map(catalogue.boxTypes.map((b) => [b.id, b.name]));
  /** `ownPaise` is the sweet's money outside special boxes. */
  const products = new Map<string, ProductSales & { ownPaise: number }>();
  const specials = new Map<string, { boxTypeId: string; name: string; boxes: number; pieces: number; valuePaise: number }>();
  const offers = new Map<string, { offerId: string; name: string; orders: Set<number>; boxes: number; savedPaise: number }>();
  const customers = new Map<string, CustomerSales>();
  const totals = { orders: sales.length, boxes: 0, valuePaise: 0, collectedPaise: 0, outstandingPaise: 0, lateOrders: 0, amendedOrders: 0, counterOrders: 0, counterPaise: 0 };

  const product = (productId: string) => {
    let found = products.get(productId);
    if (!found) {
      const p = catalogued.get(productId);
      found = { productId, name: p?.name ?? "Unknown sweet", category: p?.category ?? "other", plainBoxes: 0, weightGrams: 0, pieces: 0, valuePaise: 0, discountPaise: 0, ownPaise: 0 };
      products.set(productId, found);
    }
    return found;
  };

  /** `value` is what the line was charged after every discount; `discount` is what came off it. */
  const sell = (line: PricedLine, value: number, discount: number) => {
    const pack = packs.get(line.kind === "single" ? (line.packGrams === 0 ? "each" : String(line.packGrams)) : line.kind);
    if (pack) pack.boxes += line.boxes;

    // Loose sales are by weight only: they add to a sweet's weight and money, not to its boxes.
    const parts =
      line.kind === "single" || line.kind === "loose"
        ? line.productId
          ? [{ productId: line.productId, share: 1, grams: ((line.kind === "loose" ? line.grams : line.packGrams) ?? 0) * line.boxes, pieces: 0, plain: line.kind === "single" ? line.boxes : 0 }]
          : []
        : line.varieties.map((v) => ({
            productId: v.productId,
            share: line.kind === "special" ? (v.pieces ?? 0) : 1,
            grams: line.kind === "mixed" ? ((line.packGrams ?? 0) / line.varieties.length) * line.boxes : 0,
            pieces: line.kind === "special" ? (v.pieces ?? 0) * line.boxes : 0,
            plain: 0,
          }));
    const shares = parts.map((part) => part.share);
    const values = split(value, shares);
    const discounts = split(discount, shares);

    parts.forEach((part, i) => {
      const sweet = product(part.productId);
      const category = byCategory.get(sweet.category) ?? byCategory.get("other")!;
      for (const into of [sweet, category]) {
        into.weightGrams += part.grams;
        into.pieces += part.pieces;
        into.valuePaise += values[i]!;
      }
      sweet.plainBoxes += part.plain;
      sweet.discountPaise += discounts[i]!;
      if (line.kind !== "special") sweet.ownPaise += values[i]!;
      category.boxes += part.plain;
    });

    if (line.kind === "special" && line.boxTypeId) {
      const box = specials.get(line.boxTypeId) ?? { boxTypeId: line.boxTypeId, name: boxNames.get(line.boxTypeId) ?? line.title, boxes: 0, pieces: 0, valuePaise: 0 };
      box.boxes += line.boxes;
      box.pieces += sumOf(parts, (part) => part.pieces);
      box.valuePaise += value;
      specials.set(line.boxTypeId, box);
    }
  };

  sales.forEach((o, index) => {
    const outstanding = Math.max(0, o.totalPaise - o.paidPaise);
    const charge = pricingOf(o);
    totals.boxes += o.boxes;
    totals.valuePaise += o.totalPaise;
    totals.collectedPaise += collected(o);
    totals.outstandingPaise += outstanding;
    if (o.isLate) totals.lateOrders++;
    if (o.revision > 1) totals.amendedOrders++;
    addPricing(pricing, charge);
    addPricing(pricingDaily.get(o.requiredDate)!, charge);

    const day = daily.get(o.requiredDate)!;
    day.orders++;
    day.boxes += o.boxes;
    day.valuePaise += o.totalPaise;
    day[o.fulfilment === "delivery" ? "delivery" : "pickup"]++;

    const counter = o.channel === "pos";
    if (counter) {
      totals.counterOrders++;
      totals.counterPaise += o.totalPaise;
    }

    // A counter bill has no time asked for: it was needed when it was sold.
    const hour = hourNeeded(o.requiredTime) ?? (counter ? indiaHour(o.handoverAt ?? o.createdAt) : null);
    if (hour !== null) {
      hourly[hour]!.orders++;
      hourly[hour]!.salesPaise += o.totalPaise;
    }

    for (const group of [bySource.get(o.source), byFulfilment.get(o.fulfilment)]) {
      if (!group) continue;
      group.orders++;
      group.valuePaise += o.totalPaise;
    }

    const weekday = weekdays[new Date(`${o.requiredDate}T00:00:00Z`).getUTCDay()]!;
    weekday.orders++;
    weekday.boxes += o.boxes;

    const customer = customers.get(o.customerId) ?? { customerId: o.customerId, name: "", walkIn: o.phone === WALK_IN_PHONE, orders: 0, boxes: 0, valuePaise: 0, collectedPaise: 0, outstandingPaise: 0, discountPaise: 0 };
    customer.name = customer.walkIn ? WALK_IN_NAME : o.customerName;
    customer.orders++;
    customer.boxes += o.boxes;
    customer.valuePaise += o.totalPaise;
    customer.collectedPaise += collected(o);
    customer.outstandingPaise += outstanding;
    customer.discountPaise += charge.offerDiscountPaise + charge.manualDiscountPaise;
    customers.set(o.customerId, customer);

    const off = discountShares(o.lines, o.discountPaise);
    o.lines.forEach((line, i) => {
      const saved = lineSaving(line);
      sell(line, line.unitPricePaise * line.boxes - off[i]!, saved + off[i]!);
      if (!line.offerId) return;
      const offer = offers.get(line.offerId) ?? { offerId: line.offerId, name: "", orders: new Set<number>(), boxes: 0, savedPaise: 0 };
      offer.name = line.offerName ?? offer.name;
      offer.orders.add(index);
      offer.boxes += line.boxes;
      offer.savedPaise += saved;
      offers.set(line.offerId, offer);
    });
  });

  const bestProducts = [...products.values()].sort((a, b) => b.weightGrams - a.weightGrams || b.pieces - a.pieces || a.name.localeCompare(b.name));
  const bestCustomers = [...customers.values()].sort((a, b) => b.valuePaise - a.valuePaise || b.orders - a.orders || a.name.localeCompare(b.name));
  const statusCount = new Map(statuses.map((s) => [s.key, s.orders]));

  const items: MoneyReport["items"] = [
    ...[...products.values()].map((p) => ({
      key: `product:${p.productId}`,
      ref: encryptId(p.productId),
      kind: "product" as const,
      name: p.name,
      category: p.category,
      boxes: p.plainBoxes,
      weightGrams: p.weightGrams,
      pieces: p.pieces,
      valuePaise: p.ownPaise,
    })),
    ...[...specials.values()].map((b) => ({
      key: `box:${b.boxTypeId}`,
      ref: encryptId(b.boxTypeId),
      kind: "box" as const,
      name: b.name,
      category: null,
      boxes: b.boxes,
      weightGrams: 0,
      pieces: b.pieces,
      valuePaise: b.valuePaise,
    })),
  ].sort((a, b) => b.valuePaise - a.valuePaise || b.weightGrams - a.weightGrams || b.pieces - a.pieces || a.name.localeCompare(b.name));

  const summary: ReportSummary = {
    from: range.from,
    to: range.to,
    totals: {
      ...totals,
      returnedPaise: added(returned),
      averageOrderPaise: totals.orders ? Math.round(totals.valuePaise / totals.orders) : 0,
      cancelledOrders: statusCount.get("cancelled") ?? 0,
      // Event texts are encrypted, so the database cannot filter them. The wording is written by the "check" action.
      failedChecks: checks.length,
    },
    previous: {
      orders: earlier.length,
      boxes: sumOf(earlier, (o) => o.boxes),
      valuePaise: sumOf(earlier, (o) => o.totalPaise),
      returnedPaise: added(returnedEarlier),
      collectedPaise: sumOf(earlier, collected),
    },
    daily: [...daily.values()],
    bySource: [...bySource.values()],
    byFulfilment: [...byFulfilment.values()],
    byStatus: ORDER_STATUSES.map((key) => ({ key, orders: statusCount.get(key) ?? 0 })),
    byPaymentMethod: PAYMENT_METHODS.map((key) => {
      const found = received.filter((p) => p.key === key);
      return { key, amountPaise: sumOf(found, (p) => p.amountPaise), count: found.length };
    }),
    byCategory: [...byCategory.values()].filter((c) => c.weightGrams || c.pieces || c.valuePaise),
    topProducts: bestProducts.slice(0, 10).map(({ productId, name, category, weightGrams, pieces }) => ({ productId, name, category, weightGrams, pieces })),
    packSizes: [...packs.values()],
    topCustomers: bestCustomers.filter((c) => !c.walkIn).slice(0, 10).map(({ customerId, name, orders, valuePaise }) => ({ customerId, name, orders, valuePaise })),
    weekdays,
  };

  return {
    summary,
    products: bestProducts.map(({ ownPaise: _, ...p }) => p),
    customers: bestCustomers,
    items,
    offers: [...offers.values()].map(({ orders, ...o }) => ({ ...o, orders: orders.size })).sort((a, b) => b.savedPaise - a.savedPaise || a.name.localeCompare(b.name)),
    pricing,
    pricingDaily: [...pricingDaily.values()],
    hourly,
  };
}

export async function salesReport(range: ReportQuery): Promise<ReportSummary> {
  return (await analyse(range)).summary;
}

/* ---------------------------------------------------------------- money received, tax and dues */

/** Money received in a period, by the day it was taken. */
export function incomeOf(rows: readonly CollectionRow[], range: ReportQuery): MoneyReport["income"] {
  const daily = new Map(eachDate(range).map((date) => [date, { date, ...emptyMethodTotals(), totalPaise: 0 }]));
  const byMethod = new Map(PAYMENT_METHODS.map((key) => [key, { key, amountPaise: 0, count: 0 }]));
  const byChannel = new Map(PAYMENT_CHANNELS.map((key) => [key, { key, amountPaise: 0, count: 0 }]));
  const totals = { receivedPaise: 0, count: 0 };
  for (const p of rows) {
    const day = daily.get(indiaDay(p.at));
    if (!day) continue;
    day[`${p.method}Paise`] += p.amountPaise;
    day.totalPaise += p.amountPaise;
    totals.receivedPaise += p.amountPaise;
    totals.count++;
    for (const group of [byMethod.get(p.method), byChannel.get(p.channel)]) {
      if (!group) continue;
      group.amountPaise += p.amountPaise;
      group.count++;
    }
  }
  return { ...totals, byMethod: [...byMethod.values()], byChannel: [...byChannel.values()], daily: [...daily.values()] };
}

/** Bills dated in the period (the invoice's own date, as a GST return goes). Voided ones are left out. */
async function gstOf(range: ReportQuery): Promise<MoneyReport["gst"]> {
  const rows = await db()
    .select({ at: invoices.createdAt, totalPaise: invoices.totalPaise, taxPaise: invoices.taxPaise })
    .from(invoices)
    .where(and(gte(invoices.createdAt, startOfDay(range.from)), lt(invoices.createdAt, endOfDay(range.to)), isNull(invoices.voidedAt)));
  // Credit notes dated in the period come off its taxable value and tax.
  const notes = await db()
    .select({ date: salesReturns.date, totalPaise: salesReturns.totalPaise, taxPaise: salesReturns.taxPaise })
    .from(salesReturns)
    .where(between(salesReturns.date, range.from, range.to));
  const daily = new Map(eachDate(range).map((date) => [date, { date, invoices: 0, taxablePaise: 0, taxPaise: 0, totalPaise: 0 }]));
  const totals = { invoices: 0, taxablePaise: 0, taxPaise: 0, totalPaise: 0 };
  for (const bill of rows) {
    for (const into of [totals, daily.get(indiaDay(bill.at))!]) {
      into.invoices++;
      into.taxablePaise += bill.totalPaise - bill.taxPaise;
      into.taxPaise += bill.taxPaise;
      into.totalPaise += bill.totalPaise;
    }
  }
  for (const note of notes) {
    for (const into of [totals, daily.get(note.date)!]) {
      into.taxablePaise -= note.totalPaise - note.taxPaise;
      into.taxPaise -= note.taxPaise;
      into.totalPaise -= note.totalPaise;
    }
  }
  return { ...totals, daily: [...daily.values()] };
}

export type DueBucket = MoneyReport["dues"]["buckets"][number]["key"];

export const DUE_BUCKET_LABELS: Record<DueBucket, string> = { not_due: "Not yet due", "0-7": "0 to 7 days", "8-30": "8 to 30 days", "30+": "Over 30 days" };

/** By days since the date the order was needed. */
export function dueBucket(requiredDate: string, today: string = todayIso()): DueBucket {
  if (requiredDate > today) return "not_due";
  const age = daysIn({ from: requiredDate, to: today }) - 1;
  return age <= 7 ? "0-7" : age <= 30 ? "8-30" : "30+";
}

export function ageing(rows: readonly DueRow[], today: string = todayIso()): MoneyReport["dues"]["buckets"] {
  const buckets = new Map((Object.keys(DUE_BUCKET_LABELS) as DueBucket[]).map((key) => [key, { key, amountPaise: 0, orders: 0 }]));
  for (const due of rows) {
    const bucket = buckets.get(dueBucket(due.requiredDate, today))!;
    bucket.amountPaise += due.duePaise;
    bucket.orders++;
  }
  return [...buckets.values()];
}

export async function moneyReport(range: ReportQuery): Promise<MoneyReport> {
  const [analysis, received, gst, unpaid] = await Promise.all([analyse(range), listCollections(range), gstOf(range), listDues()]);
  return {
    from: range.from,
    to: range.to,
    income: incomeOf(received, range),
    sales: {
      orders: analysis.summary.totals.orders,
      ...analysis.pricing,
      returnedPaise: analysis.summary.totals.returnedPaise,
      // Both lists hold every date of the period, in order.
      daily: analysis.pricingDaily.map((d, i) => ({ date: d.date, grossPaise: d.grossPaise, discountPaise: d.offerDiscountPaise + d.manualDiscountPaise, netPaise: d.netPaise, returnedPaise: analysis.summary.daily[i]!.returnedPaise })),
    },
    gst,
    dues: { totalPaise: sumOf(unpaid, (d) => d.duePaise), buckets: ageing(unpaid), rows: unpaid },
    offers: analysis.offers,
    items: analysis.items,
    customers: analysis.customers.map((c) => ({
      customerId: c.customerId,
      ref: encryptId(c.customerId),
      name: c.name,
      walkIn: c.walkIn,
      orders: c.orders,
      boxes: c.boxes,
      valuePaise: c.valuePaise,
      paidPaise: c.collectedPaise,
      duePaise: c.outstandingPaise,
    })),
  };
}
