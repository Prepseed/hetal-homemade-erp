/**
 * Running low: raw materials, packaging and finished goods. Screens update live, and a notice goes out the moment an
 * item drops below its level, so nobody has to remember to look.
 */
import { addDays, formatQty, todayIso, type ItemKey, type StockAlert, type StockAlerts } from "@hetal/core";
import { db, type Executor } from "../db/client";
import { materials } from "../db/schema";
import { changed, notice } from "../realtime";
import { availability } from "./availability";
import { keyOf, stockItems, stockLevels } from "./stock";

export async function stockAlerts(executor: Executor = db(), today: string = todayIso()): Promise<StockAlerts> {
  return (await readStock(executor, today)).alerts;
}

/** The alerts, and how much of each item there is to use or sell (free stock for finished goods), by `keyOf`. */
async function readStock(executor: Executor, today: string): Promise<{ alerts: StockAlerts; have: Map<string, number> }> {
  const [items, rows, levels, mats] = await Promise.all([
    stockItems(executor),
    availability(executor, today),
    stockLevels(executor),
    executor.select({ id: materials.id, reorderQty: materials.reorderQty }).from(materials),
  ]);
  const reorder = new Map(mats.map((m) => [m.id, m.reorderQty]));
  const byKey = new Map(items.map((i) => [keyOf(i), i]));

  const low: StockAlert[] = items
    .filter((i) => i.kind === "material" && i.isActive && (i.onHandQty < 0 || (i.minQty !== null && i.onHandQty < i.minQty)))
    .map((i) => {
      const minQty = i.minQty ?? 0;
      return { kind: i.kind, itemId: i.itemId, name: i.name, unit: i.unit, group: i.group, haveQty: i.onHandQty, minQty, suggestQty: reorder.get(i.itemId) || Math.max(0, minQty * 2 - i.onHandQty) };
    });

  const finished: StockAlert[] = rows
    .filter((r) => r.isActive && r.low)
    .map((r) => ({ kind: "product", itemId: r.productId, name: r.name, unit: r.unit, group: r.group, haveQty: r.freeQty, minQty: r.minQty!, suggestQty: Math.max(0, r.minQty! * 2 - r.freeQty) + r.toMakeQty }));

  const soon = addDays(today, 3);
  const expiring: StockAlerts["expiring"] = [];
  for (const [key, level] of levels) {
    const item = byKey.get(key);
    if (!item) continue;
    for (const lot of level.lots) {
      if (lot.expiresOn && lot.expiresOn <= soon) expiring.push({ kind: item.kind, itemId: item.itemId, name: item.name, unit: item.unit, qty: lot.qtyLeft, expiresOn: lot.expiresOn });
    }
  }

  const have = new Map<string, number>(items.filter((i) => i.kind === "material").map((i) => [keyOf(i), i.onHandQty]));
  for (const r of rows) have.set(keyOf({ kind: "product", itemId: r.productId }), r.freeQty);

  return {
    alerts: {
      materials: low,
      finished,
      toMake: rows.filter((r) => r.toMakeQty > 0).map((r) => ({ productId: r.productId, name: r.name, unit: r.unit, qty: r.toMakeQty })),
      expiring: expiring.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn)),
    },
    have,
  };
}

/* ---------------------------------------------------------------- the moment something drops */

const store = globalThis as unknown as { hetalLow?: { told: Set<string> | null; had: Map<string, number>; timer: ReturnType<typeof setTimeout> | null } };
const state = () => (store.hetalLow ??= { told: null, had: new Map(), timer: null });

const path = (item: ItemKey) => (item.kind === "material" ? "/materials" : "/finished");

/**
 * Tells the people who can act about items that have newly dropped below their level. Only a fall counts: an item just
 * added, or a level just set on something already short, is not news to whoever typed it.
 */
export async function announceLowStock(): Promise<void> {
  const s = state();
  const {
    alerts: { materials: bought, finished },
    have,
  } = await readStock(db(), todayIso());
  const all = [...bought, ...finished];
  const fell = (key: string) => (have.get(key) ?? 0) < (s.had.get(key) ?? -Infinity);
  const fresh = s.told ? all.filter((a) => !s.told!.has(keyOf(a)) && fell(keyOf(a))) : [];
  s.told = new Set(all.map(keyOf));
  s.had = have;
  for (const kind of ["material", "product"] as const) {
    const list = fresh.filter((a) => a.kind === kind);
    if (!list.length) continue;
    const [first] = list;
    const names = list.map((a) => `${a.name}: ${formatQty(a.haveQty, a.unit)} left (level ${formatQty(a.minQty, a.unit)})`);
    notice(kind === "material" ? ["purchase"] : ["production"], {
      title: list.length === 1 ? `Running low: ${first!.name}` : `${list.length} ${kind === "material" ? "materials" : "items"} running low`,
      body: names.slice(0, 3).join("\n") + (names.length > 3 ? `\nand ${names.length - 3} more` : ""),
      path: path(first!),
    });
  }
}

/** Remembers what is low now without saying anything, so only later drops are announced. Run at start-up. */
export async function primeLowStock(): Promise<void> {
  const { alerts, have } = await readStock(db(), todayIso());
  const s = state();
  s.told = new Set([...alerts.materials, ...alerts.finished].map(keyOf));
  s.had = have;
}

/**
 * Call after any transaction that moves stock or changes a low-stock level has committed: open screens re-read at
 * once, and a moment later anything newly low is announced.
 */
export function stockChanged(): void {
  changed("stock");
  const s = state();
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => {
    s.timer = null;
    announceLowStock().catch((err) => console.error("low-stock check failed", err));
  }, 1500);
  s.timer.unref?.();
}
