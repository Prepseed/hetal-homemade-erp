/**
 * E-invoicing and e-way bills: what is kept against an invoice, what the screens send, and the rules both sides use.
 * No portal API is connected. A JSON file is downloaded, uploaded by hand on the government portal, and what the
 * portal answers is recorded here.
 */
import { z } from "zod";
import type { InvoiceType, OrderChannel, OrderSource } from "./constants";
import { GSTIN_PATTERN } from "./gst";

export const EINVOICE_PORTAL = "https://einvoice1.gst.gov.in";
export const EWAY_PORTAL = "https://ewaybillgst.gov.in";

export const TRANSPORT_MODES = ["road", "rail", "air", "ship"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];
export const TRANSPORT_MODE_LABELS: Record<TransportMode, string> = { road: "Road", rail: "Rail", air: "Air", ship: "Ship" };

/* ---------------------------------------------------------------- what is kept */

export interface PortalAddress {
  address: string;
  city: string;
  pincode: string;
}

/** Where the goods go, when that is not the address the invoice is made out to. */
export interface ShipTo extends PortalAddress {
  name: string;
  stateCode: string;
}

/** What the portals ask for that the invoice itself does not hold. `PortalAddress` is the buyer's. */
export interface ComplianceDetails extends PortalAddress {
  shipTo: ShipTo | null;
  transportMode: TransportMode;
  vehicleNo: string;
  transporterId: string;
  transporterName: string;
  /** Lorry receipt, railway receipt, airway bill or bill of lading. */
  transDocNo: string;
  transDocDate: string;
  /** 0: the e-way bill portal works it out from the pincodes. */
  distanceKm: number;
}

export interface PortalCancel {
  at: string;
  by: string;
  how: "portal" | "credit_note";
  note: string;
}

export interface EInvoiceRecord {
  irn: string;
  ackNo: string;
  /** `YYYY-MM-DDTHH:mm`, India, as the portal shows it. */
  ackDate: string;
  /** The signed QR as the portal returns it; "" when it was not to hand. It is printed on the invoice as a code. */
  signedQr: string;
  by: string;
  at: string;
  cancelled?: PortalCancel;
}

export interface EwayRecord {
  ewbNo: string;
  date: string;
  /** "" for a bill with no vehicle yet (Part A only): it has no validity. */
  validUntil: string;
  vehicleNo: string;
  transporterId: string;
  by: string;
  at: string;
  cancelled?: PortalCancel;
}

/** A credit note is registered on the e-invoice portal in its own right, as document type CRN. It has no e-way bill. */
export interface CreditNoteRecord {
  einvoice?: EInvoiceRecord;
  /** When a file holding it was last downloaded. */
  sent?: string;
}

export interface Compliance {
  /** Credit notes against this invoice, by their number. */
  creditNotes?: Record<string, CreditNoteRecord>;
  details?: ComplianceDetails;
  einvoice?: EInvoiceRecord;
  eway?: EwayRecord;
  /** When a file for the portal was last downloaded: it may have been uploaded even if nothing is recorded yet. */
  sent?: { einvoice?: string; eway?: string };
}

/* ---------------------------------------------------------------- rules */

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The right shape and the right last character, so a mistyped GSTIN is caught before the portal refuses it. */
export function gstinValid(gstin: string): boolean {
  if (!GSTIN_PATTERN.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(gstin[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === gstin[14];
}

/** The last 6-digit pincode written in an address, or "". */
export function pincodeIn(address: string): string {
  const found = [...address.matchAll(/(?<!\d)([1-9]\d{2}) ?(\d{3})(?!\d)/g)].pop();
  return found ? `${found[1]}${found[2]}` : "";
}

/** A guess at the town from the wording beside the pincode, for the person to check. "" without a pincode. */
export function cityIn(address: string, notCities: readonly string[] = []): string {
  if (!pincodeIn(address)) return "";
  const skip = new Set(["india", ...notCities.map((n) => n.toLowerCase())]);
  const parts = address
    .split(/[,\n]/)
    .map((part) => part.replace(/(?<!\d)[1-9]\d{2} ?\d{3}(?!\d)/g, " ").replace(/\bpin(code)?\b/gi, " ").replace(/[-–—.:()]+/g, " ").replace(/\s+/g, " ").trim());
  for (const part of parts.reverse()) {
    if (part.length >= 3 && !/\d/.test(part) && !skip.has(part.toLowerCase())) return part.slice(0, 50);
  }
  return "";
}

export const cleanVehicleNo = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9/]/g, "");

/** The registration formats the e-way bill portal's own preparation tool accepts, and the BH series. */
const VEHICLE_PATTERNS = [
  /^[A-Z]{2}\d{2}[A-Z]{1,3}\d{4}$/,
  /^[A-Z]{2}\d{6}$/,
  /^[A-Z]{3}\d{4}$/,
  /^[A-Z]{2}\d{3}[A-Z]\d{4}$/,
  /^\d{2}BH\d{4}[A-Z]{1,2}$/,
  /^(DF|TR|TM|BP|NP)[0-9A-Z/]{4,13}$/,
];
export const vehicleNoValid = (value: string): boolean => value.length <= 15 && VEHICLE_PATTERNS.some((p) => p.test(value));

/** Invoice numbers the portals take: up to 16, capitals, digits, `/` and `-`, not starting with 0, `/` or `-`. */
export const PORTAL_DOC_NO = /^[A-Z1-9][A-Z0-9/-]{0,15}$/;

/** What an e-invoice's signed QR says, or null when the text is not one. The signature is not checked here. */
export function readSignedQr(qr: string): { irn: string; docNo: string } | null {
  try {
    const body = qr.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(body)) as { data?: unknown };
    const data = (typeof payload.data === "string" ? JSON.parse(payload.data) : payload.data) as { Irn?: string; DocNo?: string } | undefined;
    return data?.Irn && data.DocNo ? { irn: String(data.Irn).toLowerCase(), docNo: String(data.DocNo) } : null;
  } catch {
    return null;
  }
}

/** E-invoicing is for invoices to a business, and only once it is switched on. */
export const einvoiceApplies = (enabled: boolean, type: InvoiceType): boolean => enabled && type === "gst";

/** Above the limit an e-way bill is asked for; it can still be made below it. */
export const ewaySuggested = (totalPaise: number, thresholdPaise: number): boolean => totalPaise > thresholdPaise;

export type PortalState = "not_needed" | "waiting" | "done" | "cancelled";

export function portalStates(c: Compliance | null | undefined, needs: { einvoice: boolean; eway: boolean }): { einvoice: PortalState; eway: PortalState } {
  const state = (record: { cancelled?: PortalCancel } | undefined, wanted: boolean): PortalState => (record ? (record.cancelled ? "cancelled" : "done") : wanted ? "waiting" : "not_needed");
  // A cancelled e-way bill can be made again, so goods that still need one are still waiting. A cancelled IRN cannot.
  const eway = c?.eway?.cancelled && needs.eway ? "waiting" : state(c?.eway, needs.eway);
  return { einvoice: state(c?.einvoice, needs.einvoice), eway };
}

/** "file": nothing was recorded, but a file was downloaded and may have gone up. */
export type PortalItem = "einvoice" | "eway" | "file";

/** What is, or may be, live on a government portal for this invoice. */
export function onPortal(c: Compliance | null | undefined): PortalItem[] {
  const items: PortalItem[] = [];
  if (c?.eway && !c.eway.cancelled) items.push("eway");
  if (c?.einvoice && !c.einvoice.cancelled) items.push("einvoice");
  if ((c?.sent?.einvoice && !c.einvoice) || (c?.sent?.eway && (!c.eway || c.eway.cancelled))) items.push("file");
  return items;
}

/** What to tell someone who is about to cancel, or has cancelled, an invoice. "" when there is nothing on a portal. */
export function portalWarning(items: readonly PortalItem[]): string {
  const out: string[] = [];
  if (items.includes("eway")) out.push("Cancel its e-way bill on the e-way bill portal (allowed for 24 hours after it is made).");
  if (items.includes("einvoice"))
    out.push(`Cancel its IRN on the e-invoice portal within 24 hours of getting it${items.includes("eway") ? ", after the e-way bill" : ""}; after that, raise a credit note.`);
  if (items.includes("file")) out.push("A portal file was downloaded for it: if it was uploaded, cancel it on the portal too.");
  return out.join(" ");
}

export const THRESHOLD_NOTE = "E-invoicing is compulsory above ₹5 crore yearly turnover, and an e-way bill is usually needed above ₹50,000. Both limits come from third-party sources: confirm them with your accountant.";

/* ---------------------------------------------------------------- what the screens send */

const text = (max: number) => z.string().trim().max(max).default("");
const pincode = z
  .string()
  .default("")
  .transform((v) => v.replace(/\s/g, ""))
  .refine((v) => !v || /^[1-9]\d{5}$/.test(v), "Enter the 6-digit pincode");
const vehicleNo = z
  .string()
  .max(30)
  .default("")
  .transform(cleanVehicleNo)
  .refine((v) => !v || vehicleNoValid(v), "Enter the vehicle number as on its plate, like GJ01AB1234");
const transporterId = z
  .string()
  .default("")
  .transform((v) => v.toUpperCase().replace(/\s/g, ""))
  .refine((v) => !v || /^\d{2}[A-Z0-9]{13}$/.test(v), "The transporter ID is 15 characters (their GSTIN or enrolment number)");
const dateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose the date and time");

export const complianceDetailsSchema = z.object({
  address: text(500),
  city: text(50),
  pincode,
  shipTo: z
    .object({ name: text(100), address: text(500), city: text(50), pincode, stateCode: z.string().regex(/^(\d{2})?$/).default("") })
    .nullable()
    .default(null),
  transportMode: z.enum(TRANSPORT_MODES).default("road"),
  vehicleNo,
  transporterId,
  transporterName: text(100),
  transDocNo: z
    .string()
    .trim()
    .default("")
    .refine((v) => /^[A-Za-z0-9/-]{0,15}$/.test(v), "Up to 15 letters, digits, / or -"),
  transDocDate: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date")]).default(""),
  distanceKm: z.number().int().min(0).max(4000, "The portal takes up to 4000 km").default(0),
});
export type ComplianceDetailsInput = z.input<typeof complianceDetailsSchema>;

const invoiceId = z.uuid();

/** `POST /api/orders/{id}/compliance` */
export const complianceActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("details"), invoiceId, details: complianceDetailsSchema }),
  z.object({
    action: z.literal("irn"),
    invoiceId,
    irn: z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/, "The IRN is 64 letters and numbers: copy the whole of it"),
    ackNo: z.string().trim().regex(/^\d{5,20}$/, "Enter the acknowledgement number"),
    ackDate: dateTime,
    signedQr: z
      .string()
      .trim()
      .max(5000)
      .default("")
      .refine((v) => !v || /^[\w-]+\.[\w-]+\.[\w-]+$/.test(v), "That is not the whole signed QR text"),
  }),
  z.object({
    action: z.literal("eway"),
    invoiceId,
    ewbNo: z
      .string()
      .transform((v) => v.replace(/\s/g, ""))
      .refine((v) => /^\d{12}$/.test(v), "The e-way bill number is 12 digits"),
    date: dateTime,
    validUntil: z.union([z.literal(""), dateTime]).default(""),
    vehicleNo,
    transporterId,
  }),
  z.object({ action: z.literal("cancelled"), invoiceId, which: z.enum(["einvoice", "eway", "file"]), how: z.enum(["portal", "credit_note"]).default("portal"), note: text(300) }),
]);
export type ComplianceAction = z.input<typeof complianceActionSchema>;

/** `eway_irn`: the e-way bill made from an IRN, uploaded on the e-invoice portal. */
export const PORTAL_FILE_KINDS = ["einvoice", "eway", "eway_irn"] as const;
export type PortalFileKind = (typeof PORTAL_FILE_KINDS)[number];
export const portalFilesSchema = z.object({ kind: z.enum(PORTAL_FILE_KINDS), invoiceIds: z.array(invoiceId).min(1, "Choose at least one invoice").max(200, "Choose 200 invoices at most") });

/** A file downloaded from the portal, as text. */
export const portalResultSchema = z.object({ content: z.string().min(2, "That file is empty").max(2_500_000, "That file is too big") });

/** Added to the settings body. */
export const complianceSettingsShape = {
  city: z.string().trim().max(50).optional(),
  pincode: z.string().trim().regex(/^([1-9]\d{5})?$/, "Enter the 6-digit pincode").optional(),
  einvoiceEnabled: z.boolean().optional(),
  ewayThresholdPaise: z.number().int().min(0).max(10_000_000_000).optional(),
};

/* ---------------------------------------------------------------- what the server answers */

/** One invoice and where it stands with the portals. */
export interface PortalRow {
  invoiceId: string;
  invoiceNo: string;
  at: string;
  voidedAt: string | null;
  orderNo: string;
  ref: string;
  channel: OrderChannel;
  source: OrderSource;
  buyer: string;
  gstin: string;
  totalPaise: number;
  einvoice: PortalState;
  eway: PortalState;
  onPortal: PortalItem[];
  /** Set on a credit note: the invoice it corrects. `invoiceId` and `invoiceNo` are then the note's own. */
  against?: string;
  /** What to fix before each file can be made; empty when it is ready, or not needed. */
  einvoiceProblems: string[];
  ewayProblems: string[];
}

export interface InvoiceCompliance extends PortalRow {
  /** As saved, else filled in from the invoice and the order for the person to check. */
  details: ComplianceDetails;
  detailsSaved: boolean;
  /** The buyer's state: where the supply is made. */
  stateCode: string;
  einvoiceRecord: EInvoiceRecord | null;
  ewayRecord: EwayRecord | null;
}

/** `GET /api/orders/{id}/compliance`: the live invoice first, then cancelled ones with something left on a portal. */
export interface OrderCompliance {
  einvoiceEnabled: boolean;
  ewayThresholdPaise: number;
  /** The vehicle last used, offered for the next e-way bill. */
  lastVehicle: string;
  /** Goods staying in this pincode need their distance typed in. */
  shopPincode: string;
  invoices: InvoiceCompliance[];
  /** Credit notes of this order that the e-invoice portal is owed, or has. */
  creditNotes: InvoiceCompliance[];
}

/** `GET /api/compliance/pending` */
export interface PortalQueue {
  einvoiceEnabled: boolean;
  ewayThresholdPaise: number;
  /** Invoices of the period that still wait for an e-invoice or an e-way bill. */
  waiting: PortalRow[];
  /** Cancelled invoices, of any date, that are still live on a portal. */
  toCancel: PortalRow[];
}

export interface PortalFile {
  fileName: string;
  content: string;
  count: number;
  skipped: { invoiceNo: string; problems: string[] }[];
}

export interface PortalImport {
  recorded: string[];
  skipped: string[];
}
