/**
 * The stock book: stock entered by hand (opening, counts, wastage), low-stock levels, and each item's history. The
 * quantities themselves move only through the oldest-first engine in services/stock.ts.
 */
import {
  BASE_PER_UNIT,
  CATEGORIES,
  amountFor,
  formatQty,
  ratePerUnit,
  stockUnit,
  todayIso,
  type Category,
  type FinishedRow,
  type ItemKey,
  type StockBatch,
  type StockKind,
  type StockLedger,
  type StockMovement,
  type UnitKind,
  type openingStockSchema,
  type stockEntrySchema,
  type stockLevelsSchema,
} from "@hetal/core";
import { and, asc, eq } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { materials, products, stockLots, stockMoves } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, type By } from "./audit";
import { availability } from "./availability";
import { recordProduct, toProduct } from "./catalogue";
import { keyOf, levelOf, lockItem, receiveStock, stockLevels, takeFromLot, takeStock } from "./stock";
import { stockChanged } from "./stockAlerts";
import { isRealDate } from "./util";

type Entry = z.output<typeof stockEntrySchema>;
type Opening = Extract<Entry, { action: "opening" }>;
type Levels = z.output<typeof stockLevelsSchema>["levels"];

export interface ItemInfo {
  name: string;
  unit: UnitKind;
  minQty: number | null;
}

export async function itemOf(executor: Executor, { kind, itemId }: ItemKey): Promise<ItemInfo> {
  if (kind === "material") {
    const [row] = await executor.select().from(materials).where(eq(materials.id, itemId));
    if (!row) throw notFound("That material");
    return { name: row.name, unit: row.unit, minQty: row.minQty };
  }
  const [row] = await executor.select().from(products).where(eq(products.id, itemId));
  if (!row) throw notFound("That item");
  return { name: row.name, unit: stockUnit(toProduct(row)), minQty: row.minStockQty ?? null };
}

const levelNow = async (tx: Tx, item: ItemKey) => levelOf(await stockLevels(tx, { kind: item.kind, itemIds: [item.itemId] }), item);

/** `action` is stored as plain text, so it says only what happened: every quantity goes in `changes`, which is sealed. */
async function record(tx: Tx, by: By, item: ItemKey, info: ItemInfo, action: string, before: number, after: number, note: string): Promise<void> {
  await audit(tx, by, {
    module: "stock",
    recordId: item.itemId,
    label: info.name,
    action,
    changes: [{ field: "In stock", from: formatQty(before, info.unit), to: formatQty(after, info.unit) }, ...(note ? [{ field: "Note", from: "", to: note }] : [])],
  });
}

/** What was already there when the books started. A date given puts the batch in its place in the oldest-first queue. */
export async function addOpening(tx: Tx, item: ItemKey, info: ItemInfo, entry: Pick<Opening, "qty" | "ratePaise"> & Partial<Pick<Opening, "receivedOn" | "expiresOn" | "note">>, by: By): Promise<void> {
  const today = todayIso();
  const cameIn = entry.receivedOn || "";
  if (cameIn && (!isRealDate(cameIn) || cameIn > today)) throw invalid("The day it came in cannot be in the future", { receivedOn: "Not in the future" });
  if (entry.expiresOn && !isRealDate(entry.expiresOn)) throw invalid("Check the expiry date", { expiresOn: "Not a date" });
  await lockItem(tx, item);
  const before = (await levelNow(tx, item)).qty;
  await receiveStock(tx, {
    ...item,
    qty: entry.qty,
    costPaise: amountFor(entry.qty, entry.ratePaise, info.unit),
    reason: "opening",
    ref: { type: "opening" },
    byName: by.name,
    expiresOn: entry.expiresOn || null,
    note: entry.note,
    ...(cameIn && cameIn < today ? { receivedAt: new Date(`${cameIn}T12:00:00+05:30`) } : {}),
  });
  await record(tx, by, item, info, "Opening stock added", before, before + entry.qty, entry.note ?? "");
}

/** The opening-stock sheet: every row, with its history, or none of them. */
export async function enterOpeningStock({ receivedOn, rows }: z.output<typeof openingStockSchema>, by: By): Promise<{ count: number }> {
  // Always in the same order, so two sheets saved at once cannot wait on each other.
  const ordered = [...rows].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  await db().transaction(async (tx) => {
    for (const { kind, itemId, ...row } of ordered) {
      const item = { kind, itemId };
      await addOpening(tx, item, await itemOf(tx, item), { ...row, receivedOn }, by);
    }
  });
  stockChanged();
  return { count: ordered.length };
}

/** Wastage from one named batch: an expired lot is not always the oldest one. */
async function wasteBatch(tx: Tx, item: ItemKey, info: ItemInfo, batchId: string, qty: number, note: string, by: By): Promise<void> {
  const [lot] = await tx
    .select()
    .from(stockLots)
    .where(and(eq(stockLots.id, batchId), eq(stockLots.kind, item.kind), eq(stockLots.itemId, item.itemId)));
  if (!lot || lot.qtyLeft <= 0) throw conflict("That batch has nothing left");
  if (qty > lot.qtyLeft) throw invalid(`Only ${formatQty(lot.qtyLeft, info.unit)} is left in that batch`, { qty: `At most ${formatQty(lot.qtyLeft, info.unit)}` });
  await takeFromLot(tx, lot.id, { ...item, qty, reason: "wasted", ref: { type: "adjust" }, byName: by.name, note });
}

/** One hand entry, with its history, in one transaction. */
export async function enterStock(entry: Entry, by: By): Promise<{ onHandQty: number }> {
  const item: ItemKey = { kind: entry.kind, itemId: entry.itemId };
  const onHandQty = await db().transaction(async (tx) => {
    const info = await itemOf(tx, item);
    if (entry.action === "opening") {
      await addOpening(tx, item, info, entry, by);
      return (await levelNow(tx, item)).qty;
    }

    await lockItem(tx, item);
    const level = await levelNow(tx, item);
    if (entry.action === "count") {
      const difference = entry.countedQty - level.qty;
      if (difference === 0) return level.qty;
      // Found more than the books say: valued at what stock of it costs now.
      if (difference > 0)
        await receiveStock(tx, { ...item, qty: difference, costPaise: Math.round(difference * level.unitCost), reason: "adjusted", ref: { type: "adjust" }, byName: by.name, note: entry.note });
      else await takeStock(tx, { ...item, qty: -difference, reason: "adjusted", ref: { type: "adjust" }, byName: by.name, note: entry.note });
      // By how much is the difference between the two figures in the changes.
      await record(tx, by, item, info, "Count corrected", level.qty, entry.countedQty, entry.note);
      return entry.countedQty;
    }

    // Throwing away more than is entered would invent a debt of stock: the count is put right first.
    if (entry.qty > level.qty) {
      const have = formatQty(Math.max(0, level.qty), info.unit);
      throw invalid(`Only ${have} is entered. Correct the count first.`, { qty: `At most ${have}` });
    }
    if (entry.batchId) await wasteBatch(tx, item, info, entry.batchId, entry.qty, entry.note, by);
    else await takeStock(tx, { ...item, qty: entry.qty, reason: "wasted", ref: { type: "adjust" }, byName: by.name, note: entry.note });
    await record(tx, by, item, info, "Wastage recorded", level.qty, level.qty - entry.qty, entry.note);
    return level.qty - entry.qty;
  });
  stockChanged();
  return { onHandQty };
}

/** Sets the low-stock level of one item or many; what did not change leaves no history. */
export async function setStockLevels(levels: Levels, by: By): Promise<{ count: number }> {
  const { count, sweets } = await db().transaction((tx) => writeStockLevels(tx, levels, by));
  if (count) stockChanged();
  if (sweets) changed("catalogue");
  return { count };
}

/** The same inside a transaction that is already open. `sweets` says the catalogue changed too. */
export async function writeStockLevels(tx: Tx, levels: Levels, by: By): Promise<{ count: number; sweets: boolean }> {
  // Always in the same order, so two people saving at once cannot wait on each other.
  const wanted = [...new Map(levels.map((l) => [keyOf(l), l])).values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  let count = 0;
  let sweets = false;
  for (const { kind, itemId, minQty } of wanted) {
    if (kind === "material") {
      const [row] = await tx.select().from(materials).where(eq(materials.id, itemId)).for("update");
      if (!row) throw notFound("That material");
      if (row.minQty === minQty) continue;
      await tx.update(materials).set({ minQty }).where(eq(materials.id, itemId));
      const show = (qty: number | null) => (qty === null ? "" : formatQty(qty, row.unit));
      await audit(tx, by, { module: "material", recordId: itemId, label: row.name, action: "Low-stock level changed", changes: [{ field: "Low-stock level", from: show(row.minQty), to: show(minQty) }] });
    } else {
      const [before] = await tx.select().from(products).where(eq(products.id, itemId)).for("update");
      if (!before) throw notFound("That item");
      if ((before.minStockQty ?? null) === minQty) continue;
      const [after] = await tx.update(products).set({ minStockQty: minQty }).where(eq(products.id, itemId)).returning();
      // The same history the catalogue keeps, so it shows on the item's own page.
      await recordProduct(tx, by, before, after!);
      sweets = true;
    }
    count++;
  }
  return { count, sweets };
}

/* ---------------------------------------------------------------- history */

/** How many of the newest movements a history shows. */
const SHOWN = 200;

type Move = typeof stockMoves.$inferSelect;

/** Movements as people think of them: one line for one event, whatever number of batches it came out of. */
function movements(rows: Move[]): StockMovement[] {
  const groups = new Map<string, StockMovement>();
  /** Batches that were used before they had come in, waiting for their cost. */
  const owed = new Map<string, { line: StockMovement; part: { qty: number; costPaise: number } }>();
  for (const m of rows) {
    // Stock that had run short is priced when the next batch arrives: that cost belongs on the line that used it.
    const waiting = m.qty === 0 ? owed.get(m.lotId) : undefined;
    if (waiting) {
      waiting.line.costPaise += m.costPaise;
      waiting.part.costPaise += m.costPaise;
      continue;
    }
    const key = [m.at.getTime(), m.reason, m.refType, m.refId, m.note, m.byName, Math.sign(m.qty)].join("|");
    let line = groups.get(key);
    if (!line) {
      line = { id: m.id, at: m.at.toISOString(), reason: m.reason, qty: 0, costPaise: 0, balanceQty: 0, refType: m.refType, refLabel: m.refLabel, orderRef: m.refType === "order" && m.refId ? encryptId(m.refId) : null, note: m.note, by: m.byName, parts: [] };
      groups.set(key, line);
    }
    const part = { qty: m.qty, costPaise: m.costPaise };
    line.qty += m.qty;
    line.costPaise += m.costPaise;
    line.parts.push(part);
    if (m.qty < 0 && m.costPaise === 0) owed.set(m.lotId, { line, part });
  }
  let balance = 0;
  return [...groups.values()].map((line) => {
    balance += line.qty;
    return { ...line, balanceQty: balance, parts: line.parts.length > 1 ? line.parts : [] };
  });
}

export async function stockLedger(kind: StockKind, itemId: string): Promise<StockLedger> {
  const item = { kind, itemId };
  const [info, levels, lots, rows] = await Promise.all([
    itemOf(db(), item),
    stockLevels(db(), { kind, itemIds: [itemId] }),
    db()
      .select()
      .from(stockLots)
      .where(and(eq(stockLots.kind, kind), eq(stockLots.itemId, itemId), eq(stockLots.open, true)))
      .orderBy(asc(stockLots.receivedAt), asc(stockLots.id)),
    // Movements of one event carry the same time: among them, the oldest batch comes first.
    db()
      .select({ move: stockMoves })
      .from(stockMoves)
      .innerJoin(stockLots, eq(stockLots.id, stockMoves.lotId))
      .where(and(eq(stockMoves.kind, kind), eq(stockMoves.itemId, itemId)))
      .orderBy(asc(stockMoves.at), asc(stockLots.receivedAt), asc(stockLots.id)),
  ]);
  const level = levelOf(levels, item);
  const batches: StockBatch[] = lots
    .filter((l) => l.qtyLeft > 0)
    .map((l) => ({ id: l.id, qty: l.qtyLeft, costPaise: l.costLeftPaise, ratePaise: ratePerUnit(l.costLeftPaise, l.qtyLeft, info.unit), receivedAt: l.receivedAt.toISOString(), expiresOn: l.expiresOn, source: l.source, refLabel: l.refLabel }));
  const all = movements(rows.map((r) => r.move));
  return { ...item, name: info.name, unit: info.unit, minQty: info.minQty, onHandQty: level.qty, valuePaise: level.costPaise, batches, moves: all.slice(-SHOWN).reverse(), more: all.length > SHOWN };
}

/* ---------------------------------------------------------------- finished stock */

/** Every item on sale, and any switched off that still has stock or is owed to an order. */
export async function finishedStock(today: string = todayIso()): Promise<FinishedRow[]> {
  const [rows, levels, items] = await Promise.all([availability(db(), today), stockLevels(db(), { kind: "product" }), db().select({ id: products.id, category: products.category }).from(products)]);
  const categories = new Map(items.map((p) => [p.id, p.category as Category]));
  const rank = (category: Category) => CATEGORIES.indexOf(category);
  return rows
    .filter((r) => r.isActive || r.onHandQty !== 0 || r.blockedQty > 0 || r.upcomingQty > 0)
    .map((r): FinishedRow => {
      const level = levelOf(levels, { kind: "product", itemId: r.productId });
      const expiries = level.lots.flatMap((l) => (l.expiresOn ? [l.expiresOn] : [])).sort();
      // Back to twice the level when low, plus whatever today's orders are short of.
      const wanted = (r.low ? Math.max(0, r.minQty! * 2 - r.freeQty) : 0) + r.toMakeQty;
      // Nothing short today: the coming week may still need more than is free.
      const ahead = Math.max(0, r.upcomingQty - r.freeQty);
      return {
        ...r,
        ref: encryptId(r.productId),
        category: categories.get(r.productId) ?? "other",
        valuePaise: level.costPaise,
        ratePaise: Math.round(level.unitCost * BASE_PER_UNIT[r.unit]),
        batches: level.lots.length,
        expiresOn: expiries[0] ?? null,
        suggestQty: wanted || ahead,
      };
    })
    .sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name));
}
