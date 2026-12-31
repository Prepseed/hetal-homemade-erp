/** Suppliers and purchases: request bodies and the shapes the API answers with. */
import { z } from "zod";
import { GST_STATES, STOCK_KINDS, type PurchaseStatus, type StockKind } from "./constants";
import type { ItemKey, PurchaseLine } from "./erp";
import { GSTIN_PATTERN } from "./gst";
import { isoDate } from "./schemas";
import type { AuditEntry } from "./types";
import { amountFor, type UnitKind } from "./units";

/** How a supplier is paid: more ways than a customer pays the shop. */
export const SUPPLIER_PAYMENT_METHODS = ["cash", "upi", "bank", "cheque", "card"] as const;
export type SupplierPaymentMethod = (typeof SUPPLIER_PAYMENT_METHODS)[number];
export const SUPPLIER_PAYMENT_METHOD_LABELS: Record<SupplierPaymentMethod, string> = { cash: "Cash", upi: "UPI", bank: "Bank transfer", cheque: "Cheque", card: "Card" };

/* ---------------------------------------------------------------- sums */

type LineSums = Pick<PurchaseLine, "qty" | "receivedQty" | "ratePaise" | "gstRate" | "unit" | "amountPaise">;

/** GST is added to a purchase line: the rate is typed before tax, as it stands on a supplier's bill. */
export const purchaseTax = (amountPaise: number, gstRate: number): number => Math.round((amountPaise * gstRate) / 100);

export function purchaseTotals(lines: readonly Pick<PurchaseLine, "amountPaise" | "gstRate">[]): { amountPaise: number; taxPaise: number; totalPaise: number } {
  const amountPaise = lines.reduce((sum, l) => sum + l.amountPaise, 0);
  const taxPaise = lines.reduce((sum, l) => sum + purchaseTax(l.amountPaise, l.gstRate), 0);
  return { amountPaise, taxPaise, totalPaise: amountPaise + taxPaise };
}

/** What has arrived so far is worth this, tax included: the part that is owed. */
export const receivedValue = (lines: readonly LineSums[]): number =>
  lines.reduce((sum, l) => {
    const amount = l.receivedQty >= l.qty ? l.amountPaise : amountFor(l.receivedQty, l.ratePaise, l.unit);
    return sum + amount + purchaseTax(amount, l.gstRate);
  }, 0);

/** A supplier's bill is often rounded to the whole rupee, so that much more may be paid. */
export const payableUpTo = (paise: number): number => Math.ceil(paise / 100) * 100;

/* ---------------------------------------------------------------- request bodies */

const text = (max: number) => z.string().trim().max(max).default("");
const day = isoDate.refine((v) => {
  const time = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === v;
}, "Check the date");

export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Enter the supplier's name").max(160),
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[\d\s+()/,-]*$/, "Use digits only")
    .default(""),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .max(15)
    .default("")
    .refine((v) => !v || GSTIN_PATTERN.test(v), "Enter the 15-character GSTIN, or leave it empty"),
  stateCode: z
    .string()
    .default("")
    .refine((v) => v === "" || v in GST_STATES, "Choose the state"),
  contactName: text(120),
  email: z.union([z.literal(""), z.email("Check the e-mail").max(160)]).default(""),
  address: text(500),
  notes: text(1000),
  isActive: z.boolean().default(true),
});
export type SupplierInput = z.input<typeof supplierSchema>;

const rate = z.number().int().min(0).max(100_000_000, "That rate is too high");
const quantity = z.number().int().min(1, "Enter the quantity").max(100_000_000, "That quantity is too large");

export const purchaseLineSchema = z.object({
  /** The line's own id, kept when a purchase is edited. */
  id: z.string().min(1).max(64).optional(),
  kind: z.enum(STOCK_KINDS),
  itemId: z.uuid("Choose the item"),
  /** Base units: grams, millilitres or pieces. */
  qty: quantity,
  /** Per kg, litre or piece, before GST. */
  ratePaise: rate,
  gstRate: z.number().min(0).max(40, "Check the GST rate"),
  /** Only used when the goods are received with this save. */
  expiresOn: day.nullable().default(null),
});

export const supplierPaymentSchema = z.object({
  method: z.enum(SUPPLIER_PAYMENT_METHODS),
  amountPaise: z.number().int().positive("Enter the amount").max(10_000_000_000),
  paidOn: day,
  reference: text(80),
});
export type SupplierPaymentInput = z.input<typeof supplierPaymentSchema>;

/** A new purchase, or a draft or order being changed. */
export const purchaseSchema = z.object({
  supplierId: z.uuid().nullable().default(null),
  /** For something bought and received now, the day it was bought. */
  orderDate: day,
  expectedDate: day.nullable().default(null),
  billNo: text(60),
  billDate: day.nullable().default(null),
  notes: text(1000),
  lines: z.array(purchaseLineSchema).min(1, "Add at least one item").max(100),
  /** "received" is the cash buy: ordered, in stock and (usually) paid in one step. */
  save: z.enum(["draft", "ordered", "received"]),
  /** Paid there and then. Only with "received". */
  payment: supplierPaymentSchema.omit({ paidOn: true }).nullable().default(null),
});
export type PurchaseInput = z.input<typeof purchaseSchema>;

export const receiveLineSchema = z.object({
  id: z.string().min(1).max(64),
  /** Base units arriving now. */
  qty: quantity,
  /** What the screen showed as already received: if it has changed since, nothing is received twice. */
  before: z.number().int().min(0),
  /** A price that changed by delivery time. Taken only while nothing of the line has arrived. */
  ratePaise: rate.optional(),
  expiresOn: day.nullable().default(null),
});

export const purchaseActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("order") }),
  z.object({ action: z.literal("cancel") }),
  /** The rest of a part-received order is not coming. */
  z.object({ action: z.literal("close") }),
  z.object({ action: z.literal("receive"), receivedOn: day, billNo: text(60), billDate: day.nullable().default(null), lines: z.array(receiveLineSchema).min(1, "Enter what has arrived").max(100) }),
  z.object({ action: z.literal("pay"), ...supplierPaymentSchema.shape }),
  /** A payment typed in by mistake. */
  z.object({ action: z.literal("unpay"), paymentId: z.uuid() }),
  /** The supplier's bill often arrives after the goods. */
  z.object({ action: z.literal("bill"), billNo: text(60), billDate: day.nullable().default(null), notes: text(1000) }),
  /** A delivery entered wrongly: the latest one is taken back, while its stock is untouched. */
  z.object({ action: z.literal("undo"), reason: z.string().trim().min(3, "Say why it is undone").max(300) }),
]);
export type PurchaseAction = z.input<typeof purchaseActionSchema>;

/* ---------------------------------------------------------------- answers */

export interface Supplier {
  id: string;
  /** Stands for the id in web addresses. */
  ref: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  gstin: string;
  stateCode: string;
  notes: string;
  isActive: boolean;
  createdAt: string;
}

/** `GET /api/suppliers` */
export interface SupplierRow extends Supplier {
  /** Purchases that were ordered or received. */
  purchases: number;
  /** Value of the goods received, tax included. */
  boughtPaise: number;
  /** For goods received and not yet paid for, less any credit. */
  owedPaise: number;
  /** Paid beyond the goods received. It is already taken off what is owed. */
  creditPaise?: number;
  /** Credit still left once everything owed is set off: the supplier holds this much of the shop's money. */
  creditLeftPaise?: number;
  /** Ordered and still to arrive, less any advance. */
  onOrderPaise: number;
  lastBoughtOn: string | null;
}

export interface SupplierPaymentRow {
  id: string;
  purchaseRef: string;
  purchaseNo: string;
  method: SupplierPaymentMethod;
  amountPaise: number;
  reference: string;
  paidOn: string;
  by: string;
}

/** `GET /api/suppliers/{id}` */
export interface SupplierDetail extends SupplierRow {
  list: PurchaseRow[];
  payments: SupplierPaymentRow[];
  history: AuditEntry[];
}

export interface PurchaseRow {
  id: string;
  ref: string;
  purchaseNo: string;
  status: PurchaseStatus;
  supplierId: string | null;
  supplierRef: string | null;
  supplierName: string;
  orderDate: string;
  expectedDate: string | null;
  billNo: string;
  billDate: string | null;
  /** "Cashew 10 kg, Mava 5 kg +2 more". */
  summary: string;
  /** Every item's name, for searching. */
  itemNames: string;
  amountPaise: number;
  taxPaise: number;
  totalPaise: number;
  /** Money paid. */
  paidPaise: number;
  /** Taken off by debit notes. */
  returnedPaise?: number;
  /** For goods received and not yet paid for. */
  duePaise: number;
  createdBy: string;
}

/** One batch a purchase put into stock. */
export interface PurchaseReceipt {
  id: string;
  kind: StockKind;
  itemId: string;
  name: string;
  unit: UnitKind;
  qty: number;
  /** Still in stock. */
  leftQty: number;
  costPaise: number;
  receivedAt: string;
  expiresOn: string | null;
}

/** `GET /api/purchases/{id}` */
export interface PurchaseDetail extends PurchaseRow {
  lines: PurchaseLine[];
  notes: string;
  /** The supplier is in another state: IGST instead of CGST and SGST. */
  interState: boolean;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  supplier: { gstin: string; phone: string; stateCode: string } | null;
  receipts: PurchaseReceipt[];
  payments: SupplierPaymentRow[];
  history: AuditEntry[];
  /** The latest delivery, which can be taken back while none of it has been used or sold. */
  lastReceipt?: { items: string; untouched: boolean } | null;
  /** Paid beyond the goods on this purchase: the supplier holds it as credit. */
  creditPaise?: number;
  /** How much of what this purchase was short is covered by the supplier's credit. */
  setOffPaise?: number;
  /** The supplier's credit not yet set off against anything. */
  supplierCreditPaise?: number;
}

/** `GET /api/purchases?view=all|open|due&from=&to=` */
export interface PurchaseList {
  rows: PurchaseRow[];
  /** Across every purchase, whatever the filter. */
  owedPaise: number;
  onOrderPaise: number;
  openCount: number;
  dueCount: number;
}

/** Something that can be bought, with what the purchase form fills in by itself. */
export interface PurchaseItem extends ItemKey {
  code?: string;
  name: string;
  unit: UnitKind;
  group: string;
  isActive: boolean;
  onHandQty: number;
  minQty: number | null;
  /** How much is usually bought at a time (materials). */
  reorderQty: number | null;
  /** Ordered and not yet received, in base units. */
  onOrderQty: number;
  gstRate: number;
  /** The last rate paid before GST, else the stock's own rate. */
  ratePaise: number;
  /** Who it is usually bought from, else was last bought from. */
  supplierId: string | null;
}

/** `GET /api/purchases/options` */
export interface PurchaseOptions {
  items: PurchaseItem[];
  suppliers: { id: string; name: string; gstin: string; stateCode: string; isActive: boolean }[];
  /** The shop's own state, to say CGST and SGST or IGST. */
  stateCode: string;
}
