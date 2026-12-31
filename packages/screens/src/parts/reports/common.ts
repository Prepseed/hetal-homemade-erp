/** Names, colours and links the dashboard and the report tabs share. A thing keeps its colour wherever it is drawn. */
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, REPORT_MAX_DAYS, addDays, type BoughtGroup, type Fulfilment, type OrderSource, type PaymentMethod, type ReportQuery, type UnitKind } from "@hetal/core";
import type { ChartTableData, ChartTone } from "@hetal/ui";
import { plural, type Unit } from "../period";

export const REPORT_TABS = [
  { key: "overview", label: "Overview" },
  { key: "advance", label: "Advances" },
  { key: "income", label: "Income" },
  { key: "platforms", label: "Platforms" },
  { key: "items", label: "Items" },
  { key: "packs", label: "Pack sizes" },
  { key: "customers", label: "Customers" },
  { key: "discounts", label: "Discounts" },
  { key: "dues", label: "Dues" },
  { key: "purchases", label: "Purchases" },
  { key: "monthly", label: "Month-wise" },
  { key: "stock", label: "Stock" },
  { key: "production", label: "Production" },
  { key: "gst", label: "GST" },
] as const;
export type ReportTab = (typeof REPORT_TABS)[number]["key"];

export const reportHref = (tab: ReportTab, range?: ReportQuery) => `/reports?tab=${tab}${range ? `&from=${range.from}&to=${range.to}` : ""}`;

export const SOURCE_LABELS: Record<OrderSource, string> = { counter: "Counter", phone: "Phone", whatsapp: "WhatsApp", online: "Online", swiggy: "Swiggy", zomato: "Zomato" };
export const SOURCE_TONES: Record<OrderSource, ChartTone> = { counter: "primary", phone: "series-2", whatsapp: "series-3", online: "series-4", swiggy: "series-5", zomato: "neutral" };
export const FULFILMENT_LABELS: Record<Fulfilment, string> = { pickup: "Pickup", delivery: "Delivery" };
export const FULFILMENT_TONES: Record<Fulfilment, ChartTone> = { pickup: "primary", delivery: "series-2" };
export const METHOD_TONES: Record<PaymentMethod, ChartTone> = { cash: "primary", card: "series-2", paytm: "series-3", upi: "series-4", cheque: "series-5", bank: "neutral", swiggy: "neutral", zomato: "neutral" };

/** The ways of paying worth a place on screen: the four usual ones, and any other that took money. */
export const methodsShown = (used: (method: PaymentMethod) => number) => PAYMENT_METHODS.filter((m) => ["cash", "card", "paytm", "upi"].includes(m) || used(m) !== 0);

export const count = (n: number) => n.toLocaleString("en-IN");
export const share = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

/** Raw materials, packaging and finished goods: the same colour in every chart of the stock reports. */
export const SECTION_TONES: Record<BoughtGroup, ChartTone> = { raw: "primary", packaging: "series-2", finished: "series-3" };

/** What a rate is for: "₹420/kg", "₹4.50/pc". */
export const PER: Record<UnitKind, string> = { weight: "kg", volume: "L", count: "pc" };

export const itemHref = (kind: "product" | "box", ref: string) => (kind === "box" ? `/catalogue/box/${ref}` : `/catalogue/${ref}`);

/** Money received by method, always in the same order and colours. */
export const methodSegments = (rows: readonly { key: PaymentMethod; amountPaise: number; count: number }[]) =>
  methodsShown((method) => rows.find((row) => row.key === method)?.amountPaise ?? 0).map((key) => {
    const found = rows.find((row) => row.key === key);
    return { key, label: PAYMENT_METHOD_LABELS[key], value: found?.amountPaise ?? 0, detail: plural(found?.count ?? 0, "payment"), tone: METHOD_TONES[key] };
  });

export const UNIT_HEADER: Record<Unit, string> = { day: "Date", week: "Week", month: "Month" };

/** Every date of the range in order, so a chart never skips a quiet day. */
export function fillDays<T extends { date: string }>(range: ReportQuery, rows: readonly T[], empty: (date: string) => T): T[] {
  const found = new Map(rows.map((row) => [row.date, row]));
  const days: T[] = [];
  for (let date = range.from; date <= range.to && days.length <= REPORT_MAX_DAYS; date = addDays(date, 1)) days.push(found.get(date) ?? empty(date));
  return days;
}

/** The table twin of a chart: a name column, then one column of figures for each `[key, header, value]`. */
export function chartTable<T>(header: string, rows: readonly T[], name: (row: T) => { key: string; name: string }, columns: [string, string, (row: T) => string | number][]): ChartTableData {
  return {
    columns: [{ key: "name", header }, ...columns.map(([key, label]) => ({ key, header: label, numeric: true }))],
    rows: rows.map((row) => {
      const who = name(row);
      return { key: who.key, cells: { name: who.name, ...Object.fromEntries(columns.map(([key, , value]) => [key, value(row)])) } };
    }),
  };
}
