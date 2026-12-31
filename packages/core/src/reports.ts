/**
 * Reports and exports: what the server calculates and both apps draw. Money is integer paise, weight is grams.
 * Figures are by REQUIRED date. Unless a field says otherwise they count CONFIRMED orders only (handed over or
 * not); drafts, held and awaiting-approval orders are not sales yet.
 */
import type { Category, Fulfilment, InvoiceType, MethodTotals, OrderChannel, OrderSource, OrderStatus, PaymentChannel, PaymentMethod, StockKind, StockReason } from "./constants";
import type { DueRow } from "./types";
import type { UnitKind } from "./units";

/** `GET /api/reports?from&to` (permission `reports`). Both ends inclusive, at most `REPORT_MAX_DAYS` apart. */
export interface ReportQuery {
  from: string;
  to: string;
}
export const REPORT_MAX_DAYS = 366;

export interface ReportSummary {
  from: string;
  to: string;
  totals: {
    orders: number;
    boxes: number;
    valuePaise: number;
    /** Credit notes dated in the period. They are not taken off `valuePaise`: net sales are the one less the other. */
    returnedPaise: number;
    /** Payments received against these orders, whenever they were paid. */
    collectedPaise: number;
    /** Value still unpaid on these orders. */
    outstandingPaise: number;
    averageOrderPaise: number;
    /** Confirmed orders that were late requests. */
    lateOrders: number;
    /** Confirmed orders with revision above 1. */
    amendedOrders: number;
    /** Orders of the period that were cancelled. */
    cancelledOrders: number;
    /** Failed final checks recorded on orders of the period. */
    failedChecks: number;
    /** Of `orders` and `valuePaise`, what was sold as counter bills. */
    counterOrders: number;
    counterPaise: number;
  };
  /** The same number of days immediately before `from`, for "up/down" comparisons. */
  previous: { orders: number; boxes: number; valuePaise: number; returnedPaise: number; collectedPaise: number };
  /** Every date in the range, in order, zeros included. */
  daily: { date: string; orders: number; boxes: number; valuePaise: number; returnedPaise: number; pickup: number; delivery: number }[];
  bySource: { key: OrderSource; orders: number; valuePaise: number }[];
  byFulfilment: { key: Fulfilment; orders: number; valuePaise: number }[];
  /** ALL orders of the period by status, cancelled and drafts included. Counter bills count only once billed. */
  byStatus: { key: OrderStatus; orders: number }[];
  byPaymentMethod: { key: PaymentMethod; amountPaise: number; count: number }[];
  /** `weightGrams` = sold by weight (plain + mixed boxes, and loose); `pieces` = in special boxes; `boxes` counts plain boxes only. */
  byCategory: { key: Category; boxes: number; weightGrams: number; pieces: number; valuePaise: number }[];
  /** Up to 10, by weight then pieces. */
  topProducts: { productId: string; name: string; category: Category; weightGrams: number; pieces: number }[];
  packSizes: { key: "250" | "300" | "500" | "1000" | "each" | "mixed" | "special" | "loose"; boxes: number }[];
  /** Up to 10, by value. The walk-in customer is not a person, so is not among them. */
  topCustomers: { customerId: string; name: string; orders: number; valuePaise: number }[];
  /** 0 = Sunday … 6 = Saturday, all seven. */
  weekdays: { weekday: number; orders: number; boxes: number }[];
}

/**
 * `GET /api/exports/{kind}?from&to` returns an Excel workbook built on the server. `production` takes `date`
 * instead; `customers` and `dues` take nothing; `collections` goes by payment date (needs `billing`, as `dues` does);
 * `discounts` needs `discounts`; `audit` needs `audit`; `invoices` goes by INVOICE date, as a GST return does. `purchases`, `stock`, `batches`
 * (what was made), `gst` (sales and purchase registers), `advance`, `packs` and `monthly` (which takes `fy`) are the workbooks of those reports. Permissions: `customers` needs `customers`,
 * `production` (the kitchen sheet) needs `orders.view`, every other kind needs `reports`.
 */
export const EXPORT_KINDS = ["sales", "orders", "items", "payments", "invoices", "customers", "production", "collections", "dues", "discounts", "audit", "purchases", "stock", "batches", "gst", "advance", "packs", "monthly", "creditnotes", "debitnotes", "platforms", "daybook", "statement", "trialbalance", "profitloss", "balancesheet", "partydues"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

export interface ExportFile {
  fileName: string;
  /** The .xlsx bytes. Travels inside the encrypted response like any other data. */
  base64: string;
  /** Data rows on the main sheet. */
  rows: number;
}

/**
 * `GET /api/dashboard/money?from&to` (permission `reports`): the headline figures of the Today screen for a chosen period.
 * Sales count confirmed orders by required date; money received counts payments by the day they were taken.
 */
export interface SalesSnapshot {
  from: string;
  to: string;
  orders: number;
  boxes: number;
  salesPaise: number;
  /** Credit notes dated in the period; `salesPaise` is before them. */
  returnedPaise: number;
  receivedPaise: number;
  discountPaise: number;
  averageOrderPaise: number;
  /** The same number of days immediately before. */
  previous: { orders: number; boxes: number; salesPaise: number; returnedPaise: number; receivedPaise: number };
  /** Of the sales, what was billed at the counter. */
  counter: { bills: number; salesPaise: number };
  /** Every unpaid balance on confirmed orders, whatever the period. */
  duePaise: number;
  withDeliveryPaise: number;
  /** At least the last 7 days ending at `to`, so a one-day period still has a trend to draw. */
  daily: { date: string; orders: number; boxes: number; salesPaise: number; receivedPaise: number }[];
  /** Hours 0–23 of the period: orders by the time they are needed, money by the time it was taken. */
  hourly: { hour: number; orders: number; salesPaise: number; receivedPaise: number }[];
  byCategory: { key: Category; boxes: number; valuePaise: number }[];
  byMethod: { key: PaymentMethod; amountPaise: number; count: number }[];
  byFulfilment: { key: Fulfilment; orders: number; valuePaise: number }[];
  bySource: { key: OrderSource; orders: number; valuePaise: number }[];
  byStatus: { key: OrderStatus; orders: number }[];
  topItems: { name: string; boxes: number; valuePaise: number }[];
  topCustomers: { ref: string; name: string; orders: number; valuePaise: number }[];
}

/** `GET /api/reports/money?from&to` (permission `reports`): income, discounts, tax, dues and the full item and customer lists. */
export interface MoneyReport {
  from: string;
  to: string;
  /** By payment date. */
  income: {
    receivedPaise: number;
    count: number;
    byMethod: { key: PaymentMethod; amountPaise: number; count: number }[];
    byChannel: { key: PaymentChannel; amountPaise: number; count: number }[];
    daily: ({ date: string; totalPaise: number } & MethodTotals)[];
  };
  /** By required date, confirmed orders. gross = list value; net = what was charged, delivery included. */
  sales: {
    orders: number;
    grossPaise: number;
    offerDiscountPaise: number;
    /** What typed prices took off the list value; below zero when they added to it. */
    ownPriceDiscountPaise: number;
    manualDiscountPaise: number;
    deliveryFeePaise: number;
    netPaise: number;
    /** Credit notes dated in the period; `netPaise` is after discounts but before these. */
    returnedPaise: number;
    daily: { date: string; grossPaise: number; discountPaise: number; netPaise: number; returnedPaise: number }[];
  };
  /** By invoice date. */
  gst: { invoices: number; taxablePaise: number; taxPaise: number; totalPaise: number; daily: { date: string; invoices: number; taxablePaise: number; taxPaise: number; totalPaise: number }[] };
  /** Unpaid today, whatever the period. Buckets are by days since the required date. */
  dues: { totalPaise: number; buckets: { key: "not_due" | "0-7" | "8-30" | "30+"; amountPaise: number; orders: number }[]; rows: DueRow[] };
  offers: { offerId: string; name: string; orders: number; boxes: number; savedPaise: number }[];
  /** Every sweet and box sold in the period, by value. */
  items: { key: string; ref: string; kind: "product" | "box"; name: string; category: Category | null; boxes: number; weightGrams: number; pieces: number; valuePaise: number }[];
  /** Every customer of the period, by value. `walkIn`: counter sales with no name, all filed under one. */
  customers: { customerId: string; ref: string; name: string; walkIn: boolean; orders: number; boxes: number; valuePaise: number; paidPaise: number; duePaise: number }[];
}

/* ---------------------------------------------------------------- purchases, stock, production and GST */

/** What was bought, as the reports group it: materials by their kind, and finished goods bought in. */
export type BoughtGroup = "raw" | "packaging" | "finished";

export const BOUGHT_GROUP_LABELS: Record<BoughtGroup, string> = { raw: "Raw material", packaging: "Packaging", finished: "Finished goods" };

/**
 * `GET /api/reports/purchases?from&to` (permission `reports`). Goods received, dated by the supplier's bill date (else the
 * order date). Values are of what has arrived. `payable` and `onOrderPaise` are as they stand now, whatever the period.
 */
export interface PurchaseReport {
  from: string;
  to: string;
  totals: {
    /** Purchases of the period with something received. */
    bills: number;
    /** Before GST. */
    amountPaise: number;
    taxPaise: number;
    totalPaise: number;
    paidPaise: number;
    /** For all goods received and not paid for, any date. */
    payablePaise: number;
    /** Ordered and still to arrive, less advances. */
    onOrderPaise: number;
  };
  /** Every date of the period, tax included. */
  daily: { date: string; rawPaise: number; packagingPaise: number; finishedPaise: number }[];
  /** `ref` is empty for purchases with no supplier. `duePaise` is what is owed now, any date. */
  suppliers: { key: string; ref: string; name: string; bills: number; amountPaise: number; taxPaise: number; totalPaise: number; paidPaise: number; duePaise: number; lastDate: string | null }[];
  /** Rates are per kg, litre or piece, before GST. */
  items: {
    key: string;
    kind: StockKind;
    name: string;
    group: BoughtGroup;
    unit: UnitKind;
    qty: number;
    amountPaise: number;
    ratePaise: number;
    lowestPaise: number;
    highestPaise: number;
    lastPaise: number;
    lastDate: string;
    suppliers: string[];
  }[];
  /** Every purchase with money still owed, oldest first. */
  payable: { ref: string; purchaseNo: string; billNo: string; supplier: string; date: string; days: number; totalPaise: number; paidPaise: number; duePaise: number }[];
}

/** One item's stock over a period: opening + in - used - sold - wasted + adjusted = closing. Values are at cost. */
export interface StockMovementRow {
  key: string;
  kind: StockKind;
  name: string;
  /** "Raw material", "Packaging" or the catalogue category. */
  group: string;
  section: BoughtGroup;
  unit: UnitKind;
  openingQty: number;
  openingPaise: number;
  inQty: number;
  inPaise: number;
  /** Used in production or in packing. */
  usedQty: number;
  usedPaise: number;
  soldQty: number;
  soldPaise: number;
  wastedQty: number;
  wastedPaise: number;
  /** Corrections after a count: negative when less was there. */
  adjustedQty: number;
  adjustedPaise: number;
  closingQty: number;
  closingPaise: number;
}

/** `GET /api/reports/stock?from&to` (permission `reports`). Closing figures are at the end of `to`. */
export interface StockReport {
  from: string;
  to: string;
  totals: {
    /** Closing stock at cost. */
    rawPaise: number;
    packagingPaise: number;
    finishedPaise: number;
    openingPaise: number;
    inPaise: number;
    usedPaise: number;
    soldPaise: number;
    wastedPaise: number;
    adjustedPaise: number;
  };
  /** Every date of the period. `outPaise` is used, sold and wasted together. */
  daily: { date: string; inPaise: number; outPaise: number; usedPaise: number; soldPaise: number; wastedPaise: number }[];
  items: StockMovementRow[];
  /** Wastage and count corrections, newest first. `qty` is negative when stock went. */
  waste: { key: string; at: string; name: string; unit: UnitKind; section: BoughtGroup; reason: Extract<StockReason, "wasted" | "adjusted">; qty: number; costPaise: number; note: string; by: string }[];
}

/** `GET /api/reports/production?from&to` (permission `reports`). Batches made, by the day they were made. */
export interface ProductionReport {
  from: string;
  to: string;
  totals: { batches: number; grams: number; pieces: number; millilitres: number; materialCostPaise: number; otherCostPaise: number; totalCostPaise: number; planned: number };
  /** `unitCostPaise` is per kg, litre or piece made. */
  batches: {
    key: string;
    ref: string;
    runNo: string;
    date: string;
    productId: string;
    name: string;
    unit: UnitKind;
    plannedQty: number;
    madeQty: number;
    materialCostPaise: number;
    otherCostPaise: number;
    totalCostPaise: number;
    unitCostPaise: number;
    doneBy: string;
    expiresOn: string | null;
  }[];
  products: { productId: string; name: string; unit: UnitKind; batches: number; madeQty: number; totalCostPaise: number; unitCostPaise: number; lowestPaise: number; highestPaise: number }[];
  materials: { key: string; kind: StockKind; name: string; group: string; unit: UnitKind; batches: number; plannedQty: number; usedQty: number; costPaise: number }[];
}

export interface GstTax {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
}

export interface GstRateRow extends GstTax {
  hsn: string;
  gstRate: number;
}

export interface GstSale extends GstTax {
  key: string;
  invoiceNo: string;
  /** The invoice's own date in India. */
  date: string;
  type: InvoiceType;
  channel: OrderChannel;
  orderNo: string;
  orderRef: string;
  /** The company for a GST invoice, else the customer. */
  name: string;
  contact: string;
  gstin: string;
  /** Place of supply: GST state code. */
  stateCode: string;
  /** Offers and the one-off discount, already taken off. */
  discountPaise: number;
  totalPaise: number;
  voidedOn: string | null;
  voidReason: string;
  /** By HSN code and rate. */
  rates: GstRateRow[];
}

export interface GstPurchase extends GstTax {
  key: string;
  ref: string;
  purchaseNo: string;
  billNo: string;
  date: string;
  supplier: string;
  gstin: string;
  stateCode: string;
  totalPaise: number;
  rates: GstRateRow[];
}

/** A credit note (sales) or a debit note (purchases). Its tax comes off the period it was given in. */
export interface GstNote extends GstTax {
  key: string;
  noteNo: string;
  date: string;
  /** The invoice, or the supplier's bill, that it corrects. */
  againstNo: string;
  /** The order or the purchase. */
  ref: string;
  name: string;
  gstin: string;
  stateCode: string;
  /** Credit notes only: the kind of invoice corrected. */
  type?: InvoiceType;
  totalPaise: number;
  rates: GstRateRow[];
}

/**
 * `GET /api/reports/gst?from&to` (permission `reports`). Voided invoices are listed but left out of the sums. The rows
 * are the invoices and bills as issued; `byRate` has the period's credit and debit notes taken off.
 */
export interface GstReport {
  from: string;
  to: string;
  sales: { rows: GstSale[]; notes: GstNote[]; byRate: (GstRateRow & { type: InvoiceType })[] };
  purchases: { rows: GstPurchase[]; notes: GstNote[]; byRate: GstRateRow[] };
}
