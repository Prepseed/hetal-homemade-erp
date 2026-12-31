/** Goods coming back: a sales return (credit note) from a customer, a purchase return (debit note) to a supplier. */
import { z } from "zod";
import { SHOP_PAYMENT_METHODS, type PaymentMethod, type Platform } from "./constants";
import type { InvoiceDoc } from "./billing";
import type { InvoiceBuyer } from "./erp";
import { purchaseTax } from "./purchasing";
import { amountFor, type UnitKind } from "./units";

/** A line of a credit or debit note, as it is printed on the note. */
export interface ReturnLine {
  /** The line of the order or purchase it comes off. */
  lineId: string;
  name: string;
  /** Boxes or packs of a sales line; base units of a purchase line. */
  qty: number;
  /** Per box for a sales line; per priced unit (kg, litre, piece) for a purchase line. */
  ratePaise: number;
  /** What it was worth on the invoice or bill, GST included. */
  amountPaise: number;
  /** The GST within `amountPaise`. */
  taxPaise: number;
  gstRate: number;
  hsn: string;
  /** What a sales line holds ("500 g"). */
  detail?: string;
  /** Purchase lines only: what `qty` is counted in. */
  unit?: UnitKind;
}

/* ---------------------------------------------------------------- sums, the same on the screen and on the server */

/** What `qty` more of a line comes to, after `before` already came back. Returned in parts or at once, it adds up to the line. */
export const returnShare = (linePaise: number, lineQty: number, before: number, qty: number): number =>
  Math.round((linePaise * (before + qty)) / lineQty) - Math.round((linePaise * before) / lineQty);

/** A credit note's line for its share of the delivery charge: it is not a line of the order. */
export const DELIVERY_LINE = "delivery";

/**
 * The part of the delivery charge that goes back with these goods: as much of it as their value is of all the goods
 * billed. Worked out as running totals, so everything returned, in parts or at once, adds up to the whole charge.
 * `asked` is the quantity coming back now, by line id.
 */
export function deliveryReturned(deliveryPaise: number, lines: readonly Pick<SalesReturnableLine, "lineId" | "qty" | "returnedQty" | "valuePaise">[], asked: ReadonlyMap<string, number>): number {
  let goods = 0;
  let before = 0;
  let now = 0;
  for (const l of lines) {
    goods += l.valuePaise;
    before += returnShare(l.valuePaise, l.qty, 0, l.returnedQty);
    now += returnShare(l.valuePaise, l.qty, l.returnedQty, asked.get(l.lineId) ?? 0);
  }
  return goods ? returnShare(deliveryPaise, goods, before, now) : 0;
}

/** What `qty` base units going back to a supplier are worth, at the bill's rate with GST on top. */
export function purchaseReturnValue(line: { ratePaise: number; gstRate: number; unit: UnitKind }, before: number, qty: number): { amountPaise: number; taxPaise: number } {
  const worth = (base: number) => amountFor(base, line.ratePaise, line.unit);
  const tax = purchaseTax(worth(before + qty), line.gstRate) - purchaseTax(worth(before), line.gstRate);
  return { amountPaise: worth(before + qty) - worth(before) + tax, taxPaise: tax };
}

/* ---------------------------------------------------------------- request bodies */

const reason = z.string().trim().min(3, "Say why it came back").max(300);
const returned = z.object({
  lineId: z.string().min(1).max(64),
  qty: z.number().int().min(1, "Enter the quantity").max(100_000_000),
  /** What the screen showed as already returned: if it has changed since, nothing is returned twice. */
  before: z.number().int().min(0),
});
const returnedLines = z
  .array(returned)
  .min(1, "Choose what is coming back")
  .max(100)
  .refine((lines) => new Set(lines.map((l) => l.lineId)).size === lines.length, "Each item once");

export const salesReturnSchema = z.object({
  lines: returnedLines,
  reason,
  /** Puts the goods back into stock. Off by default: food that has left the shop is rarely sold again. */
  restock: z.boolean().default(false),
  /** Gives the delivery charge back too, as much of it as the goods returned are of the goods billed. */
  returnDelivery: z.boolean().default(false),
  /** How money already paid beyond what is now due is handed back. Needed only when some is. */
  refundMethod: z.enum(SHOP_PAYMENT_METHODS).nullable().default(null),
});
export type SalesReturnInput = z.input<typeof salesReturnSchema>;

export const purchaseReturnSchema = z.object({
  lines: returnedLines,
  reason: z.string().trim().min(3, "Say why it is sent back").max(300),
});
export type PurchaseReturnInput = z.input<typeof purchaseReturnSchema>;

/* ---------------------------------------------------------------- answers */

/** A credit note. */
export interface SalesReturn {
  id: string;
  returnNo: string;
  date: string;
  orderRef: string;
  orderNo: string;
  invoiceNo: string;
  customerName: string;
  phone: string;
  lines: ReturnLine[];
  totalPaise: number;
  taxPaise: number;
  reason: string;
  restocked: boolean;
  /** Null when nothing was handed back: the value came off what was due. */
  refundMethod: PaymentMethod | null;
  refundPaise: number;
  by: string;
  at: string;
}

/** `GET /api/returns/sales/{id}`: what a printed credit note needs. */
export interface SalesReturnDoc extends SalesReturn {
  seller: { name: string; address: string; phone: string; gstin: string; stateCode: string };
  buyer: InvoiceBuyer;
  invoiceAt: string;
  interState: boolean;
  /** The e-invoice portal's answer for this note, while its IRN stands. */
  einvoice?: InvoiceDoc["einvoice"];
}

export interface SalesReturnableLine {
  lineId: string;
  name: string;
  detail: string;
  /** Boxes billed. */
  qty: number;
  returnedQty: number;
  /** What the whole line was billed at, offers and discount taken off, GST included. */
  valuePaise: number;
}

/** `GET /api/orders/{id}/returns` */
export interface SalesReturnable {
  /** Why nothing can be returned, or "". */
  blocked: string;
  /** Money still owed on the order: a return comes off this before anything is handed back. */
  duePaise: number;
  /** Billed through a delivery platform: money for returned goods goes back from the platform, never from the till. */
  platform?: Platform;
  /** The delivery charge billed, 0 when there was none. It goes back in proportion to the goods (`deliveryReturned`). */
  deliveryPaise: number;
  lines: SalesReturnableLine[];
  /** The credit notes already given on this order, newest first. */
  notes: SalesReturn[];
}

/** A debit note. */
export interface PurchaseReturn {
  id: string;
  returnNo: string;
  date: string;
  purchaseRef: string;
  purchaseNo: string;
  billNo: string;
  billDate: string | null;
  supplierRef: string | null;
  supplierName: string;
  lines: ReturnLine[];
  totalPaise: number;
  taxPaise: number;
  reason: string;
  by: string;
  at: string;
}

/** `GET /api/returns/purchases/{id}`: what a printed debit note needs. */
export interface PurchaseReturnDoc extends PurchaseReturn {
  /** The shop, which is sending the goods back. */
  shop: { name: string; address: string; phone: string; gstin: string; stateCode: string };
  supplier: { name: string; address: string; phone: string; gstin: string; stateCode: string };
  interState: boolean;
}

export interface PurchaseReturnableLine {
  lineId: string;
  name: string;
  unit: UnitKind;
  receivedQty: number;
  returnedQty: number;
  /** In stock now, whichever batch it came in with. */
  onHandQty: number;
  ratePaise: number;
  gstRate: number;
}

/** `GET /api/purchases/{id}/returns` */
export interface PurchaseReturnable {
  blocked: string;
  lines: PurchaseReturnableLine[];
  notes: PurchaseReturn[];
}
