/** Counter billing: request bodies, the shapes the API answers with, and the stock warning both sides give. */
import { z } from "zod";
import { approvalIdField } from "./approvals";
import { invoiceBuyerSchema, type InvoiceDoc } from "./billing";
import type { PortalItem } from "./compliance";
import { SHOP_PAYMENT_METHODS, type InvoiceType, type PaymentMethod, type Platform } from "./constants";
import { todayIso } from "./format";
import { platformSaleSchema } from "./platform";
import { freeFields, freeReasonIssue, lineSchema, needsFreeReason, phoneSchema } from "./schemas";
import type { PricedLine } from "./types";
import { formatQty, type UnitKind } from "./units";

/** `POST /api/pos/customers`: a new customer at the counter is a name and a mobile number. */
export const posCustomerSchema = z.object({ name: z.string().trim().min(2, "Enter the customer's name").max(120), phone: phoneSchema });

/** A bill as the counter sends it: what is on it and whose it is. Prices are never taken from the browser. */
const billFields = {
  /** Made by the screen when the bill is started and kept as the order's id, so a bill sent twice is made once. */
  billId: z.uuid(),
  /** Which held copy this is; null on a bill that was never held. */
  revision: z.number().int().min(1).nullable().default(null),
  /** Null: walk-in. */
  customerId: z.uuid().nullable().default(null),
  lines: z.array(lineSchema).min(1, "Add at least one item").max(60),
  notes: z.string().trim().max(500).default(""),
  ...freeFields,
};

/** `POST /api/pos/drafts`: keep a bill while the customer decides. */
export const posHoldSchema = z.object(billFields);

/** `POST /api/pos/bills`: take the money and make the bill. */
export const posFinaliseSchema = z
  .object({
    ...billFields,
    discountPaise: z.number().int().min(0).max(100_000_000).default(0),
    discountReason: z.string().trim().max(200).default(""),
    /** What is applied to the bill, not what was handed over: change is the screen's business. */
    payments: z
      .array(z.object({ method: z.enum(SHOP_PAYMENT_METHODS), amountPaise: z.number().int().positive("Enter the amount"), reference: z.string().trim().max(80).default("") }))
      .max(8),
    buyer: invoiceBuyerSchema,
    /** Sold through Swiggy or Zomato: billed at the platform's amount, and no money is taken here. Null: the shop's own sale. */
    platform: platformSaleSchema.nullable().default(null),
    /** The total the cashier saw: a bill whose price has moved since is refused, so the right money is taken. */
    totalPaise: z.number().int().min(0),
    /** The cashier has agreed to sell stock that is set aside for orders, or is not there. */
    allowShort: z.boolean().default(false),
    /** An administrator's approval, when something on the bill is priced, discounted or given free by hand. */
    approvalId: approvalIdField,
  })
  .refine((v) => !v.discountPaise || v.discountReason.length >= 3, { message: "Say why the discount is given", path: ["discountReason"] })
  .refine(needsFreeReason, freeReasonIssue)
  .refine((v) => !v.platform || (!v.discountPaise && !v.payments.length), { message: "A platform order takes no payment or discount at the counter", path: ["payments"] });

/** `POST /api/pos/bills/{id}/cancel` */
export const posCancelSchema = z.object({ reason: z.string().trim().min(3, "Say why the bill is cancelled").max(300) });

/** The counter cancels bills made today (India's date); an older one takes management as well (`approve.management`). */
export const mayCancelBill = (madeAt: string | Date, management: boolean): boolean => management || todayIso(new Date(madeAt)) === todayIso();
export const OLD_BILL_NOTE = "Only a manager can cancel a bill from an earlier day";

export type PosHoldInput = z.input<typeof posHoldSchema>;
export type PosFinaliseInput = z.input<typeof posFinaliseSchema>;

/** `GET /api/pos/customers?search=` */
export interface PosCustomer {
  id: string;
  name: string;
  phone: string;
  kind: "person" | "business";
  companyName: string;
  gstin: string;
  address: string;
  stateCode: string;
}

export interface PosCustomerAdded {
  customer: PosCustomer;
  /** The mobile number was already saved: this is that customer, under the name they already have. */
  existing: boolean;
}

/** A bill waiting for the customer to decide (`GET /api/pos/drafts`). It holds no stock and has no number. */
export interface PosDraft {
  id: string;
  revision: number;
  /** Null: walk-in. */
  customer: PosCustomer | null;
  lines: PricedLine[];
  notes: string;
  /** Why something on it is free. */
  complimentaryReason?: string;
  totalPaise: number;
  by: string;
  at: string;
}

/** One counter bill of a day (`GET /api/pos/bills?date=`, today when not given). */
export interface PosBill {
  id: string;
  billNo: string;
  invoiceNo: string;
  type: InvoiceType;
  at: string;
  by: string;
  customerName: string;
  /** "" for a walk-in. */
  phone: string;
  /** "2 × Kesar Katli 500 g" */
  summary: string;
  totalPaise: number;
  discountPaise: number;
  /** The list value of what was given free on it. */
  freePaise?: number;
  /** Taken off by credit notes. */
  returnedPaise?: number;
  /** What was taken, less anything handed back on a return. A cancelled bill's money was given back. */
  payments: { method: PaymentMethod; amountPaise: number }[];
  cancelled: boolean;
  cancelReason: string;
  /** Set on a bill sold through a delivery platform. */
  platform?: { platform: Platform; orderId: string };
  /** What this bill's invoice has, or may have, on a government portal. */
  onPortal?: PortalItem[];
}

/** What billing answers with. */
export interface PosSale {
  billNo: string;
  invoice: InvoiceDoc;
  /** The bill had already been made (sent twice, or billed at another counter): nothing new was charged. */
  already: boolean;
}

export interface PosCancelled {
  billNo: string;
  refund: { method: PaymentMethod; amountPaise: number }[];
}

/* ---------------------------------------------------------------- the stock warning */

/** The error code of a sale that needs the cashier's agreement. */
export const SHORT_STOCK = "SHORT_STOCK";

export interface PosShortage {
  productId: string;
  name: string;
  unit: UnitKind;
  needQty: number;
  onHandQty: number;
  blockedQty: number;
}

/**
 * Items a bill would take out of stock set aside for orders, or below zero. `needs` is what the bill takes, by product;
 * `stock` is the stock before the sale.
 */
export function billShortages(
  needs: ReadonlyMap<string, number>,
  stock: readonly { productId: string; name: string; unit: UnitKind; onHandQty: number; blockedQty: number }[],
): PosShortage[] {
  return stock.flatMap(({ productId, name, unit, onHandQty, blockedQty }) => {
    const needQty = needs.get(productId) ?? 0;
    return needQty > 0 && onHandQty - needQty < blockedQty ? [{ productId, name, unit, needQty, onHandQty, blockedQty }] : [];
  });
}

export function shortageText({ name, unit, needQty, onHandQty, blockedQty }: PosShortage): string {
  const there = blockedQty
    ? `${formatQty(Math.max(0, onHandQty - blockedQty), unit)} free (${formatQty(blockedQty, unit)} is set aside for orders)`
    : `${formatQty(Math.max(0, onHandQty), unit)} in stock`;
  return `${name}: ${formatQty(needQty, unit)} on the bill, ${there}`;
}
