/** BOMs and production: request bodies, the shapes the API answers with, and the sums both sides do the same way. */
import { z } from "zod";
import { STOCK_KINDS, WEIGHT_PACKS, type ProductionStatus } from "./constants";
import type { ItemKey, OtherCost } from "./erp";
import { addDays } from "./format";
import { isoDate } from "./schemas";
import type { AuditEntry, Product } from "./types";
import type { UnitKind } from "./units";

/* ---------------------------------------------------------------- shared sums */

/** "pack:250", "pack:loose" or "box:<box type id>": what a packing BOM covers (see `packingNeeds`). */
export const BOM_PACK_KEY = new RegExp(`^(pack:(${WEIGHT_PACKS.join("|")}|loose)|box:[0-9a-fA-F-]{36})$`);
/** The packing BOMs every shop has. Each special box type adds one of its own. */
export const BOM_PACK_KEYS: readonly string[] = [...WEIGHT_PACKS.map((g) => `pack:${g}`), "pack:loose"];

/** A batch's quantity stretched to another size. Pieces are rounded up: half a box cannot be used. */
export function scaleBomQty(lineQty: number, wanted: number, batch: number, unit: UnitKind): number {
  if (!batch || wanted <= 0 || lineQty <= 0) return 0;
  const exact = (lineQty * wanted) / batch;
  // The small allowance stops 3 x (1/3) becoming 4 pieces.
  return unit === "count" ? Math.ceil(exact - 1e-9) : Math.max(1, Math.round(exact));
}

/** Labour, gas and the like grow with the batch. */
export const scaleBomCosts = (costs: readonly OtherCost[], wanted: number, batch: number): OtherCost[] =>
  costs.map((c) => ({ label: c.label, amountPaise: batch ? Math.round((c.amountPaise * Math.max(0, wanted)) / batch) : 0 }));

/** The catalogue price of a kilo (or of a piece), tax included; null when the item has no price. */
export function sellPerUnit(p: Pick<Product, "price250Paise" | "price300Paise" | "price500Paise" | "price1000Paise" | "priceEachPaise">, unit: UnitKind): number | null {
  if (unit === "count") return p.priceEachPaise;
  if (p.price1000Paise !== null) return p.price1000Paise;
  if (p.price500Paise !== null) return p.price500Paise * 2;
  if (p.price250Paise !== null) return p.price250Paise * 4;
  return p.price300Paise !== null ? Math.round((p.price300Paise * 10) / 3) : null;
}

/** How many days it keeps. The shorter figure when the shop gives a range, so nothing is sold past its best. */
export const shelfDays = (p: Pick<Product, "shelfLifeMinDays" | "shelfLifeMaxDays">): number | null => p.shelfLifeMinDays ?? p.shelfLifeMaxDays;
export const bestBefore = (made: string, days: number | null): string | null => (days === null || !made ? null : addDays(made, days));

/* ---------------------------------------------------------------- request bodies */

const qty = z.number().int().min(1, "Enter the quantity").max(100_000_000, "That is too much");
const itemFields = { kind: z.enum(STOCK_KINDS), itemId: z.uuid("Choose the item") };
const otherCosts = z
  .array(z.object({ label: z.string().trim().min(1, "Say what the cost is for").max(60), amountPaise: z.number().int().min(0).max(1_000_000_000) }))
  .max(20)
  .default([]);
const notes = z.string().trim().max(1000).default("");
const listedOnce = (lines: readonly { kind: string; itemId: string }[]) => new Set(lines.map((l) => `${l.kind}:${l.itemId}`)).size === lines.length;
const twice = "An item is listed twice";

/** `POST /api/boms`, `PATCH /api/boms/{id}` */
export const bomSchema = z
  .object({
    kind: z.enum(["recipe", "packing"]),
    productId: z.uuid().nullable().default(null),
    packKey: z.string().regex(BOM_PACK_KEY, "Choose the box").nullable().default(null),
    /** Base units one batch makes. A packing BOM is for one box. */
    outputQty: qty.default(1),
    lines: z.array(z.object({ ...itemFields, qty })).min(1, "Add what goes into it").max(60).refine(listedOnce, twice),
    otherCosts,
    notes,
    isActive: z.boolean().default(true),
  })
  .refine((v) => v.kind !== "recipe" || v.productId, { message: "Choose what it makes", path: ["productId"] })
  .refine((v) => v.kind !== "packing" || v.packKey, { message: "Choose the box", path: ["packKey"] });
export type BomInput = z.input<typeof bomSchema>;

const usedLines = z.array(z.object({ ...itemFields, qty: z.number().int().min(0).max(100_000_000) })).max(80).refine(listedOnce, twice);

/** `POST /api/boms/estimate`: what these quantities would cost and whether they are in stock. */
export const estimateSchema = z.object({
  lines: usedLines,
  /** Count what batches planned for this day or earlier will already take. */
  date: isoDate.optional(),
  /** The planned batch being looked at: it does not compete with itself. */
  runId: z.uuid().optional(),
});
export type EstimateInput = z.input<typeof estimateSchema>;

/** `POST /api/production`: plan a batch. The materials come from the item's recipe. */
export const runPlanSchema = z.object({ productId: z.uuid("Choose what to make"), qty, date: isoDate, notes });
export type RunPlanInput = z.input<typeof runPlanSchema>;

/** `POST /api/production/{id}/done`: what really went in and came out. */
export const runDoneSchema = z.object({
  madeQty: qty,
  /** The day it was made. */
  date: isoDate,
  inputs: usedLines,
  otherCosts,
  expiresOn: isoDate.nullable().default(null),
  notes,
});
export type RunDoneInput = z.input<typeof runDoneSchema>;

/** `POST /api/production/made`: made without planning first. */
export const runMadeSchema = runDoneSchema.extend({ productId: z.uuid("Choose what was made") });
export type RunMadeInput = z.input<typeof runMadeSchema>;

/** `POST /api/production/{id}/cancel` */
export const runCancelSchema = z.object({ reason: z.string().trim().max(300).default("") });

/** `POST /api/production/{id}/undo`: marked made by mistake. The batch goes back to the plan, or is cancelled. */
export const runUndoSchema = z.object({ reason: z.string().trim().min(3, "Say why it is undone").max(300), to: z.enum(["planned", "cancelled"]).default("planned") });

/* ---------------------------------------------------------------- answers */

/** One thing a batch or a box uses, priced oldest stock first. */
export interface CostedLine extends ItemKey {
  name: string;
  unit: UnitKind;
  qty: number;
  onHandQty: number;
  /** Wanted by batches planned earlier (only when a date was asked about). */
  otherPlannedQty: number;
  /** How much of `qty` there is not stock for. */
  shortQty: number;
  costPaise: number;
  /** No price has ever been entered for it, so its cost is missing. */
  unpriced: boolean;
}

export interface CostTotals {
  materialCostPaise: number;
  otherCostPaise: number;
  totalCostPaise: number;
  /** Per kg, litre or piece made; per box for packing. */
  unitCostPaise: number;
}

/** `GET /api/boms` */
export interface BomRow extends CostTotals {
  id: string;
  kind: "recipe" | "packing";
  productId: string | null;
  packKey: string | null;
  /** The item made, or the box packed. */
  name: string;
  /** The item's short code; "" for a box. */
  code?: string;
  /** The item's category; "Packing" for a box. */
  group: string;
  unit: UnitKind;
  outputQty: number;
  lines: CostedLine[];
  otherCosts: OtherCost[];
  notes: string;
  isActive: boolean;
  /** Selling price per kg or piece, as in the catalogue (GST included); null for packing and unpriced items. */
  sellPaise: number | null;
  /** The same without GST: what the margin is worked from. */
  netSellPaise: number | null;
  gstRate: number;
  updatedAt: string;
}

/** `GET /api/boms/{id}` */
export interface BomDetail extends BomRow {
  history: AuditEntry[];
}

export interface RunInputRow extends ItemKey {
  name: string;
  unit: UnitKind;
  plannedQty: number;
  usedQty: number | null;
  /** Made: what it really cost. Planned: what it would cost now. */
  costPaise: number;
  onHandQty: number;
  /** Planned: how much there is not stock for. Made: how much was used before it was bought (cost still to come). */
  shortQty: number;
  unpriced: boolean;
}

/** `GET /api/production?status&from&to` */
export interface RunRow extends CostTotals {
  id: string;
  /** The id as it appears in a web address. */
  ref: string;
  runNo: string;
  productId: string;
  productName: string;
  unit: UnitKind;
  status: ProductionStatus;
  date: string;
  plannedQty: number;
  madeQty: number | null;
  expiresOn: string | null;
  notes: string;
  createdBy: string;
  createdAt: string;
  doneBy: string | null;
  doneAt: string | null;
  /** How many materials are short (planned), or were used before being bought (made). */
  shortCount: number;
}

/** `GET /api/production/{id}` */
export interface RunDetail extends RunRow {
  inputs: RunInputRow[];
  otherCosts: OtherCost[];
  history: AuditEntry[];
  /** Made, and none of what came out has been sold or used, so it can be undone. */
  canUndo?: boolean;
}
