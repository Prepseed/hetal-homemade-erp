/**
 * The sums on a bill. Prices include GST, so the tax is found inside each line's amount. A sale within the shop's state
 * carries CGST and SGST in halves; one to another state carries IGST.
 */
import { z } from "zod";
import { gstinValid } from "./compliance";
import { INVOICE_TYPES } from "./constants";
import type { InvoiceBuyer } from "./erp";
import { GSTIN_PATTERN, apportion, billTax } from "./gst";
import type { Catalogue, OrderLine, Settings } from "./types";

const text = (max: number) => z.string().trim().max(max).default("");

/** Who a bill is made out to. A GST invoice needs the business's name and a valid GSTIN. */
export const invoiceBuyerSchema = z
  .object({
    type: z.enum(INVOICE_TYPES),
    name: text(120),
    company: text(160),
    gstin: z.string().trim().toUpperCase().max(15).default(""),
    address: text(500),
    stateCode: z.union([z.literal(""), z.string().regex(/^\d{2}$/)]).default(""),
  })
  .superRefine((v, ctx) => {
    if (v.type !== "gst") return;
    if (v.company.length < 2) ctx.addIssue({ code: "custom", message: "Enter the company's name", path: ["company"] });
    if (!GSTIN_PATTERN.test(v.gstin)) ctx.addIssue({ code: "custom", message: "Enter the 15-character GSTIN", path: ["gstin"] });
    // Caught now, not when the portal refuses the invoice.
    else if (!gstinValid(v.gstin)) ctx.addIssue({ code: "custom", message: "Check the GSTIN: its last character does not fit the rest", path: ["gstin"] });
  });

export interface BillLine {
  title: string;
  detail: string;
  hsn: string;
  gstRate: number;
  boxes: number;
  /** Per box, tax included. */
  ratePaise: number;
  /** rate × boxes, tax included. */
  amountPaise: number;
  /** This line's share of the order's discount. */
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** amount less discount. */
  totalPaise: number;
}

export interface TaxRow {
  hsn: string;
  gstRate: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
}

export interface Bill {
  lines: BillLine[];
  /** The delivery charge, as a line of its own, or null. */
  delivery: BillLine | null;
  /** Items before the discount, tax included. */
  itemsPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  totalPaise: number;
  interState: boolean;
  /** By HSN code and rate. */
  summary: TaxRow[];
}

/** What an invoice keeps, so it can be printed again exactly as it was issued. */
export interface InvoiceSnapshot {
  buyer: InvoiceBuyer;
  seller: { name: string; address: string; phone: string; gstin: string; stateCode: string };
  bill: Bill;
  orderNo: string;
  customerName: string;
  phone: string;
  terms: string;
}

/** `GET /api/orders/{id}/invoice` */
export interface InvoiceDoc extends InvoiceSnapshot {
  invoiceNo: string;
  at: string;
  paidPaise: number;
  payments: { method: string; amountPaise: number }[];
  /** Set when the invoice was cancelled. */
  voidedAt: string | null;
  /** The e-invoice portal's answer, while the IRN stands. `qr` is its signed QR as a picture, "" when not recorded. */
  einvoice?: { irn: string; ackNo: string; ackDate: string; qr: string } | null;
  ewayBill?: { ewbNo: string; date: string; validUntil: string } | null;
}

/** The GST rate and HSN code of a line: the sweet's own, else the shop's usual. A box of several takes the highest rate. */
export function lineTax(line: OrderLine, catalogue: Catalogue, settings: Pick<Settings, "gstRatePercent" | "defaultHsn">): { gstRate: number; hsn: string } {
  const ids = line.kind === "single" || line.kind === "loose" ? [line.productId] : line.varieties.map((v) => v.productId);
  let found: { gstRate: number; hsn: string } | null = null;
  for (const id of ids) {
    const product = catalogue.products.find((p) => p.id === id);
    if (!product) continue;
    const tax = { gstRate: product.gstRate ?? settings.gstRatePercent, hsn: product.hsn || settings.defaultHsn };
    if (!found || tax.gstRate > found.gstRate) found = tax;
  }
  return found ?? { gstRate: settings.gstRatePercent, hsn: settings.defaultHsn };
}

export interface BillInput {
  lines: { title: string; detail: string; boxes: number; unitPricePaise: number; gstRate: number; hsn: string }[];
  discountPaise: number;
  deliveryFeePaise: number;
  interState: boolean;
}

export function computeBill({ lines, discountPaise, deliveryFeePaise, interState }: BillInput): Bill {
  const amounts = lines.map((l) => l.unitPricePaise * l.boxes);
  const itemsPaise = amounts.reduce((a, b) => a + b, 0);
  const discount = Math.min(discountPaise, itemsPaise);
  const shares = apportion(discount, amounts);

  const bill = (title: string, detail: string, hsn: string, gstRate: number, boxes: number, ratePaise: number, amountPaise: number, off: number): BillLine => {
    const totalPaise = amountPaise - off;
    return { title, detail, hsn, gstRate, boxes, ratePaise, amountPaise, discountPaise: off, ...billTax(totalPaise, gstRate, interState), totalPaise };
  };

  const out = lines.map((l, i) => bill(l.title, l.detail, l.hsn, l.gstRate, l.boxes, l.unitPricePaise, amounts[i]!, shares[i]!));
  // Delivery goes with the goods, so it is taxed as the main item is.
  const main = out.reduce<BillLine | null>((best, l) => (!best || l.amountPaise > best.amountPaise ? l : best), null);
  const delivery = deliveryFeePaise > 0 ? bill("Delivery charge", "", main?.hsn ?? "", main?.gstRate ?? 0, 1, deliveryFeePaise, deliveryFeePaise, 0) : null;

  const all = delivery ? [...out, delivery] : out;
  const rows = new Map<string, TaxRow>();
  for (const l of all) {
    const key = `${l.hsn}|${l.gstRate}`;
    const row = rows.get(key) ?? { hsn: l.hsn, gstRate: l.gstRate, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, taxPaise: 0 };
    row.taxablePaise += l.taxablePaise;
    row.cgstPaise += l.cgstPaise;
    row.sgstPaise += l.sgstPaise;
    row.igstPaise += l.igstPaise;
    row.taxPaise += l.cgstPaise + l.sgstPaise + l.igstPaise;
    rows.set(key, row);
  }
  const sum = (of: (l: BillLine) => number) => all.reduce((s, l) => s + of(l), 0);
  const cgstPaise = sum((l) => l.cgstPaise);
  const sgstPaise = sum((l) => l.sgstPaise);
  const igstPaise = sum((l) => l.igstPaise);
  return {
    lines: out,
    delivery,
    itemsPaise,
    discountPaise: discount,
    taxablePaise: sum((l) => l.taxablePaise),
    cgstPaise,
    sgstPaise,
    igstPaise,
    taxPaise: cgstPaise + sgstPaise + igstPaise,
    totalPaise: sum((l) => l.totalPaise),
    interState,
    summary: [...rows.values()],
  };
}
