/**
 * Batches: planned from a recipe, then marked made with what really went in and came out. Marking one made takes the
 * materials out oldest first and puts the finished item into stock at what it cost, all in one transaction.
 */
import {
  PRODUCTION_STATUS_LABELS,
  formatDay,
  formatMoney,
  formatQty,
  scaleBomCosts,
  scaleBomQty,
  todayIso,
  type ItemKey,
  type ProductionStatus,
  type RunDetail,
  type RunInput,
  type RunInputRow,
  type RunRow,
  type runDoneSchema,
  type runMadeSchema,
  type runPlanSchema,
  type runUndoSchema,
} from "@hetal/core";
import { and, asc, between, desc, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { boms, productionRuns, stockLots, stockMoves } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, diff, historyOf, type By, type FieldSpec } from "./audit";
import { costLines, costTotals, stockBook, type StockBook } from "./boms";
import { keyOf, levelOf, lockItem, putBack, receiveStock, takeMany, untouched, withdrawLot, type StockRef } from "./stock";
import { stockChanged } from "./stockAlerts";
import { isRealDate, nextNumber } from "./util";

type Row = typeof productionRuns.$inferSelect;
type DoneValues = z.output<typeof runDoneSchema>;

const refOf = (run: Row): StockRef => ({ type: "production", id: run.id, label: run.runNo });

/* ---------------------------------------------------------------- reading */

/** Run id -> item -> amount, added up here because the columns are sealed. */
type PerRun = Map<string, Map<string, number>>;

function addTo(map: PerRun, runId: string, key: string, amount: number): void {
  let items = map.get(runId);
  if (!items) map.set(runId, (items = new Map()));
  items.set(key, (items.get(key) ?? 0) + amount);
}

/**
 * What each made batch's materials cost, from the stock movements themselves: material used before its purchase was
 * entered is priced only when the purchase arrives, and the batch's cost must follow.
 */
async function actualCosts(executor: Executor, runIds: string[]): Promise<{ cost: PerRun; owed: PerRun }> {
  const cost: PerRun = new Map();
  const owed: PerRun = new Map();
  if (!runIds.length) return { cost, owed };
  // What was put back when a batch was undone is taken off, should it have been made again since.
  const moves = await executor
    .select()
    .from(stockMoves)
    .where(and(eq(stockMoves.refType, "production"), inArray(stockMoves.reason, ["used", "returned"]), inArray(stockMoves.refId, runIds)));
  for (const m of moves) addTo(cost, m.refId!, keyOf(m), -m.costPaise);
  const lots = await executor
    .select()
    .from(stockLots)
    .where(and(eq(stockLots.refType, "production"), eq(stockLots.open, true), inArray(stockLots.refId, runIds)));
  for (const lot of lots) if (lot.qtyLeft < 0) addTo(owed, lot.refId!, keyOf(lot), -lot.qtyLeft);
  return { cost, owed };
}

/**
 * Planned batches in the order they are to be made: each is priced and checked against what the ones ahead of it leave,
 * so two batches are never both promised the same kilo.
 */
async function queue(executor: Executor, book: StockBook): Promise<Map<string, RunInputRow[]>> {
  const runs = await executor.select().from(productionRuns).where(eq(productionRuns.status, "planned")).orderBy(asc(productionRuns.date), asc(productionRuns.createdAt));
  const ahead = new Map<string, number>();
  const out = new Map<string, RunInputRow[]>();
  for (const run of runs) {
    const costed = costLines(
      book,
      run.inputs.map((i) => ({ kind: i.kind, itemId: i.itemId, qty: i.plannedQty })),
      ahead,
    );
    out.set(
      run.id,
      run.inputs.map((input, i) => ({ ...input, costPaise: costed[i]!.costPaise, onHandQty: costed[i]!.onHandQty, shortQty: costed[i]!.shortQty, unpriced: costed[i]!.unpriced })),
    );
    for (const input of run.inputs) ahead.set(keyOf(input), (ahead.get(keyOf(input)) ?? 0) + input.plannedQty);
  }
  return out;
}

async function describe(rows: Row[], executor: Executor = db()): Promise<(RunRow & { inputs: RunInputRow[] })[]> {
  const book = await stockBook(executor);
  const made = await actualCosts(executor, rows.filter((r) => r.status === "done").map((r) => r.id));
  const planned = rows.some((r) => r.status === "planned") ? await queue(executor, book) : new Map<string, RunInputRow[]>();

  return rows.map((run) => {
    const product = book.item({ kind: "product", itemId: run.productId });
    const unit = product?.unit ?? "weight";
    const inputs: RunInputRow[] =
      planned.get(run.id) ??
      run.inputs.map((input) => {
        const used = run.status === "done";
        const costPaise = used ? (made.cost.get(run.id)?.get(keyOf(input)) ?? 0) : 0;
        const shortQty = used ? (made.owed.get(run.id)?.get(keyOf(input)) ?? 0) : 0;
        return { ...input, costPaise, shortQty, onHandQty: levelOf(book.levels, input).qty, unpriced: used && (input.usedQty ?? 0) > 0 && !costPaise && !shortQty };
      });
    // A cancelled batch cost nothing, whatever it had been expected to.
    const materials = run.status === "cancelled" ? 0 : inputs.reduce((sum, i) => sum + i.costPaise, 0);
    const totals = costTotals(materials, run.status === "cancelled" ? [] : run.otherCosts, (run.status === "done" ? run.madeQty : run.plannedQty) ?? 0, unit);
    return {
      id: run.id,
      ref: encryptId(run.id),
      runNo: run.runNo,
      productId: run.productId,
      productName: product?.name ?? "Removed item",
      unit,
      status: run.status,
      date: run.date,
      plannedQty: run.plannedQty,
      madeQty: run.madeQty,
      expiresOn: run.expiresOn,
      notes: run.notes,
      createdBy: run.createdBy,
      createdAt: run.createdAt.toISOString(),
      doneBy: run.doneBy,
      doneAt: run.doneAt?.toISOString() ?? null,
      shortCount: inputs.filter((i) => i.shortQty > 0).length,
      ...totals,
      inputs,
    };
  });
}

/**
 * Planned batches are all listed, soonest first, whatever their date: they are waiting to be made. Made and cancelled
 * ones are picked by date, latest first.
 */
export async function listRuns(filter: { status?: ProductionStatus; from?: string; to?: string }): Promise<RunRow[]> {
  const status = filter.status ?? "planned";
  const dated = status !== "planned" && filter.from && filter.to ? between(productionRuns.date, filter.from, filter.to) : undefined;
  const order = status === "planned" ? [asc(productionRuns.date), asc(productionRuns.createdAt)] : [desc(productionRuns.date), desc(productionRuns.createdAt)];
  const rows = await db()
    .select()
    .from(productionRuns)
    .where(and(eq(productionRuns.status, status), dated))
    .orderBy(...order);
  if (!rows.length) return [];
  return (await describe(rows)).map(({ inputs: _inputs, ...row }) => row);
}

export async function getRun(id: string): Promise<RunDetail> {
  const [run] = await db().select().from(productionRuns).where(eq(productionRuns.id, id));
  if (!run) throw notFound("That batch");
  const [[row], history, made] = await Promise.all([describe([run]), historyOf("production", id), madeLots(db(), id)]);
  return { ...row!, otherCosts: run.otherCosts, history, canUndo: run.status === "done" && made.every(untouched) };
}

/** The batch of finished goods a run put into stock. One taken back has nothing to count (`qtyIn` 0). */
async function madeLots(executor: Executor, runId: string): Promise<(typeof stockLots.$inferSelect)[]> {
  const lots = await executor
    .select()
    .from(stockLots)
    .where(and(eq(stockLots.refType, "production"), eq(stockLots.refId, runId), eq(stockLots.source, "made")));
  return lots.filter((lot) => lot.qtyIn > 0);
}

/* ---------------------------------------------------------------- writing */

const FIELDS: Record<string, FieldSpec> = {
  item: { label: "Item" },
  quantity: { label: "Quantity" },
  date: { label: "Date", show: (value) => (value ? formatDay(String(value)) : "") },
  used: { label: "Used" },
  cost: { label: "Cost" },
  expiresOn: { label: "Best before", show: (value) => (value ? formatDay(String(value)) : "") },
  notes: { label: "Notes" },
};

function outputOf(book: StockBook, productId: string) {
  const product = book.item({ kind: "product", itemId: productId });
  if (!product) throw invalid("That item does not exist", { productId: "Choose the item" });
  return product;
}

/** A batch from the item's recipe, stretched to the quantity asked. Without a recipe nothing is listed. */
async function fromRecipe(tx: Tx, book: StockBook, productId: string, qty: number) {
  const [recipe] = await tx
    .select()
    .from(boms)
    .where(and(eq(boms.kind, "recipe"), eq(boms.productId, productId), eq(boms.isActive, true)));
  const lines = recipe
    ? recipe.lines.map((l) => ({ kind: l.kind, itemId: l.itemId, qty: scaleBomQty(l.qty, qty, recipe.outputQty, book.item(l)?.unit ?? "weight") }))
    : [];
  const inputs: RunInput[] = costLines(book, lines).map((l) => ({ kind: l.kind, itemId: l.itemId, name: l.name, unit: l.unit, plannedQty: l.qty, usedQty: null, costPaise: l.costPaise }));
  return { inputs, otherCosts: recipe ? scaleBomCosts(recipe.otherCosts, qty, recipe.outputQty) : [] };
}

async function newRun(tx: Tx, book: StockBook, v: { productId: string; qty: number; date: string; notes: string }, by: By): Promise<Row> {
  const { inputs, otherCosts } = await fromRecipe(tx, book, v.productId, v.qty);
  const materialCostPaise = inputs.reduce((sum, i) => sum + i.costPaise, 0);
  const runNo = `PRD-${await nextNumber(tx, "production", 101)}`;
  const [run] = await tx
    .insert(productionRuns)
    .values({
      runNo,
      productId: v.productId,
      status: "planned",
      date: v.date,
      plannedQty: v.qty,
      inputs,
      otherCosts,
      materialCostPaise,
      totalCostPaise: materialCostPaise + otherCosts.reduce((sum, c) => sum + c.amountPaise, 0),
      notes: v.notes,
      createdBy: by.name,
    })
    .returning();
  return run!;
}

export async function planRun(input: z.output<typeof runPlanSchema>, by: By): Promise<RunDetail> {
  if (!isRealDate(input.date)) throw invalid("Choose a date", { date: "Choose a date" });
  if (input.date < todayIso()) throw invalid("A batch is planned for today or later. If it is already made, use “Made it now”.", { date: "Today or later" });
  const id = await db().transaction(async (tx) => {
    const book = await stockBook(tx);
    const product = outputOf(book, input.productId);
    const run = await newRun(tx, book, input, by);
    const words = { item: product.name, quantity: formatQty(input.qty, product.unit), date: input.date, notes: input.notes };
    await audit(tx, by, { module: "production", recordId: run.id, label: `${run.runNo} · ${product.name}`, action: "Planned", changes: diff(null, words, FIELDS) });
    return run.id;
  });
  changed("production");
  return getRun(id);
}

/**
 * Takes every item's lock in the one order stock is locked in, the output's too, so two batches that use each other's
 * items cannot wait on one another.
 */
async function lockItems(tx: Tx, items: ItemKey[]): Promise<void> {
  const unique = new Map(items.map((i) => [keyOf(i), i]));
  for (const key of [...unique.keys()].sort((a, b) => a.localeCompare(b))) await lockItem(tx, unique.get(key)!);
}

function checkDates(v: DoneValues): void {
  if (!isRealDate(v.date)) throw invalid("Choose the day it was made", { date: "Choose a date" });
  if (v.date > todayIso()) throw invalid("That day has not come yet", { date: "Today or earlier" });
  if (v.expiresOn && (!isRealDate(v.expiresOn) || v.expiresOn < v.date)) throw invalid("Best before is earlier than the day it was made", { expiresOn: "Not before the day made" });
}

/** The heart of it: materials out oldest first, the finished item in at what they and the other costs came to. */
async function finish(tx: Tx, book: StockBook, run: Row, v: DoneValues, by: By): Promise<void> {
  const product = outputOf(book, run.productId);
  const used = v.inputs.filter((l) => l.qty > 0);
  for (const line of used) {
    if (!book.item(line)) throw invalid("One of the materials no longer exists", { inputs: "Choose the material again" });
    if (line.kind === "product" && line.itemId === run.productId) throw invalid("An item cannot be made out of itself", { inputs: "An item cannot go into itself" });
  }

  await lockItems(tx, [...used, { kind: "product", itemId: run.productId }]);
  const taken = await takeMany(
    tx,
    used.map((l) => ({ kind: l.kind, itemId: l.itemId, qty: l.qty, reason: "used" as const, ref: refOf(run), byName: by.name })),
  );
  const costs = new Map(used.map((l, i) => [keyOf(l), taken[i]!.costPaise]));
  const materialCostPaise = taken.reduce((sum, t) => sum + t.costPaise, 0);
  const totalCostPaise = materialCostPaise + v.otherCosts.reduce((sum, c) => sum + c.amountPaise, 0);

  // Material used before its purchase was entered has no cost yet. The sweets still carry it, at the last rate paid,
  // so they are not valued too cheaply; the batch's own cost follows the real price when the purchase arrives.
  const owedPaise = used.reduce((sum, l, i) => sum + Math.round(taken[i]!.shortQty * levelOf(book.levels, l).unitCost), 0);

  await receiveStock(tx, {
    kind: "product",
    itemId: run.productId,
    qty: v.madeQty,
    costPaise: totalCostPaise + owedPaise,
    reason: "made",
    ref: refOf(run),
    byName: by.name,
    expiresOn: v.expiresOn,
    // Entered a day late, it still counts as made that day, so it is sold before anything made since.
    receivedAt: v.date < todayIso() ? new Date(`${v.date}T12:00:00+05:30`) : undefined,
  });

  // What was planned and what went in, side by side; anything added on the day is listed after.
  const planned = new Map(run.inputs.map((i) => [keyOf(i), i]));
  const went = new Map(used.map((l) => [keyOf(l), l]));
  const inputs: RunInput[] = [...new Set([...planned.keys(), ...went.keys()])].map((key) => {
    const before = planned.get(key);
    const item = (before ?? went.get(key))!;
    const info = book.item(item);
    return {
      kind: item.kind,
      itemId: item.itemId,
      name: info?.name ?? before!.name,
      unit: info?.unit ?? before!.unit,
      plannedQty: before?.plannedQty ?? 0,
      usedQty: went.get(key)?.qty ?? 0,
      costPaise: costs.get(key) ?? 0,
    };
  });

  await tx
    .update(productionRuns)
    .set({ status: "done", date: v.date, madeQty: v.madeQty, inputs, otherCosts: v.otherCosts, materialCostPaise, totalCostPaise, expiresOn: v.expiresOn, notes: v.notes, doneBy: by.name, doneAt: new Date() })
    .where(eq(productionRuns.id, run.id));

  const words = {
    quantity: formatQty(v.madeQty, product.unit),
    date: v.date,
    used: inputs.filter((i) => i.usedQty).map((i) => `${i.name} ${formatQty(i.usedQty!, i.unit)}`).join(", "),
    cost: formatMoney(totalCostPaise),
    expiresOn: v.expiresOn,
  };
  await audit(tx, by, { module: "production", recordId: run.id, label: `${run.runNo} · ${product.name}`, action: "Made", changes: diff(null, words, FIELDS) });
}

/** The row, locked, so a second press cannot take the materials twice. */
async function plannedRun(tx: Tx, id: string): Promise<Row> {
  const [run] = await tx.select().from(productionRuns).where(eq(productionRuns.id, id)).for("update");
  if (!run) throw notFound("That batch");
  if (run.status !== "planned") throw conflict(run.status === "done" ? `${run.runNo} is already marked made` : `${run.runNo} was cancelled`);
  return run;
}

export async function completeRun(id: string, input: DoneValues, by: By): Promise<RunDetail> {
  checkDates(input);
  await db().transaction(async (tx) => {
    const run = await plannedRun(tx, id);
    await finish(tx, await stockBook(tx), run, input, by);
  });
  stockChanged();
  changed("production");
  return getRun(id);
}

/** Made without planning first: the batch is written and finished in one go. */
export async function madeNow(input: z.output<typeof runMadeSchema>, by: By): Promise<RunDetail> {
  checkDates(input);
  const id = await db().transaction(async (tx) => {
    const book = await stockBook(tx);
    outputOf(book, input.productId);
    const run = await newRun(tx, book, { productId: input.productId, qty: input.madeQty, date: input.date, notes: input.notes }, by);
    await finish(tx, book, run, input, by);
    return run.id;
  });
  stockChanged();
  changed("production");
  return getRun(id);
}

/**
 * Marked made by mistake: the batch made leaves stock and the materials go back into the batches they came from, as long
 * as none of what was made has been sold or used.
 */
export async function undoRun(id: string, input: z.output<typeof runUndoSchema>, by: By): Promise<RunDetail> {
  await db().transaction(async (tx) => {
    const [run] = await tx.select().from(productionRuns).where(eq(productionRuns.id, id)).for("update");
    if (!run) throw notFound("That batch");
    if (run.status !== "done") throw conflict(`${run.runNo} is not marked made`);
    await lockItems(tx, [...run.inputs, { kind: "product", itemId: run.productId }]);
    const made = await madeLots(tx, id);
    if (!made.every(untouched)) throw conflict(`Some of what ${run.runNo} made has already been sold or used, so it cannot be undone. Correct the stock count instead.`);
    for (const lot of made) await withdrawLot(tx, lot, "made", by.name, "Batch undone");
    await putBack(tx, "production", id, by.name, "Batch undone");

    const book = await stockBook(tx);
    const product = book.item({ kind: "product", itemId: run.productId });
    // Back to what was planned: what was only added on the day is dropped.
    const planned = run.inputs.filter((i) => i.plannedQty > 0);
    const costed = costLines(
      book,
      planned.map((i) => ({ kind: i.kind, itemId: i.itemId, qty: i.plannedQty })),
    );
    const again = input.to === "planned";
    const inputs: RunInput[] = planned.map((i, n) => ({ ...i, usedQty: null, costPaise: again ? costed[n]!.costPaise : 0 }));
    const materialCostPaise = inputs.reduce((sum, i) => sum + i.costPaise, 0);
    await tx
      .update(productionRuns)
      .set({
        status: input.to,
        // A plan is for today or later.
        date: again && run.date < todayIso() ? todayIso() : run.date,
        madeQty: null,
        inputs,
        materialCostPaise,
        totalCostPaise: again ? materialCostPaise + run.otherCosts.reduce((sum, c) => sum + c.amountPaise, 0) : 0,
        expiresOn: null,
        doneBy: again ? null : by.name,
        doneAt: again ? null : new Date(),
      })
      .where(eq(productionRuns.id, id));
    await audit(tx, by, {
      module: "production",
      recordId: id,
      label: `${run.runNo} · ${product?.name ?? "Removed item"}`,
      action: "Made undone",
      changes: [
        { field: "Reason", from: "", to: input.reason },
        { field: "Status", from: PRODUCTION_STATUS_LABELS.done, to: PRODUCTION_STATUS_LABELS[input.to] },
        { field: "Made", from: formatQty(run.madeQty ?? 0, product?.unit ?? "weight"), to: "" },
      ],
    });
  });
  stockChanged();
  changed("production");
  return getRun(id);
}

export async function cancelRun(id: string, reason: string, by: By): Promise<RunDetail> {
  await db().transaction(async (tx) => {
    const run = await plannedRun(tx, id);
    const name = (await stockBook(tx)).item({ kind: "product", itemId: run.productId })?.name ?? "Removed item";
    await tx.update(productionRuns).set({ status: "cancelled", doneBy: by.name, doneAt: new Date() }).where(eq(productionRuns.id, id));
    await audit(tx, by, { module: "production", recordId: id, label: `${run.runNo} · ${name}`, action: "Cancelled", changes: reason ? [{ field: "Reason", from: "", to: reason }] : [] });
  });
  changed("production");
  return getRun(id);
}
