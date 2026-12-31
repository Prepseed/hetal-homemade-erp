/** Materials and finished stock: request bodies and the shapes the API answers with. */
import { z } from "zod";
import { MATERIAL_KINDS, STOCK_KINDS, type Category, type MaterialKind, type StockKind, type StockReason } from "./constants";
import type { AvailabilityRow } from "./erp";
import { isoDate, codeSchema } from "./schemas";
import { UNIT_KINDS, type UnitKind } from "./units";

/* ---------------------------------------------------------------- what is sent */

/** Base units (grams, millilitres, pieces). */
const quantity = z.number().int().min(0).max(100_000_000, "That is too much");
const taken = z.number().int().min(1, "Enter the quantity").max(100_000_000, "That is too much");
/** Paise for one kg, litre or piece. */
const rate = z.number().int().min(0).max(100_000_000);
const optionalDate = z.union([z.literal(""), isoDate]).default("");
const note = z.string().trim().max(300).default("");

export const materialSchema = z.object({
  name: z.string().trim().min(2, "Enter the name").max(80),
  kind: z.enum(MATERIAL_KINDS),
  unit: z.enum(UNIT_KINDS),
  minQty: quantity.nullable(),
  reorderQty: quantity.nullable(),
  supplierId: z.uuid().nullable(),
  hsn: z.string().trim().max(10),
  gstRate: z.number().min(0).max(40),
  notes: z.string().trim().max(500),
  isActive: z.boolean(),
  code: codeSchema.optional(),
  /** Only when adding: what is already in the shop. */
  opening: z.object({ qty: taken, ratePaise: rate }).nullable().optional(),
});
export type MaterialInput = z.input<typeof materialSchema>;

const item = { kind: z.enum(STOCK_KINDS), itemId: z.uuid() };

/** Stock entered by hand: what was already there, what a count found, and what had to be thrown away. */
export const stockEntrySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("opening"), ...item, qty: taken, ratePaise: rate, receivedOn: optionalDate, expiresOn: optionalDate, note }),
  z.object({ action: z.literal("count"), ...item, countedQty: quantity, note }),
  z.object({ action: z.literal("waste"), ...item, qty: taken, batchId: z.uuid().nullable().default(null), note: z.string().trim().min(3, "Say what happened").max(300) }),
]);
export type StockEntry = z.input<typeof stockEntrySchema>;
export type StockAction = StockEntry["action"];

/** Opening stock for many items at once, saved together. `receivedOn` is the day the shelves were counted. */
export const openingStockSchema = z.object({
  receivedOn: optionalDate,
  rows: z
    .array(z.object({ ...item, qty: taken, ratePaise: rate, expiresOn: optionalDate }))
    .min(1, "Type a quantity for at least one item")
    .max(1000),
});
export type OpeningStockInput = z.input<typeof openingStockSchema>;

/** The low-stock level of one item or many; null takes the warning away. */
export const stockLevelsSchema = z.object({ levels: z.array(z.object({ ...item, minQty: quantity.nullable() })).min(1, "Choose an item").max(500) });
export type StockLevelsInput = z.input<typeof stockLevelsSchema>;

/* ---------------------------------------------------------------- what comes back */

/** One batch still in stock: what is left of it and what it cost. */
export interface StockBatch {
  id: string;
  /** Base units left. */
  qty: number;
  costPaise: number;
  /** For one kg, litre or piece. */
  ratePaise: number;
  receivedAt: string;
  expiresOn: string | null;
  source: StockReason;
  /** The purchase or batch it came in with. */
  refLabel: string;
}

export interface Material {
  id: string;
  ref: string;
  name: string;
  /** "" when it has none. */
  code?: string;
  kind: MaterialKind;
  unit: UnitKind;
  minQty: number | null;
  reorderQty: number | null;
  supplierId: string | null;
  supplierName: string;
  hsn: string;
  gstRate: number;
  notes: string;
  isActive: boolean;
  /** Negative when more was used than had been entered. */
  onHandQty: number;
  valuePaise: number;
  /** The rate of the oldest batch still there, else of the last one received. */
  ratePaise: number;
  /** Batches in stock, oldest first. */
  batches: { qty: number; ratePaise: number; receivedAt: string; expiresOn: string | null }[];
  /** The earliest expiry among them. */
  expiresOn: string | null;
  low: boolean;
  /** A sensible quantity to buy when it is low. */
  suggestQty: number;
}

/** `GET /api/materials` */
export interface MaterialList {
  materials: Material[];
  suppliers: { id: string; name: string; isActive: boolean }[];
}

/** One thing that happened to an item's stock, however many batches it touched. */
export interface StockMovement {
  id: string;
  at: string;
  reason: StockReason;
  /** Positive in, negative out. */
  qty: number;
  costPaise: number;
  /** What was in stock after it. */
  balanceQty: number;
  refType: string;
  refLabel: string;
  /** Set when it was an order or a counter bill: its web address. */
  orderRef: string | null;
  note: string;
  by: string;
  /** How much came from each batch, when more than one. */
  parts: { qty: number; costPaise: number }[];
}

/** `GET /api/stock/ledger` */
export interface StockLedger {
  kind: StockKind;
  itemId: string;
  name: string;
  unit: UnitKind;
  onHandQty: number;
  valuePaise: number;
  minQty: number | null;
  batches: StockBatch[];
  /** Newest first. */
  moves: StockMovement[];
  /** Older movements exist than the ones sent. */
  more: boolean;
}

/** `GET /api/stock/finished`: availability, with what the stock is worth. */
export interface FinishedRow extends AvailabilityRow {
  ref: string;
  category: Category;
  valuePaise: number;
  ratePaise: number;
  batches: number;
  expiresOn: string | null;
  /** What it makes sense to make now; 0 when nothing is needed. */
  suggestQty: number;
}
