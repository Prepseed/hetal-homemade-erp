/**
 * E-invoices and e-way bills. No portal API is connected: `portalFile` builds the JSON a person uploads on the portal,
 * and what the portal answers is recorded against the invoice. A direct API provider would take the same objects from
 * portalPayloads and record the answers through `withIrn` and `withEway`. A cancelled invoice keeps its record.
 */
import {
  DELIVERY_LINE,
  GST_STATES,
  billTax,
  cityIn,
  einvoiceApplies,
  ewaySuggested,
  onPortal,
  pincodeIn,
  portalStates,
  portalWarning,
  readSignedQr,
  todayIso,
  type Bill,
  type Catalogue,
  type Compliance,
  type CreditNoteRecord,
  type ComplianceDetails,
  type InvoiceCompliance,
  type InvoiceSnapshot,
  type OrderCompliance,
  type PortalFile,
  type PortalFileKind,
  type PortalImport,
  type PortalQueue,
  type PortalRow,
  type ReturnLine,
  type Settings,
  type complianceActionSchema,
} from "@hetal/core";
import { and, asc, between, desc, eq, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { invoices, orderEvents, orders, salesReturns } from "../db/schema";
import { AppError, conflict, invalid, notFound } from "../http/errors";
import { changed, notice } from "../realtime";
import { audit, diff, type By, type FieldSpec } from "./audit";
import { getCatalogue } from "./catalogue";
import { snapshotOf } from "./invoicing";
import { orderPath } from "./notices";
import { EWAY_VERSION, einvoiceJson, ewayByIrnJson, ewayJson, type Built, type PortalInvoice } from "./portalPayloads";
import { getSettings } from "./settings";
import { endOfDay, startOfDay } from "./util";

type InvoiceRow = typeof invoices.$inferSelect;
type NoteRow = typeof salesReturns.$inferSelect;
type OrderRow = typeof orders.$inferSelect;
type Seller = PortalInvoice["seller"];
type Action = z.output<typeof complianceActionSchema>;

interface Shop {
  settings: Settings;
  catalogue: Catalogue;
}

const shopOf = async (executor: Executor = db()): Promise<Shop> => ({ settings: await getSettings(executor), catalogue: await getCatalogue(executor) });

/* ---------------------------------------------------------------- what the invoice already says */

const town = (address: string) => cityIn(address, Object.values(GST_STATES));
const squash = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The shop as this invoice names it, with the town and pincode from Settings, or from the address itself. */
function sellerOf(snapshot: InvoiceSnapshot, settings: Settings): Seller {
  const { name, gstin, address, stateCode } = snapshot.seller;
  return { name, gstin, address, stateCode, city: settings.city || town(address), pincode: settings.pincode || pincodeIn(address) };
}

/** The buyer's address from the invoice, and the order's delivery address when the goods go somewhere else. */
function prefill(snapshot: InvoiceSnapshot, order: OrderRow, seller: Seller): ComplianceDetails {
  const { buyer } = snapshot;
  const address = buyer.address || order.address || "";
  const delivered = order.fulfilment === "delivery" ? (order.address ?? "") : "";
  const [a, b] = [squash(address), squash(delivered)];
  const elsewhere = b && !a.includes(b) && !b.includes(a);
  const pin = pincodeIn(delivered);
  // Pincodes that start alike are in the same state; otherwise take it to be the buyer's, and let the person change it.
  const stateCode = pin && pin.slice(0, 2) === seller.pincode.slice(0, 2) ? seller.stateCode : buyer.stateCode;
  return {
    address,
    city: town(address),
    pincode: pincodeIn(address),
    shipTo: elsewhere ? { name: "", address: delivered, city: town(delivered), pincode: pin, stateCode } : null,
    transportMode: "road",
    vehicleNo: "",
    transporterId: "",
    transporterName: "",
    transDocNo: "",
    transDocDate: "",
    distanceKm: 0,
  };
}

function inputOf(invoice: InvoiceRow, snapshot: InvoiceSnapshot, seller: Seller, details: ComplianceDetails): PortalInvoice {
  return { invoiceNo: invoice.invoiceNo, at: invoice.createdAt, buyer: snapshot.buyer, bill: snapshot.bill, seller, details };
}

async function viewOf(invoice: InvoiceRow, order: OrderRow, shop: Shop): Promise<InvoiceCompliance> {
  const snapshot = await snapshotOf(invoice.snapshot, order.orderNo, shop);
  const c = invoice.compliance ?? {};
  const live = !invoice.voidedAt;
  const { settings } = shop;
  const states = portalStates(c, {
    einvoice: live && einvoiceApplies(settings.einvoiceEnabled, snapshot.buyer.type),
    eway: live && ewaySuggested(invoice.totalPaise, settings.ewayThresholdPaise),
  });
  const seller = sellerOf(snapshot, settings);
  const details = c.details ?? prefill(snapshot, order, seller);
  const input = inputOf(invoice, snapshot, seller, details);
  return {
    invoiceId: invoice.id,
    invoiceNo: invoice.invoiceNo,
    at: invoice.createdAt.toISOString(),
    voidedAt: invoice.voidedAt?.toISOString() ?? null,
    orderNo: order.orderNo,
    ref: encryptId(order.id),
    channel: order.channel as InvoiceCompliance["channel"],
    source: order.source as InvoiceCompliance["source"],
    buyer: snapshot.buyer.type === "gst" ? snapshot.buyer.company : snapshot.buyer.name,
    gstin: snapshot.buyer.gstin,
    totalPaise: invoice.totalPaise,
    ...states,
    onPortal: onPortal(c),
    einvoiceProblems: states.einvoice === "waiting" ? einvoiceJson(input).problems : [],
    ewayProblems: states.eway === "waiting" ? ewayJson(input).problems : [],
    details,
    detailsSaved: Boolean(c.details),
    stateCode: snapshot.buyer.stateCode,
    einvoiceRecord: c.einvoice ?? null,
    ewayRecord: c.eway ?? null,
  };
}

/* ---------------------------------------------------------------- credit notes, which name their invoice */

/** A note's lines as the bill the portal file is built from. It has no discount of its own: the lines are already net. */
function noteBill(lines: readonly ReturnLine[], interState: boolean): Bill {
  const billed = lines.map((l) => {
    const { amountPaise, gstRate, qty, ratePaise } = l;
    return { title: l.name, detail: l.detail ?? "", hsn: l.hsn, gstRate, boxes: qty, ratePaise, amountPaise, discountPaise: 0, ...billTax(amountPaise, gstRate, interState), totalPaise: amountPaise };
  });
  const total = (of: (line: (typeof billed)[number]) => number) => billed.reduce((sum, line) => sum + of(line), 0);
  // The delivery charge is a service, not goods: the portal wants it apart, as on the invoice.
  const fee = lines.findIndex((l) => l.lineId === DELIVERY_LINE);
  const delivery = billed[fee] ?? null;
  const [cgstPaise, sgstPaise, igstPaise] = [total((l) => l.cgstPaise), total((l) => l.sgstPaise), total((l) => l.igstPaise)];
  return {
    lines: billed.filter((_, i) => i !== fee),
    delivery,
    itemsPaise: total((l) => l.totalPaise) - (delivery?.totalPaise ?? 0),
    discountPaise: 0,
    taxablePaise: total((l) => l.taxablePaise),
    cgstPaise,
    sgstPaise,
    igstPaise,
    taxPaise: cgstPaise + sgstPaise + igstPaise,
    totalPaise: total((l) => l.totalPaise),
    interState,
    // The portal file takes the lines and the totals only.
    summary: [],
  };
}

const recordOf = (invoice: InvoiceRow, returnNo: string): CreditNoteRecord => invoice.compliance?.creditNotes?.[returnNo] ?? {};
const withNote = (c: Compliance, returnNo: string, record: CreditNoteRecord): Compliance => ({ ...c, creditNotes: { ...c.creditNotes, [returnNo]: record } });

/** The note as a portal document. It goes out to the invoice's buyer; nothing is sent to a delivery address. */
function noteInput(note: NoteRow, invoice: InvoiceRow, snapshot: InvoiceSnapshot, seller: Seller, details: ComplianceDetails): PortalInvoice {
  return {
    invoiceNo: note.returnNo,
    at: note.createdAt,
    buyer: snapshot.buyer,
    bill: noteBill(note.lines, snapshot.buyer.stateCode !== snapshot.seller.stateCode),
    seller,
    details: { ...details, shipTo: null },
    against: { invoiceNo: invoice.invoiceNo, at: invoice.createdAt },
  };
}

async function noteViewOf(note: NoteRow, invoice: InvoiceRow, order: OrderRow, shop: Shop): Promise<InvoiceCompliance> {
  const snapshot = await snapshotOf(invoice.snapshot, order.orderNo, shop);
  const record = recordOf(invoice, note.returnNo);
  // The same record in the shape an invoice keeps, so the same rules say where it stands.
  const kept: Compliance = { einvoice: record.einvoice, sent: record.sent ? { einvoice: record.sent } : undefined };
  const states = portalStates(kept, { einvoice: einvoiceApplies(shop.settings.einvoiceEnabled, snapshot.buyer.type), eway: false });
  const seller = sellerOf(snapshot, shop.settings);
  const details = invoice.compliance?.details ?? prefill(snapshot, order, seller);
  return {
    invoiceId: note.id,
    invoiceNo: note.returnNo,
    against: invoice.invoiceNo,
    at: note.createdAt.toISOString(),
    voidedAt: null,
    orderNo: order.orderNo,
    ref: encryptId(order.id),
    channel: order.channel as InvoiceCompliance["channel"],
    source: order.source as InvoiceCompliance["source"],
    buyer: snapshot.buyer.type === "gst" ? snapshot.buyer.company : snapshot.buyer.name,
    gstin: snapshot.buyer.gstin,
    totalPaise: note.totalPaise,
    ...states,
    onPortal: onPortal(kept),
    einvoiceProblems: states.einvoice === "waiting" ? einvoiceJson(noteInput(note, invoice, snapshot, seller, details)).problems : [],
    ewayProblems: [],
    details,
    detailsSaved: Boolean(invoice.compliance?.details),
    stateCode: snapshot.buyer.stateCode,
    einvoiceRecord: record.einvoice ?? null,
    ewayRecord: null,
  };
}

const rowOf = ({ details: _d, detailsSaved: _s, stateCode: _c, einvoiceRecord: _i, ewayRecord: _e, ...row }: InvoiceCompliance): PortalRow => row;

const joined = () => db().select({ invoice: invoices, order: orders }).from(invoices).innerJoin(orders, eq(invoices.orderId, orders.id));

/** The vehicle of the latest e-way bill, or of the latest one asked for. */
async function lastVehicle(): Promise<string> {
  const rows = await db().select({ compliance: invoices.compliance }).from(invoices).where(isNotNull(invoices.compliance)).orderBy(desc(invoices.createdAt)).limit(100);
  let found = { at: "", vehicle: "" };
  for (const { compliance: c } of rows) {
    const vehicle = c?.eway?.vehicleNo || c?.details?.vehicleNo || "";
    const at = c?.eway?.at ?? c?.sent?.eway ?? "";
    if (vehicle && (!found.vehicle || at > found.at)) found = { at, vehicle };
  }
  return found.vehicle;
}

/** An order's live invoice, then cancelled ones that have a portal record. */
export async function orderCompliance(orderId: string): Promise<OrderCompliance> {
  const shop = await shopOf();
  const rows = await joined().where(eq(invoices.orderId, orderId)).orderBy(desc(invoices.createdAt));
  const shown = rows.filter(({ invoice: i }) => !i.voidedAt || i.compliance?.einvoice || i.compliance?.eway || i.compliance?.sent);
  shown.sort((a, z) => Number(Boolean(a.invoice.voidedAt)) - Number(Boolean(z.invoice.voidedAt)));
  const notes = await db().select().from(salesReturns).where(eq(salesReturns.orderId, orderId)).orderBy(desc(salesReturns.createdAt));
  const credit = await Promise.all(
    notes.flatMap((note) => {
      const found = rows.find((r) => r.invoice.invoiceNo === note.invoiceNo);
      return found ? [noteViewOf(note, found.invoice, found.order, shop)] : [];
    }),
  );
  return {
    einvoiceEnabled: shop.settings.einvoiceEnabled,
    ewayThresholdPaise: shop.settings.ewayThresholdPaise,
    lastVehicle: await lastVehicle(),
    shopPincode: shop.settings.pincode || pincodeIn(shop.settings.address),
    invoices: await Promise.all(shown.map((r) => viewOf(r.invoice, r.order, shop))),
    creditNotes: credit.filter((n) => n.einvoice !== "not_needed" || n.onPortal.length),
  };
}

/** What still waits for a portal in a period, and everything cancelled here that is still live there. */
export async function portalQueue(range: { from: string; to: string }): Promise<PortalQueue> {
  const shop = await shopOf();
  const live = await joined()
    .where(and(isNull(invoices.voidedAt), gte(invoices.createdAt, startOfDay(range.from)), lt(invoices.createdAt, endOfDay(range.to))))
    .orderBy(asc(invoices.createdAt));
  const cancelled = await joined()
    .where(and(isNotNull(invoices.voidedAt), isNotNull(invoices.compliance)))
    .orderBy(asc(invoices.createdAt));
  const rows = (list: typeof live) => Promise.all(list.map(async (r) => rowOf(await viewOf(r.invoice, r.order, shop))));
  // Credit notes given in the period.
  const notes = await db()
    .select({ note: salesReturns, invoice: invoices, order: orders })
    .from(salesReturns)
    .innerJoin(invoices, eq(invoices.invoiceNo, salesReturns.invoiceNo))
    .innerJoin(orders, eq(orders.id, salesReturns.orderId))
    .where(between(salesReturns.date, range.from, range.to))
    .orderBy(asc(salesReturns.createdAt));
  const credit = await Promise.all(notes.map(async (r) => rowOf(await noteViewOf(r.note, r.invoice, r.order, shop))));
  return {
    einvoiceEnabled: shop.settings.einvoiceEnabled,
    ewayThresholdPaise: shop.settings.ewayThresholdPaise,
    waiting: [...(await rows(live)), ...credit].filter((r) => r.einvoice === "waiting" || r.eway === "waiting"),
    toCancel: await rows(cancelled.filter((r) => onPortal(r.invoice.compliance).length)),
  };
}

/* ---------------------------------------------------------------- recording */

const moduleOf = (order: OrderRow) => (order.channel === "pos" ? "bill" : "order");
const save = (tx: Tx, id: string, compliance: Compliance) => tx.update(invoices).set({ compliance }).where(eq(invoices.id, id));

const DETAIL_FIELDS: Record<keyof ComplianceDetails, FieldSpec> = {
  address: { label: "Buyer address" },
  city: { label: "Buyer city" },
  pincode: { label: "Buyer pincode" },
  shipTo: {
    label: "Delivery address for the portal",
    show: (v) => {
      const s = v as ComplianceDetails["shipTo"] | undefined;
      return s ? [s.name, s.address, s.city, s.pincode, GST_STATES[s.stateCode as keyof typeof GST_STATES]].filter(Boolean).join(", ") : "";
    },
  },
  transportMode: { label: "Transport" },
  vehicleNo: { label: "Vehicle" },
  transporterId: { label: "Transporter ID" },
  transporterName: { label: "Transporter" },
  transDocNo: { label: "Transport document" },
  transDocDate: { label: "Transport document date" },
  distanceKm: { label: "Distance (km)" },
};

/** The same IRN again fills in what was missing, most often the signed QR. */
function withIrn(c: Compliance, next: { irn: string; ackNo: string; ackDate: string; signedQr: string }, by: string, what = "invoice"): Compliance {
  const old = c.einvoice;
  if (old && !old.cancelled && old.irn !== next.irn) throw conflict(`This ${what} already has another IRN. Mark that one cancelled first.`);
  if (old?.cancelled && old.irn === next.irn) throw conflict("That IRN is marked as cancelled");
  const same = old?.irn === next.irn ? old : undefined;
  return {
    ...c,
    einvoice: {
      irn: next.irn,
      ackNo: next.ackNo || same?.ackNo || "",
      ackDate: next.ackDate || same?.ackDate || "",
      signedQr: next.signedQr || same?.signedQr || "",
      by: same?.by ?? by,
      at: same?.at ?? new Date().toISOString(),
    },
  };
}

function withEway(c: Compliance, next: { ewbNo: string; date: string; validUntil: string; vehicleNo: string; transporterId: string }, by: string): Compliance {
  const old = c.eway;
  if (old && !old.cancelled && old.ewbNo !== next.ewbNo) throw conflict(`This invoice already has e-way bill ${old.ewbNo}. Mark it cancelled first.`);
  if (old?.cancelled && old.ewbNo === next.ewbNo) throw conflict("That e-way bill is marked as cancelled");
  if (next.validUntil && next.validUntil < next.date) throw invalid("Valid until is before the date of the bill", { validUntil: "Check this date" });
  const same = old?.ewbNo === next.ewbNo ? old : undefined;
  return { ...c, eway: { ...next, by: same?.by ?? by, at: same?.at ?? new Date().toISOString() } };
}

const irnChanges = (c: Compliance) => [
  { field: "IRN", from: "", to: c.einvoice!.irn },
  { field: "Acknowledgement", from: "", to: [c.einvoice!.ackNo, c.einvoice!.ackDate.replace("T", " ")].filter(Boolean).join(", ") },
  { field: "Signed QR", from: "", to: c.einvoice!.signedQr ? "Recorded" : "Not yet" },
];
const ewayChanges = (c: Compliance) => [
  { field: "E-way bill", from: "", to: c.eway!.ewbNo },
  { field: "Dated", from: "", to: c.eway!.date.replace("T", " ") },
  { field: "Valid until", from: "", to: c.eway!.validUntil.replace("T", " ") },
  { field: "Vehicle", from: "", to: c.eway!.vehicleNo },
];

async function locked(tx: Tx, invoiceId: string): Promise<{ invoice: InvoiceRow; order: OrderRow }> {
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update");
  if (!invoice) throw notFound("That invoice");
  const [order] = await tx.select().from(orders).where(eq(orders.id, invoice.orderId));
  return { invoice, order: order! };
}

/** The same actions on a credit note. Its portal details are its invoice's: the buyer is the same. */
async function actOnNote(tx: Tx, orderId: string, note: NoteRow, action: Action, user: By): Promise<void> {
  const [parent] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNo, note.invoiceNo));
  if (!parent || note.orderId !== orderId) throw notFound("That credit note");
  const { invoice, order } = await locked(tx, parent.id);
  const c: Compliance = invoice.compliance ?? {};
  const record = recordOf(invoice, note.returnNo);
  const entry = { module: moduleOf(order), recordId: order.id, label: note.returnNo } as const;
  const keep = (next: CreditNoteRecord) => save(tx, invoice.id, withNote(c, note.returnNo, next));

  if (action.action === "details") {
    const changes = diff(c.details ?? null, action.details, DETAIL_FIELDS);
    await save(tx, invoice.id, { ...c, details: action.details });
    if (changes.length) await audit(tx, user, { ...entry, action: "Portal details saved", changes });
  } else if (action.action === "irn") {
    const snapshot = await snapshotOf(invoice.snapshot, order.orderNo);
    if (snapshot.buyer.type !== "gst") throw invalid("Only a credit note to a business is registered");
    if (action.signedQr) {
      const qr = readSignedQr(action.signedQr);
      const message = !qr ? "That is not the signed QR text of an e-invoice" : qr.docNo !== note.returnNo ? `That QR belongs to ${qr.docNo}` : qr.irn !== action.irn ? "That QR carries a different IRN" : "";
      if (message) throw invalid(message, { signedQr: message });
    }
    const next = withIrn({ einvoice: record.einvoice }, action, user.name, "credit note");
    await keep({ ...record, einvoice: next.einvoice });
    await audit(tx, user, { ...entry, action: "IRN recorded", changes: irnChanges(next) });
  } else if (action.action === "eway") {
    throw invalid("A credit note has no e-way bill");
  } else {
    const changes = [{ field: "Note", from: "", to: action.note }];
    if (action.which === "file") {
      if (!record.sent) throw conflict("There is no downloaded file to clear");
      await keep({ einvoice: record.einvoice });
      await audit(tx, user, { ...entry, action: "Marked as not on the portal", changes });
      return;
    }
    if (action.which !== "einvoice" || !record.einvoice || record.einvoice.cancelled) throw conflict("There is no IRN standing on this credit note");
    await keep({ ...record, einvoice: { ...record.einvoice, cancelled: { at: new Date().toISOString(), by: user.name, how: "portal", note: action.note } } });
    await audit(tx, user, { ...entry, action: "IRN marked cancelled on the portal", changes });
  }
}

export async function actOnCompliance(orderId: string, action: Action, user: By): Promise<OrderCompliance> {
  await db().transaction(async (tx) => {
    // The id is an invoice's, or a credit note's.
    const [credit] = await tx.select().from(salesReturns).where(eq(salesReturns.id, action.invoiceId));
    if (credit) return actOnNote(tx, orderId, credit, action, user);
    const { invoice, order } = await locked(tx, action.invoiceId);
    if (order.id !== orderId) throw notFound("That invoice");
    const c: Compliance = invoice.compliance ?? {};
    const entry = { module: moduleOf(order), recordId: order.id, label: invoice.invoiceNo } as const;

    if (action.action === "details") {
      if (invoice.voidedAt) throw conflict("This invoice was cancelled");
      const changes = diff(c.details ?? null, action.details, DETAIL_FIELDS);
      await save(tx, invoice.id, { ...c, details: action.details });
      if (changes.length) await audit(tx, user, { ...entry, action: "Portal details saved", changes });
    } else if (action.action === "irn") {
      const snapshot = await snapshotOf(invoice.snapshot, order.orderNo);
      if (snapshot.buyer.type !== "gst") throw invalid("An e-invoice is only for a GST invoice to a business");
      if (action.signedQr) {
        const qr = readSignedQr(action.signedQr);
        const message = !qr
          ? "That is not the signed QR text of an e-invoice"
          : qr.docNo !== invoice.invoiceNo
            ? `That QR belongs to invoice ${qr.docNo}`
            : qr.irn !== action.irn
              ? "That QR carries a different IRN"
              : "";
        if (message) throw invalid(message, { signedQr: message });
      }
      const next = withIrn(c, action, user.name);
      await save(tx, invoice.id, next);
      await audit(tx, user, { ...entry, action: "IRN recorded", changes: irnChanges(next) });
    } else if (action.action === "eway") {
      const { ewbNo, date, validUntil, vehicleNo, transporterId } = action;
      const next = withEway(c, { ewbNo, date, validUntil, vehicleNo, transporterId }, user.name);
      await save(tx, invoice.id, next);
      await audit(tx, user, { ...entry, action: "E-way bill recorded", changes: ewayChanges(next) });
    } else {
      const { which, how, note } = action;
      const reason = { field: "Note", from: "", to: note };
      if (which === "file") {
        if (!c.sent) throw conflict("There is no downloaded file to clear");
        const { sent: _sent, ...rest } = c;
        await save(tx, invoice.id, rest);
        await audit(tx, user, { ...entry, action: "Marked as not on the portal", changes: [reason] });
        return;
      }
      const record = c[which];
      const what = which === "einvoice" ? "IRN" : "e-way bill";
      if (!record || record.cancelled) throw conflict(`There is no ${what} standing on this invoice`);
      if (which === "eway" && how !== "portal") throw invalid("An e-way bill is cancelled on the portal");
      if (which === "einvoice" && how === "portal" && c.eway && !c.eway.cancelled) throw conflict("Mark the e-way bill cancelled first: the portal does not cancel an IRN while its e-way bill stands");
      const cancelled = { at: new Date().toISOString(), by: user.name, how, note };
      // The file that went up for the cancelled e-way bill is accounted for. A later one is noted afresh.
      const sent = which === "eway" ? { ...c.sent, eway: undefined } : c.sent;
      await save(tx, invoice.id, { ...c, sent, [which]: { ...record, cancelled } });
      const title = how === "credit_note" ? "IRN closed by a credit note" : `${which === "einvoice" ? "IRN" : "E-way bill"} marked cancelled on the portal`;
      await audit(tx, user, { ...entry, action: title, changes: [reason] });
    }
  });
  changed("orders");
  return orderCompliance(orderId);
}

/* ---------------------------------------------------------------- the files */

const FILE_PREFIX: Record<PortalFileKind, string> = { einvoice: "einvoice", eway: "eway-bill", eway_irn: "eway-bill-from-irn" };
/** The most the bulk-upload pages accept. */
const MAX_FILE_BYTES = 2_000_000;

/** Why this invoice cannot go into this file, apart from what the builder finds. */
function refusal(kind: PortalFileKind, invoice: InvoiceRow): string {
  const c = invoice.compliance ?? {};
  if (invoice.voidedAt) return "This invoice was cancelled.";
  if (kind === "einvoice") {
    if (c.einvoice?.cancelled) return "Its IRN was cancelled, and the portal does not take the same invoice number again. Cancel the invoice and make it again.";
    return c.einvoice ? "It already has an IRN." : "";
  }
  if (c.eway && !c.eway.cancelled) return `It already has e-way bill ${c.eway.ewbNo}.`;
  return kind === "eway_irn" && !(c.einvoice && !c.einvoice.cancelled) ? "Record its IRN first." : "";
}

/** The file to upload, for one invoice or many. Those not ready are left out and said why. */
export async function portalFile(kind: PortalFileKind, invoiceIds: string[], user: By): Promise<PortalFile> {
  const file = await db().transaction(async (tx): Promise<PortalFile> => {
    const shop = await shopOf(tx);
    const rows = await tx.select().from(invoices).where(inArray(invoices.id, invoiceIds)).orderBy(asc(invoices.createdAt)).for("update");
    const notes = await tx.select().from(salesReturns).where(inArray(salesReturns.id, invoiceIds)).orderBy(asc(salesReturns.createdAt));
    const parents = notes.length ? await tx.select().from(invoices).where(inArray(invoices.invoiceNo, notes.map((n) => n.invoiceNo))).for("update") : [];
    if (!rows.length && !notes.length) throw notFound("That invoice");
    const found = await tx.select().from(orders).where(inArray(orders.id, [...rows, ...notes].map((r) => r.orderId)));
    // What each invoice keeps, as it is added to: an invoice and its credit notes can go into one file.
    const latest = new Map<string, Compliance>([...rows, ...parents].map((r) => [r.id, r.compliance ?? {}]));
    const keep = async (id: string, next: Compliance) => {
      latest.set(id, next);
      await save(tx, id, next);
    };
    const byId = new Map(found.map((o) => [o.id, o]));
    const entries: Record<string, unknown>[] = [];
    const included: string[] = [];
    const skipped: PortalFile["skipped"] = [];

    for (const invoice of rows) {
      const order = byId.get(invoice.orderId)!;
      const c = latest.get(invoice.id)!;
      const snapshot = await snapshotOf(invoice.snapshot, order.orderNo, shop);
      const seller = sellerOf(snapshot, shop.settings);
      const details = c.details ?? prefill(snapshot, order, seller);
      const input = inputOf(invoice, snapshot, seller, details);
      const no = refusal(kind, invoice);
      const built: Built | null = no ? null : kind === "einvoice" ? einvoiceJson(input) : kind === "eway" ? ewayJson(input) : ewayByIrnJson(input, c.einvoice!.irn);
      if (!built || built.problems.length) {
        skipped.push({ invoiceNo: invoice.invoiceNo, problems: built ? built.problems : [no] });
        continue;
      }
      entries.push(built.json);
      included.push(invoice.invoiceNo);
      const sent = { ...c.sent, [kind === "einvoice" ? "einvoice" : "eway"]: new Date().toISOString() };
      // What went into the file is kept with the invoice.
      await keep(invoice.id, { ...c, details, sent });
      await audit(tx, user, { module: moduleOf(order), recordId: order.id, label: invoice.invoiceNo, action: kind === "einvoice" ? "E-invoice file downloaded" : "E-way bill file downloaded" });
    }

    for (const note of notes) {
      const invoice = parents.find((i) => i.invoiceNo === note.invoiceNo);
      if (!invoice) {
        skipped.push({ invoiceNo: note.returnNo, problems: ["Its invoice was not found."] });
        continue;
      }
      const order = byId.get(note.orderId)!;
      const c = latest.get(invoice.id)!;
      const record = c.creditNotes?.[note.returnNo] ?? {};
      const snapshot = await snapshotOf(invoice.snapshot, order.orderNo, shop);
      const seller = sellerOf(snapshot, shop.settings);
      const details = c.details ?? prefill(snapshot, order, seller);
      const no =
        kind !== "einvoice"
          ? "A credit note has no e-way bill."
          : record.einvoice
            ? record.einvoice.cancelled
              ? "Its IRN was cancelled, and the portal does not take the same number again."
              : "It already has an IRN."
            : "";
      const built = no ? null : einvoiceJson(noteInput(note, invoice, snapshot, seller, details));
      if (!built || built.problems.length) {
        skipped.push({ invoiceNo: note.returnNo, problems: built ? built.problems : [no] });
        continue;
      }
      entries.push(built.json);
      included.push(note.returnNo);
      await keep(invoice.id, withNote({ ...c, details }, note.returnNo, { ...record, sent: new Date().toISOString() }));
      await audit(tx, user, { module: moduleOf(order), recordId: order.id, label: note.returnNo, action: "E-invoice file downloaded" });
    }

    if (!entries.length) return { fileName: "", content: "", count: 0, skipped };
    const content = JSON.stringify(kind === "eway" ? { version: EWAY_VERSION, billLists: entries } : entries, null, 1);
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw invalid("Choose fewer invoices: the portal takes files up to 2 MB");
    const name = included.length === 1 ? included[0]!.replace(/[^A-Za-z0-9-]+/g, "-") : `${todayIso()}-${included.length}-${notes.length ? "documents" : "invoices"}`;
    return { fileName: `${FILE_PREFIX[kind]}-${name}.json`, content, count: entries.length, skipped };
  });
  if (file.count) changed("orders");
  return file;
}

/* ---------------------------------------------------------------- the portal's own file */

interface PortalAnswer {
  docNo: string;
  irn: string;
  ackNo: string;
  ackDate: string;
  signedQr: string;
  cancelled: boolean;
  ewbNo: string;
  ewbDate: string;
  ewbValidTill: string;
}

/** `2026-12-29 14:30:00` or `29/12/2026 02:30:00 PM`, as `2026-12-29T14:30`. */
function portalTime(value: unknown): string {
  const text = String(value ?? "").trim();
  const iso = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(text);
  if (iso) return `${iso[1]}T${iso[2]}`;
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::\d{2})?(?: ?([AP])M)?)?/i.exec(text);
  if (!dmy) return "";
  const [, day, month, year, hour = "0", minute = "00", half] = dmy;
  const h = half ? (Number(hour) % 12) + (half.toUpperCase() === "P" ? 12 : 0) : Number(hour);
  return `${year}-${month}-${day}T${String(h).padStart(2, "0")}:${minute}`;
}

/**
 * The layout of the files the portal gives back is not published, so they are not read by position: anything in the
 * file that carries a signed QR, or an IRN with its acknowledgement, is taken. Field names are the e-invoice API's.
 */
function answersIn(value: unknown, out: PortalAnswer[] = [], depth = 0): PortalAnswer[] {
  if (depth > 8 || out.length > 1000) return out;
  if (typeof value === "string") {
    if (/^\s*[[{]/.test(value)) {
      try {
        answersIn(JSON.parse(value), out, depth + 1);
      } catch {
        // Text that only looks like JSON.
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) answersIn(item, out, depth + 1);
    return out;
  }
  if (!value || typeof value !== "object") return out;
  const o = Object.fromEntries(Object.entries(value).map(([k, v]) => [k.toLowerCase(), v as unknown]));
  const word = (key: string) => (typeof o[key] === "string" || typeof o[key] === "number" ? String(o[key]).trim() : "");
  const signedQr = word("signedqrcode");
  if (!signedQr && !(word("irn") && word("ackno"))) {
    for (const child of Object.values(o)) answersIn(child, out, depth + 1);
    return out;
  }
  const qr = signedQr ? readSignedQr(signedQr) : null;
  const irn = (word("irn") || qr?.irn || "").toLowerCase();
  // A QR that does not go with the IRN beside it is not believed.
  const trusted = qr && qr.irn === irn ? qr : null;
  out.push({
    docNo: trusted?.docNo || word("docno"),
    irn,
    ackNo: word("ackno"),
    ackDate: portalTime(o.ackdt ?? o.ackdate),
    signedQr: trusted ? signedQr : "",
    cancelled: word("status").toUpperCase() === "CNL",
    ewbNo: word("ewbno"),
    ewbDate: portalTime(o.ewbdt),
    ewbValidTill: portalTime(o.ewbvalidtill),
  });
  return out;
}

/** An answer whose number is not an invoice's: a credit note's. */
async function readForNote(tx: Tx, a: PortalAnswer, user: By, result: PortalImport, skip: (why: string) => unknown): Promise<void> {
  const [note] = await tx.select().from(salesReturns).where(eq(salesReturns.returnNo, a.docNo));
  if (!note) return void skip("there is no such invoice or credit note here");
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.invoiceNo, note.invoiceNo)).for("update");
  if (!invoice || invoice.type !== "gst") return void skip("it is not against a GST invoice to a business");
  const [order] = await tx.select().from(orders).where(eq(orders.id, invoice.orderId));
  const record = recordOf(invoice, note.returnNo);
  const next = withIrn({ einvoice: record.einvoice }, a, user.name, "credit note");
  await save(tx, invoice.id, withNote(invoice.compliance ?? {}, note.returnNo, { ...record, einvoice: next.einvoice }));
  await audit(tx, user, { module: moduleOf(order!), recordId: order!.id, label: note.returnNo, action: "Portal file read", changes: irnChanges(next) });
  result.recorded.push(note.returnNo);
}

export async function importPortalResult(content: string, user: By): Promise<PortalImport> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    throw invalid("That is not a JSON file. Download the JSON from the portal, not the Excel or the PDF.");
  }
  const answers = answersIn(parsed);
  if (!answers.length) throw invalid("No IRN was found in that file");

  const result: PortalImport = { recorded: [], skipped: [] };
  for (const a of answers) {
    const name = a.docNo || `IRN ${a.irn.slice(0, 12)}…`;
    const skip = (why: string) => result.skipped.push(`${name}: ${why}`);
    if (!/^[0-9a-f]{64}$/.test(a.irn)) skip("the IRN is not complete");
    else if (a.cancelled) skip("the file shows it as cancelled");
    else if (!a.docNo) skip("the file does not say which invoice it is for");
    else {
      try {
        await db().transaction(async (tx) => {
          const [invoice] = await tx.select().from(invoices).where(eq(invoices.invoiceNo, a.docNo)).for("update");
          if (!invoice) return void (await readForNote(tx, a, user, result, skip));
          if (invoice.type !== "gst") return void skip("it is not a GST invoice to a business");
          const [order] = await tx.select().from(orders).where(eq(orders.id, invoice.orderId));
          const before = invoice.compliance ?? {};
          let next = withIrn(before, a, user.name);
          // Not one already on the invoice, standing or cancelled: that would refuse the whole row, QR and all.
          const newBill = /^\d{12}$/.test(a.ewbNo) && a.ewbDate && !(before.eway && (!before.eway.cancelled || before.eway.ewbNo === a.ewbNo));
          if (newBill) {
            const details = before.details;
            next = withEway(next, { ewbNo: a.ewbNo, date: a.ewbDate, validUntil: a.ewbValidTill, vehicleNo: details?.vehicleNo ?? "", transporterId: details?.transporterId ?? "" }, user.name);
          }
          await save(tx, invoice.id, next);
          await audit(tx, user, {
            module: moduleOf(order!),
            recordId: order!.id,
            label: invoice.invoiceNo,
            action: "Portal file read",
            changes: [...irnChanges(next), ...(newBill ? ewayChanges(next) : [])],
          });
          result.recorded.push(`${invoice.invoiceNo}${newBill ? " (IRN and e-way bill)" : ""}${invoice.voidedAt ? " (cancelled here: cancel it on the portal too)" : ""}`);
        });
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        skip(err.message);
      }
    }
  }
  if (result.recorded.length) changed("orders");
  return result;
}

/* ---------------------------------------------------------------- cancelling an invoice */

/**
 * Called in the transaction that cancels an order's invoice, before it is marked. The record stays with the cancelled
 * invoice; this notes in the order's history what must still be cancelled on a portal, and returns the notification to
 * send once the transaction is through.
 */
export async function warnOnVoid(tx: Tx, orderId: string, orderNo: string, by: By): Promise<(() => void) | undefined> {
  const standing = await tx.select({ invoiceNo: invoices.invoiceNo, compliance: invoices.compliance }).from(invoices).where(and(eq(invoices.orderId, orderId), isNull(invoices.voidedAt))).for("update");
  const affected = standing.filter((i) => onPortal(i.compliance).length);
  if (!affected.length) return;
  const numbers = affected.map((i) => i.invoiceNo).join(", ");
  const items = [...new Set(affected.flatMap((i) => onPortal(i.compliance)))];
  await tx.insert(orderEvents).values({ orderId, type: "portal", text: `Invoice ${numbers} is cancelled here. ${portalWarning(items)}`, userName: by.name });
  return () => notice(["billing"], { title: `Cancel on the GST portal · ${orderNo}`, body: `Invoice ${numbers} was cancelled.\nIt is still on the government portal.`, path: orderPath(orderId) });
}
