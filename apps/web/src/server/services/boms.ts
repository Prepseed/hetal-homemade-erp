/**
 * BOMs: a recipe says what one batch of an item uses; a packing BOM what one box uses up as it leaves. Their cost is
 * never stored. It is worked out from the stock as it stands, oldest batch first.
 */
import { randomUUID } from "node:crypto";
import {
  BOM_PACK_KEYS,
  CATEGORY_LABELS,
  formatMoney,
  formatQty,
  packKeyLabel,
  ratePerUnit,
  sellPerUnit,
  stockUnit,
  taxWithin,
  type BomDetail,
  type BomLine,
  type BomRow,
  type Catalogue,
  type Category,
  type CostTotals,
  type CostedLine,
  type ItemKey,
  type OtherCost,
  type Settings,
  type UnitKind,
  type bomSchema,
  type estimateSchema,
} from "@hetal/core";
import { and, asc, eq, lte } from "drizzle-orm";
import type { z } from "zod";
import { db, type Executor } from "../db/client";
import { boms, materials, productionRuns } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, diff, historyOf, showYesNo, type By, type FieldSpec } from "./audit";
import { getCatalogue } from "./catalogue";
import { getSettings } from "./settings";
import { estimateCost, keyOf, levelOf, stockLevels, type Level } from "./stock";
import { isUniqueViolation } from "./util";

type Row = typeof boms.$inferSelect;
type BomValues = z.output<typeof bomSchema>;

/* ---------------------------------------------------------------- what BOMs and production both read */

export interface StockBook {
  catalogue: Catalogue;
  levels: Map<string, Level>;
  /** A material or catalogue item's name and measure; undefined when there is none such. */
  item(key: ItemKey): { name: string; unit: UnitKind } | undefined;
}

/** One after another, not side by side: inside a transaction there is only the one connection. */
export async function stockBook(executor: Executor = db()): Promise<StockBook> {
  const catalogue = await getCatalogue(executor);
  const mats = await executor.select({ id: materials.id, name: materials.name, unit: materials.unit }).from(materials);
  const levels = await stockLevels(executor);
  const items = new Map<string, { name: string; unit: UnitKind }>([
    ...mats.map((m) => [keyOf({ kind: "material", itemId: m.id }), { name: m.name, unit: m.unit }] as const),
    ...catalogue.products.map((p) => [keyOf({ kind: "product", itemId: p.id }), { name: p.name, unit: stockUnit(p) }] as const),
  ]);
  return { catalogue, levels, item: (key) => items.get(keyOf(key)) };
}

/** Each quantity priced oldest first. `queued` is what batches ahead will take, by `keyOf`. */
export function costLines(book: StockBook, lines: readonly (ItemKey & { qty: number })[], queued?: Map<string, number>): CostedLine[] {
  return lines.map(({ kind, itemId, qty }) => {
    const key = { kind, itemId };
    const info = book.item(key);
    const level = levelOf(book.levels, key);
    const otherPlannedQty = queued?.get(keyOf(key)) ?? 0;
    return {
      kind,
      itemId,
      qty,
      name: info?.name ?? "Removed item",
      unit: info?.unit ?? "weight",
      onHandQty: level.qty,
      otherPlannedQty,
      shortQty: Math.min(qty, Math.max(0, qty + otherPlannedQty - Math.max(0, level.qty))),
      // What the batches ahead will take is gone, oldest first, before this one gets any.
      costPaise: estimateCost(level, otherPlannedQty + qty).costPaise - estimateCost(level, otherPlannedQty).costPaise,
      unpriced: qty > 0 && !level.unitCost,
    };
  });
}

export function costTotals(materialCostPaise: number, otherCosts: readonly OtherCost[], qty: number, unit: UnitKind): CostTotals {
  const otherCostPaise = otherCosts.reduce((sum, c) => sum + c.amountPaise, 0);
  const totalCostPaise = materialCostPaise + otherCostPaise;
  return { materialCostPaise, otherCostPaise, totalCostPaise, unitCostPaise: ratePerUnit(totalCostPaise, qty, unit) };
}

/** What batches planned for `date` or earlier will take. With `runId`, only those queued ahead of that batch. */
export async function queuedNeeds(executor: Executor, date: string, runId?: string): Promise<Map<string, number>> {
  const runs = await executor
    .select({ id: productionRuns.id, inputs: productionRuns.inputs })
    .from(productionRuns)
    .where(and(eq(productionRuns.status, "planned"), lte(productionRuns.date, date)))
    .orderBy(asc(productionRuns.date), asc(productionRuns.createdAt));
  const needs = new Map<string, number>();
  for (const run of runs) {
    if (run.id === runId) break;
    for (const input of run.inputs) needs.set(keyOf(input), (needs.get(keyOf(input)) ?? 0) + input.plannedQty);
  }
  return needs;
}

export async function estimate(input: z.output<typeof estimateSchema>): Promise<CostedLine[]> {
  const book = await stockBook();
  return costLines(book, input.lines, input.date ? await queuedNeeds(db(), input.date, input.runId) : undefined);
}

/* ---------------------------------------------------------------- reading */

function toRow(row: Row, book: StockBook, settings: Settings): BomRow {
  const lines = costLines(book, row.lines);
  const product = row.productId ? book.catalogue.products.find((p) => p.id === row.productId) : undefined;
  const unit: UnitKind = row.kind === "packing" ? "count" : product ? stockUnit(product) : "weight";
  const sellPaise = product ? sellPerUnit(product, unit) : null;
  const gstRate = product?.gstRate ?? settings.gstRatePercent;
  return {
    id: row.id,
    kind: row.kind,
    productId: row.productId,
    packKey: row.packKey,
    name: row.kind === "packing" ? packKeyLabel(row.packKey!, book.catalogue) : (product?.name ?? "Removed item"),
    code: row.kind === "packing" ? "" : (product?.code ?? ""),
    group: row.kind === "packing" ? "Packing" : product ? (CATEGORY_LABELS[product.category as Category] ?? product.category) : "",
    unit,
    outputQty: row.outputQty,
    lines,
    otherCosts: row.otherCosts,
    notes: row.notes,
    isActive: row.isActive,
    ...costTotals(
      lines.reduce((sum, l) => sum + l.costPaise, 0),
      row.otherCosts,
      row.outputQty,
      unit,
    ),
    sellPaise,
    netSellPaise: sellPaise === null ? null : taxWithin(sellPaise, gstRate).taxablePaise,
    gstRate,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Recipes by name, then the boxes: the usual sizes first. */
function inOrder(a: BomRow, z: BomRow): number {
  const size = (row: BomRow) => {
    const at = BOM_PACK_KEYS.indexOf(row.packKey ?? "");
    return at < 0 ? BOM_PACK_KEYS.length : at;
  };
  return a.kind === z.kind ? (a.kind === "packing" ? size(a) - size(z) : 0) || a.name.localeCompare(z.name) : a.kind === "recipe" ? -1 : 1;
}

export async function listBoms(): Promise<BomRow[]> {
  const [rows, book, settings] = await Promise.all([db().select().from(boms), stockBook(), getSettings()]);
  return rows.map((row) => toRow(row, book, settings)).sort(inOrder);
}

export async function getBom(id: string): Promise<BomDetail> {
  const [row] = await db().select().from(boms).where(eq(boms.id, id));
  if (!row) throw notFound("That BOM");
  const [book, settings, history] = await Promise.all([stockBook(), getSettings(), historyOf("bom", id)]);
  return { ...toRow(row, book, settings), history };
}

/* ---------------------------------------------------------------- writing */

const FIELDS: Record<string, FieldSpec> = {
  makes: { label: "One batch makes" },
  uses: { label: "Uses" },
  other: { label: "Other costs" },
  notes: { label: "Notes" },
  isActive: { label: "In use", show: showYesNo },
};

const nameOf = (row: Row, book: StockBook) => (row.kind === "packing" ? packKeyLabel(row.packKey!, book.catalogue) : (book.item({ kind: "product", itemId: row.productId! })?.name ?? "Removed item"));

/** A BOM as its history describes it: names and quantities, not ids. */
function inWords(row: Row, book: StockBook) {
  const unit = row.productId ? (book.item({ kind: "product", itemId: row.productId })?.unit ?? "weight") : "count";
  return {
    makes: row.kind === "recipe" ? formatQty(row.outputQty, unit) : "1 box",
    uses: row.lines
      .map((l) => {
        const item = book.item(l);
        return `${item?.name ?? "Removed item"} ${formatQty(l.qty, item?.unit ?? "weight")}`;
      })
      .join(", "),
    other: row.otherCosts.map((c) => `${c.label} ${formatMoney(c.amountPaise)}`).join(", "),
    notes: row.notes,
    isActive: row.isActive,
  };
}

export async function saveBom(input: BomValues, by: By, id?: string): Promise<BomRow> {
  let savedId: string;
  try {
    savedId = await db().transaction(async (tx) => {
      const [before] = id ? await tx.select().from(boms).where(eq(boms.id, id)).for("update") : [];
      if (id && !before) throw notFound("That BOM");
      // What a BOM is for never changes, or its history would be about something else.
      const kind = before?.kind ?? input.kind;
      const productId = before ? before.productId : kind === "recipe" ? input.productId : null;
      const packKey = before ? before.packKey : kind === "packing" ? input.packKey : null;

      const book = await stockBook(tx);
      if (kind === "recipe" && !book.catalogue.products.some((p) => p.id === productId)) throw invalid("Choose what it makes", { productId: "Choose what it makes" });
      if (kind === "packing" && !packKey) throw invalid("Choose the box", { packKey: "Choose the box" });
      if (packKey?.startsWith("box:") && !book.catalogue.boxTypes.some((b) => `box:${b.id}` === packKey)) throw invalid("That box type does not exist", { packKey: "Choose the box" });
      for (const line of input.lines) {
        if (!book.item(line)) throw invalid("One of the items no longer exists", { lines: "Choose the item again" });
        if (line.kind === "product" && line.itemId === productId) throw invalid("An item cannot go into itself", { lines: "An item cannot go into itself" });
      }

      const lines: BomLine[] = input.lines.map((l) => ({ id: randomUUID(), kind: l.kind, itemId: l.itemId, qty: l.qty }));
      const values = {
        kind,
        productId,
        packKey,
        outputQty: kind === "packing" ? 1 : input.outputQty,
        lines,
        otherCosts: input.otherCosts,
        notes: input.notes,
        isActive: input.isActive,
        updatedAt: new Date(),
      };
      const [after] = before ? await tx.update(boms).set(values).where(eq(boms.id, before.id)).returning() : await tx.insert(boms).values(values).returning();
      const changes = diff(before ? inWords(before, book) : null, inWords(after!, book), FIELDS);
      if (!before || changes.length) {
        const action = !before ? "Created" : before.isActive === after!.isActive ? "Changed" : after!.isActive ? "Switched on" : "Switched off";
        await audit(tx, by, { module: "bom", recordId: after!.id, label: nameOf(after!, book), action, changes });
      }
      return after!.id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("It already has a BOM. Open that one to change it.");
    throw err;
  }
  changed("production");
  return getBom(savedId);
}
