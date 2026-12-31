/** Issuing an invoice, and reading one back for printing. Booked orders and counter bills both come through here. */
import { bookedListPrice, computeBill, formatMoney, gstinState, hasOwnPrice, lineTax, todayIso, type Catalogue, type Compliance, type InvoiceBuyer, type InvoiceDoc, type InvoiceSnapshot, type InvoiceType, type PricedLine, type Settings } from "@hetal/core";
import { asc, desc, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { db, type Tx } from "../db/client";
import { invoices, orders, payments } from "../db/schema";
import { conflict, notFound } from "../http/errors";
import { getCatalogue } from "./catalogue";
import { getSettings } from "./settings";
import { nextNumber } from "./util";

type OrderRow = typeof orders.$inferSelect;

/** What was asked for, else what the order carries, else a cash customer under the order's own name. */
function buyerOf(order: OrderRow, asked: InvoiceBuyer | undefined, settings: Settings): InvoiceBuyer {
  const chosen = asked ?? order.billing ?? { type: "cash" as const, name: order.customerName, company: "", gstin: "", address: order.address ?? "", stateCode: "" };
  const business = chosen.type === "gst";
  return {
    ...chosen,
    name: chosen.name || order.customerName,
    company: business ? chosen.company : "",
    gstin: business ? chosen.gstin : "",
    // The place of supply: the GSTIN says it for a business, the chosen state for anyone else, else here.
    stateCode: (business ? gstinState(chosen.gstin) : "") || chosen.stateCode || settings.stateCode,
  };
}

/** What is printed under a line's name. The rate shown is after the offer, so the offer is named beside it. */
function billDetail(line: PricedLine): string {
  if (line.complimentary) return [line.detail, "Complimentary"].filter(Boolean).join(" · ");
  const off = bookedListPrice(line) - line.unitPricePaise;
  const offer = line.offerName && off > 0 ? `${line.offerName}: ${formatMoney(off)} off each` : "";
  return [line.detail, offer].filter(Boolean).join(" · ");
}

/** The bill an order comes to as it stands: what an invoice keeps, and what a quotation or proforma shows before there is one. */
function billFor(order: OrderRow, settings: Settings, catalogue: Catalogue, asked?: InvoiceBuyer): InvoiceSnapshot {
  const buyer = buyerOf(order, asked, settings);
  const platform = order.extras?.platform;
  const bill = computeBill({
    lines: order.lines.map((l: PricedLine) => ({
      title: l.title,
      detail: billDetail(l),
      boxes: l.boxes,
      unitPricePaise: l.unitPricePaise,
      ...lineTax(l, catalogue, settings),
      ...(l.complimentary ? { complimentary: true } : {}),
      // Printed struck through beside what is charged.
      ...(l.complimentary || hasOwnPrice(l) ? { listPaise: bookedListPrice(l) } : {}),
    })),
    discountPaise: order.discountPaise ?? 0,
    deliveryFeePaise: order.deliveryFeePaise,
    waivedDeliveryPaise: order.extras?.complimentaryDeliveryPaise ?? 0,
    // A platform order is carried by the platform: what the shop charges on top is for the parcel.
    ...(platform ? { deliveryTitle: "Parcel charge" } : {}),
    interState: buyer.stateCode !== settings.stateCode,
  });
  return {
    ...(platform ? { platform } : {}),
    buyer,
    seller: { name: settings.businessName, address: settings.address, phone: settings.phone, gstin: settings.gstin, stateCode: settings.stateCode },
    bill,
    orderNo: order.orderNo,
    customerName: order.customerName,
    phone: order.phone,
    terms: settings.invoiceTerms,
  };
}

export async function issueInvoice(tx: Tx, order: OrderRow, byName: string, asked?: InvoiceBuyer): Promise<{ invoiceNo: string; totalPaise: number; taxPaise: number; type: InvoiceType }> {
  if (order.invoiceNo) throw conflict(`Invoice ${order.invoiceNo} already exists`);
  const settings = await getSettings(tx);
  const catalogue = await getCatalogue(tx);
  const snapshot = billFor(order, settings, catalogue, asked);
  const { buyer, bill } = snapshot;
  const invoiceNo = `${settings.invoicePrefix}/${todayIso().slice(0, 4)}/${String(await nextNumber(tx, "invoice", 1)).padStart(5, "0")}`;
  await tx.insert(invoices).values({ invoiceNo, orderId: order.id, revision: order.revision, type: buyer.type, totalPaise: bill.totalPaise, taxPaise: bill.taxPaise, snapshot, createdBy: byName });
  await tx.update(orders).set({ invoiceNo, billing: buyer, updatedAt: new Date() }).where(eq(orders.id, order.id));
  return { invoiceNo, totalPaise: bill.totalPaise, taxPaise: bill.taxPaise, type: buyer.type };
}

/** Invoices issued before buyers and tax lines were kept hold only the order's figures: the rest is worked out. */
interface OldSnapshot {
  lines: PricedLine[];
  discountPaise: number;
  deliveryFeePaise: number;
  customerName: string;
  phone: string;
  gstin: string;
}

/** `loaded`: what a caller reading many invoices has already read, so it is not read again for each old one. */
export async function snapshotOf(stored: unknown, orderNo: string, loaded?: { settings: Settings; catalogue: Catalogue }): Promise<InvoiceSnapshot> {
  const current = stored as Partial<InvoiceSnapshot>;
  if (current.bill && current.buyer && current.seller) return current as InvoiceSnapshot;
  const old = stored as OldSnapshot;
  const [settings, catalogue] = loaded ? [loaded.settings, loaded.catalogue] : await Promise.all([getSettings(), getCatalogue()]);
  return {
    buyer: { type: "cash", name: old.customerName, company: "", gstin: "", address: "", stateCode: settings.stateCode },
    seller: { name: settings.businessName, address: settings.address, phone: settings.phone, gstin: old.gstin ?? "", stateCode: settings.stateCode },
    bill: computeBill({
      lines: old.lines.map((l) => ({ title: l.title, detail: l.detail, boxes: l.boxes, unitPricePaise: l.unitPricePaise, ...lineTax(l, catalogue, settings) })),
      discountPaise: old.discountPaise ?? 0,
      deliveryFeePaise: old.deliveryFeePaise,
      interState: false,
    }),
    orderNo,
    customerName: old.customerName,
    phone: old.phone,
    terms: settings.invoiceTerms,
  };
}

/**
 * The figures for a quotation, proforma invoice or delivery challan: worked out as the invoice would be, dated now,
 * with no invoice number unless the order has been billed. Nothing is stored and no number is used up.
 */
export async function getOrderPaper(orderId: string): Promise<InvoiceDoc> {
  const [order] = await db().select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound("That order");
  const [settings, catalogue, paid] = await Promise.all([
    getSettings(),
    getCatalogue(),
    db().select({ method: payments.method, amountPaise: payments.amountPaise }).from(payments).where(eq(payments.orderId, orderId)).orderBy(asc(payments.createdAt)),
  ]);
  return {
    ...billFor(order, settings, catalogue),
    invoiceNo: order.invoiceNo ?? "",
    at: new Date().toISOString(),
    paidPaise: order.paidPaise,
    payments: paid,
    voidedAt: null,
    ...(order.extras ? { extras: order.extras } : {}),
  };
}

/** The order's latest invoice, cancelled or not. */
export async function getInvoice(orderId: string): Promise<InvoiceDoc> {
  const [order] = await db().select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound("That order");
  const [invoice] = await db().select().from(invoices).where(eq(invoices.orderId, orderId)).orderBy(desc(invoices.createdAt)).limit(1);
  if (!invoice) throw notFound("That invoice");
  const paid = await db().select({ method: payments.method, amountPaise: payments.amountPaise }).from(payments).where(eq(payments.orderId, orderId)).orderBy(asc(payments.createdAt));
  return {
    ...(await snapshotOf(invoice.snapshot, order.orderNo)),
    invoiceNo: invoice.invoiceNo,
    at: invoice.createdAt.toISOString(),
    paidPaise: order.paidPaise,
    payments: paid,
    voidedAt: invoice.voidedAt?.toISOString() ?? null,
    ...(order.extras ? { extras: order.extras } : {}),
    ...(await portalPrint(invoice.compliance)),
  };
}

/** What is printed once a portal has answered. A record cancelled there is not printed. */
export async function portalPrint(c: Compliance | null): Promise<Pick<InvoiceDoc, "einvoice" | "ewayBill">> {
  const irn = c?.einvoice && !c.einvoice.cancelled ? c.einvoice : null;
  const eway = c?.eway && !c.eway.cancelled ? c.eway : null;
  return {
    einvoice: irn ? { irn: irn.irn, ackNo: irn.ackNo, ackDate: irn.ackDate, qr: irn.signedQr ? await QRCode.toDataURL(irn.signedQr, { margin: 1, errorCorrectionLevel: "M", width: 480 }) : "" } : null,
    ewayBill: eway ? { ewbNo: eway.ewbNo, date: eway.date, validUntil: eway.validUntil } : null,
  };
}
