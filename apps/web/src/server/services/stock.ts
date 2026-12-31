/**
 * Stock, oldest first. Every batch received keeps its own cost, and whatever is used or sold comes out of the oldest
 * batch first. Every movement is written down, so what anything cost, and where it went, can always be traced.
 *
 * Quantities and costs are sealed in the database, so they are added up here rather than in SQL.
 */
import { BASE_PER_UNIT, CATEGORY_LABELS, MATERIAL_KIND_LABELS, stockUnit, type Category, type ItemKey, type StockItem, type StockKind, type StockReason, type UnitKind } from "@hetal/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, type Executor, type Tx } from "../db/client";
import { materials, products, stockLots, stockMoves } from "../db/schema";

type Lot = typeof stockLots.$inferSelect;

/** What a movement is for: an order, a purchase, a production batch. `label` is what people call it ("HH-1001"). */
export interface StockRef {
  type: "order" | "purchase" | "production" | "adjust" | "opening";
  id?: string | null;
  label?: string;
}

export const keyOf = (item: ItemKey) => `${item.kind}:${item.itemId}`;

/** One item's stock is changed by one transaction at a time. */
export async function lockItem(tx: Tx, item: ItemKey): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${keyOf(item)}))`);
}

/** Batches with something left, or owing, oldest first. */
function openLots(executor: Executor, item: ItemKey): Promise<Lot[]> {
  return executor
    .select()
    .from(stockLots)
    .where(and(eq(stockLots.kind, item.kind), eq(stockLots.itemId, item.itemId), eq(stockLots.open, true)))
    .orderBy(asc(stockLots.receivedAt), asc(stockLots.id));
}

const share = (lot: { qtyLeft: number; costLeftPaise: number }, take: number) => (take === lot.qtyLeft ? lot.costLeftPaise : Math.round((lot.costLeftPaise * take) / lot.qtyLeft));

async function setLot(tx: Tx, lot: Lot, qtyLeft: number, costLeftPaise: number): Promise<void> {
  lot.qtyLeft = qtyLeft;
  lot.costLeftPaise = costLeftPaise;
  await tx
    .update(stockLots)
    .set({ qtyLeft, costLeftPaise, open: qtyLeft !== 0 })
    .where(eq(stockLots.id, lot.id));
}

export interface Receipt extends ItemKey {
  qty: number;
  /** What the whole quantity cost. */
  costPaise: number;
  reason: Extract<StockReason, "opening" | "purchase" | "made" | "adjusted" | "returned">;
  ref: StockRef;
  byName: string;
  expiresOn?: string | null;
  /** When it came in, if not now: decides which batch counts as older. */
  receivedAt?: Date;
  note?: string;
}

/**
 * Stock that had run short is made good from what is there, oldest batch first, at that batch's cost. Done when a batch
 * comes in and when stock is put back, so there is never stock on the shelf and stock owing at the same time.
 */
async function makeGood(tx: Tx, item: ItemKey, byName: string): Promise<void> {
  const lots = await openLots(tx, item);
  const owing = lots.filter((l) => l.qtyLeft < 0);
  if (!owing.length) return;
  for (const lot of lots) {
    for (const short of owing) {
      if (lot.qtyLeft <= 0) break;
      if (short.qtyLeft >= 0) continue;
      const cover = Math.min(-short.qtyLeft, lot.qtyLeft);
      const cost = share(lot, cover);
      await setLot(tx, lot, lot.qtyLeft - cover, lot.costLeftPaise - cost);
      await setLot(tx, short, short.qtyLeft + cover, short.costLeftPaise);
      // The quantity was counted when it was used; only now is its cost known.
      await tx.insert(stockMoves).values({
        kind: item.kind,
        itemId: item.itemId,
        lotId: short.id,
        qty: 0,
        costPaise: -cost,
        reason: short.source,
        refType: short.refType,
        refId: short.refId,
        refLabel: short.refLabel,
        note: "Cost of stock that had run short",
        byName,
      });
    }
  }
}

/** Adds a batch and answers with its id. Stock that had run short is made good from it first, at this batch's cost. */
export async function receiveStock(tx: Tx, r: Receipt): Promise<string | undefined> {
  if (!Number.isInteger(r.qty) || r.qty <= 0) return undefined;
  await lockItem(tx, r);
  const ref = { refType: r.ref.type, refId: r.ref.id ?? null, refLabel: r.ref.label ?? "" };
  const [lot] = await tx
    .insert(stockLots)
    .values({
      kind: r.kind,
      itemId: r.itemId,
      qtyIn: r.qty,
      qtyLeft: r.qty,
      costPaise: r.costPaise,
      costLeftPaise: r.costPaise,
      source: r.reason,
      ...ref,
      expiresOn: r.expiresOn ?? null,
      ...(r.receivedAt ? { receivedAt: r.receivedAt } : {}),
    })
    .returning();
  await tx.insert(stockMoves).values({ kind: r.kind, itemId: r.itemId, lotId: lot!.id, qty: r.qty, costPaise: r.costPaise, reason: r.reason, ...ref, note: r.note ?? "", byName: r.byName });
  await makeGood(tx, r, r.byName);
  return lot!.id;
}

/** A batch nothing has been taken from (or everything taken has come back). */
export const untouched = (lot: Lot): boolean => lot.qtyLeft === lot.qtyIn && lot.costLeftPaise === lot.costPaise;

/**
 * Takes back a batch entered by mistake, which the caller has checked is `untouched`. Its movement stays on record with
 * the reverse beside it, under the same reason so that reports net them off; the batch itself no longer counts.
 */
export async function withdrawLot(tx: Tx, lot: Lot, reason: "purchase" | "made", byName: string, note: string): Promise<void> {
  await tx.update(stockLots).set({ qtyIn: 0, qtyLeft: 0, costPaise: 0, costLeftPaise: 0, open: false }).where(eq(stockLots.id, lot.id));
  await tx
    .insert(stockMoves)
    .values({ kind: lot.kind, itemId: lot.itemId, lotId: lot.id, qty: -lot.qtyIn, costPaise: -lot.costPaise, reason, refType: lot.refType, refId: lot.refId, refLabel: lot.refLabel, note, byName });
}

export interface Issue extends ItemKey {
  qty: number;
  reason: Extract<StockReason, "used" | "sold" | "packed" | "adjusted" | "wasted" | "sent_back">;
  ref: StockRef;
  byName: string;
  note?: string;
}

export interface Taken {
  /** What it cost, from the batches it came out of. Short stock has no cost until it is received. */
  costPaise: number;
  /** How much was not there. */
  shortQty: number;
}

/** Takes stock out, oldest batch first. Never refuses: what is missing is recorded as owing. */
export async function takeStock(tx: Tx, issue: Issue): Promise<Taken> {
  if (!Number.isInteger(issue.qty) || issue.qty <= 0) return { costPaise: 0, shortQty: 0 };
  await lockItem(tx, issue);
  const ref = { refType: issue.ref.type, refId: issue.ref.id ?? null, refLabel: issue.ref.label ?? "" };
  const move = { kind: issue.kind, itemId: issue.itemId, reason: issue.reason, ...ref, note: issue.note ?? "", byName: issue.byName };
  let need = issue.qty;
  let costPaise = 0;
  for (const lot of await openLots(tx, issue)) {
    if (need <= 0) break;
    if (lot.qtyLeft <= 0) continue;
    const take = Math.min(need, lot.qtyLeft);
    const cost = share(lot, take);
    await setLot(tx, lot, lot.qtyLeft - take, lot.costLeftPaise - cost);
    await tx.insert(stockMoves).values({ ...move, lotId: lot.id, qty: -take, costPaise: -cost });
    need -= take;
    costPaise += cost;
  }
  if (need > 0) {
    const [lot] = await tx
      .insert(stockLots)
      .values({ kind: issue.kind, itemId: issue.itemId, qtyIn: 0, qtyLeft: -need, costPaise: 0, costLeftPaise: 0, source: issue.reason, ...ref })
      .returning({ id: stockLots.id });
    await tx.insert(stockMoves).values({ ...move, lotId: lot!.id, qty: -need, costPaise: 0 });
  }
  return { costPaise, shortQty: need };
}

/** Takes from one named batch rather than the oldest: an expired batch is not always the oldest one. */
export async function takeFromLot(tx: Tx, lotId: string, issue: Issue): Promise<Taken> {
  await lockItem(tx, issue);
  const [lot] = await tx
    .select()
    .from(stockLots)
    .where(and(eq(stockLots.id, lotId), eq(stockLots.kind, issue.kind), eq(stockLots.itemId, issue.itemId)));
  const take = Math.min(issue.qty, lot?.qtyLeft ?? 0);
  if (!lot || take <= 0) return { costPaise: 0, shortQty: issue.qty };
  const cost = share(lot, take);
  await setLot(tx, lot, lot.qtyLeft - take, lot.costLeftPaise - cost);
  const ref = { refType: issue.ref.type, refId: issue.ref.id ?? null, refLabel: issue.ref.label ?? "" };
  await tx.insert(stockMoves).values({ kind: issue.kind, itemId: issue.itemId, lotId: lot.id, qty: -take, costPaise: -cost, reason: issue.reason, ...ref, note: issue.note ?? "", byName: issue.byName });
  return { costPaise: cost, shortQty: issue.qty - take };
}

/** Several items at once, always locked in the same order so two sales cannot wait on each other. */
export async function takeMany(tx: Tx, issues: Issue[]): Promise<Taken[]> {
  const order = issues.map((issue, i) => ({ issue, i })).sort((a, b) => keyOf(a.issue).localeCompare(keyOf(b.issue)));
  const out: Taken[] = [];
  for (const { issue, i } of order) out[i] = await takeStock(tx, issue);
  return out;
}

/** Puts back everything a reference took out, into the batches it came from. Safe to call twice. */
export async function putBack(tx: Tx, refType: StockRef["type"], refId: string, byName: string, note = ""): Promise<void> {
  const where = and(eq(stockMoves.refType, refType), eq(stockMoves.refId, refId));
  const items = await tx.selectDistinct({ kind: stockMoves.kind, itemId: stockMoves.itemId }).from(stockMoves).where(where);
  for (const item of items.sort((a, b) => keyOf(a).localeCompare(keyOf(b)))) await lockItem(tx, item);
  const net = new Map<string, { kind: StockKind; itemId: string; lotId: string; qty: number; cost: number; label: string }>();
  for (const m of await tx.select().from(stockMoves).where(where)) {
    const sum = net.get(m.lotId) ?? { kind: m.kind, itemId: m.itemId, lotId: m.lotId, qty: 0, cost: 0, label: m.refLabel };
    sum.qty += m.qty;
    sum.cost += m.costPaise;
    net.set(m.lotId, sum);
  }
  for (const taken of net.values()) {
    // Only what went out: a receipt under the same reference is not undone here.
    if (taken.qty >= 0 && taken.cost >= 0) continue;
    const [lot] = await tx.select().from(stockLots).where(eq(stockLots.id, taken.lotId));
    if (!lot) continue;
    await setLot(tx, lot, lot.qtyLeft - taken.qty, lot.costLeftPaise - taken.cost);
    await tx.insert(stockMoves).values({ kind: taken.kind, itemId: taken.itemId, lotId: lot.id, qty: -taken.qty, costPaise: -taken.cost, reason: "returned", refType, refId, refLabel: taken.label, note, byName });
  }
  // What came back pays off anything sold or used short in the meantime.
  for (const item of items) await makeGood(tx, item, byName);
}

/**
 * Puts some of one item back into the batches a reference took it from, the latest taken first: part of an order coming
 * back. Answers with how much went back, which is less than asked when the reference never took that much.
 */
export async function putBackSome(tx: Tx, ref: { type: StockRef["type"]; id: string; label: string }, item: ItemKey, qty: number, byName: string, note = ""): Promise<number> {
  await lockItem(tx, item);
  const moves = await tx
    .select()
    .from(stockMoves)
    .where(and(eq(stockMoves.refType, ref.type), eq(stockMoves.refId, ref.id), eq(stockMoves.kind, item.kind), eq(stockMoves.itemId, item.itemId)))
    .orderBy(asc(stockMoves.at), asc(stockMoves.id));
  const net = new Map<string, { qty: number; cost: number }>();
  for (const m of moves) {
    const sum = net.get(m.lotId) ?? { qty: 0, cost: 0 };
    sum.qty += m.qty;
    sum.cost += m.costPaise;
    net.set(m.lotId, sum);
  }
  let left = qty;
  for (const [lotId, taken] of [...net].reverse()) {
    const out = -taken.qty;
    if (left <= 0) break;
    if (out <= 0) continue;
    const back = Math.min(left, out);
    const cost = back === out ? -taken.cost : Math.round((-taken.cost * back) / out);
    const [lot] = await tx.select().from(stockLots).where(eq(stockLots.id, lotId));
    if (!lot) continue;
    await setLot(tx, lot, lot.qtyLeft + back, lot.costLeftPaise + cost);
    await tx.insert(stockMoves).values({ kind: item.kind, itemId: item.itemId, lotId, qty: back, costPaise: cost, reason: "returned", refType: ref.type, refId: ref.id, refLabel: ref.label, note, byName });
    left -= back;
  }
  await makeGood(tx, item, byName);
  return qty - left;
}

/* ---------------------------------------------------------------- reading */

export interface Level {
  /** Base units; negative when more was used than entered. */
  qty: number;
  /** What the stock on hand cost. */
  costPaise: number;
  /** Cost per base unit of the oldest stock there, else of the last received; 0 when nothing ever was. */
  unitCost: number;
  /** Batches, oldest first, for working out what a quantity would cost. */
  lots: { qtyLeft: number; costLeftPaise: number; receivedAt: Date; expiresOn: string | null }[];
}

const EMPTY: Level = { qty: 0, costPaise: 0, unitCost: 0, lots: [] };

/** Stock levels by `keyOf`. Items never received are not in the map: use `levelOf`. */
export async function stockLevels(executor: Executor = db(), only?: { kind?: StockKind; itemIds?: string[] }): Promise<Map<string, Level>> {
  if (only?.itemIds && !only.itemIds.length) return new Map();
  const filter = and(only?.kind ? eq(stockLots.kind, only.kind) : undefined, only?.itemIds ? inArray(stockLots.itemId, only.itemIds) : undefined);
  const rows = await executor.select().from(stockLots).where(and(eq(stockLots.open, true), filter)).orderBy(asc(stockLots.receivedAt), asc(stockLots.id));
  const levels = new Map<string, Level>();
  const level = (key: string) => {
    let found = levels.get(key);
    if (!found) levels.set(key, (found = { qty: 0, costPaise: 0, unitCost: 0, lots: [] }));
    return found;
  };
  for (const lot of rows) {
    const l = level(keyOf(lot));
    l.qty += lot.qtyLeft;
    l.costPaise += lot.costLeftPaise;
    if (lot.qtyLeft > 0) {
      l.lots.push({ qtyLeft: lot.qtyLeft, costLeftPaise: lot.costLeftPaise, receivedAt: lot.receivedAt, expiresOn: lot.expiresOn });
      if (!l.unitCost) l.unitCost = lot.costLeftPaise / lot.qtyLeft;
    }
  }
  // Nothing left of an item: its last price is still the best guess of what more will cost.
  const past = await executor.select().from(stockLots).where(filter).orderBy(asc(stockLots.receivedAt));
  const last = new Map<string, number>();
  for (const lot of past) if (lot.qtyIn > 0) last.set(keyOf(lot), lot.costPaise / lot.qtyIn);
  for (const [key, unitCost] of last) if (!level(key).unitCost) level(key).unitCost = unitCost;
  return levels;
}

export const levelOf = (levels: Map<string, Level>, item: ItemKey): Level => levels.get(keyOf(item)) ?? EMPTY;

/** What a quantity would cost if taken now, oldest first; anything not in stock is priced at the last rate. */
export function estimateCost(level: Level, qty: number): { costPaise: number; shortQty: number } {
  let need = qty;
  let costPaise = 0;
  for (const lot of level.lots) {
    if (need <= 0) break;
    const take = Math.min(need, lot.qtyLeft);
    costPaise += share(lot, take);
    need -= take;
  }
  const short = Math.max(0, need);
  return { costPaise: costPaise + Math.round(short * level.unitCost), shortQty: short };
}

/** Every material and catalogue item with what is in stock: for pickers and stock tables. */
export async function stockItems(executor: Executor = db()): Promise<StockItem[]> {
  const [mats, sweets, levels] = await Promise.all([executor.select().from(materials), executor.select().from(products), stockLevels(executor)]);
  const item = (kind: StockKind, itemId: string, code: string | null, name: string, unit: UnitKind, group: string, minQty: number | null, isActive: boolean): StockItem => {
    const level = levelOf(levels, { kind, itemId });
    return { kind, itemId, code: code ?? "", name, unit, group, onHandQty: level.qty, minQty, ratePaise: Math.round(level.unitCost * BASE_PER_UNIT[unit]), isActive };
  };
  return [
    ...mats.map((m) => item("material", m.id, m.code, m.name, m.unit, MATERIAL_KIND_LABELS[m.kind], m.minQty, m.isActive)),
    ...sweets.map((p) => item("product", p.id, p.code, p.name, stockUnit(p), CATEGORY_LABELS[p.category as Category] ?? p.category, p.minStockQty, p.isActive)),
  ].sort((a, b) => a.name.localeCompare(b.name));
}
