/** Raw materials and packaging: what each is, how much is there, and when to buy more. */
import {
  BASE_PER_UNIT,
  MATERIAL_KIND_LABELS,
  UNIT_KIND_LABELS,
  formatQty,
  type Material,
  type MaterialList,
  type UnitKind,
  type materialSchema,
} from "@hetal/core";
import { and, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Executor } from "../db/client";
import { boms, materials, purchases, stockLots, suppliers } from "../db/schema";
import { invalid, notFound } from "../http/errors";
import { audit, diff, showYesNo, type By, type FieldSpec } from "./audit";
import { assertCodeFree, codeTaken, isCodeViolation, storedCode } from "./itemCodes";
import { levelOf, stockLevels, type Level } from "./stock";
import { stockChanged } from "./stockAlerts";
import { addOpening } from "./stockBook";
import { isUniqueViolation } from "./util";

type Row = typeof materials.$inferSelect;
type Values = z.output<typeof materialSchema>;

function toMaterial(row: Row, level: Level, supplierName: string): Material {
  const onHandQty = level.qty;
  const expiries = level.lots.flatMap((l) => (l.expiresOn ? [l.expiresOn] : [])).sort();
  return {
    id: row.id,
    ref: encryptId(row.id),
    name: row.name,
    code: row.code ?? "",
    kind: row.kind,
    unit: row.unit,
    minQty: row.minQty,
    reorderQty: row.reorderQty,
    supplierId: row.supplierId,
    supplierName,
    hsn: row.hsn,
    gstRate: row.gstRate,
    notes: row.notes,
    isActive: row.isActive,
    onHandQty,
    valuePaise: level.costPaise,
    ratePaise: Math.round(level.unitCost * BASE_PER_UNIT[row.unit]),
    batches: level.lots.map((l) => ({ qty: l.qtyLeft, ratePaise: Math.round((l.costLeftPaise * BASE_PER_UNIT[row.unit]) / l.qtyLeft), receivedAt: l.receivedAt.toISOString(), expiresOn: l.expiresOn })),
    expiresOn: expiries[0] ?? null,
    // The same rule as the alerts (services/stockAlerts).
    low: row.isActive && (onHandQty < 0 || (row.minQty !== null && onHandQty < row.minQty)),
    suggestQty: row.reorderQty || Math.max(0, (row.minQty ?? 0) * 2 - onHandQty),
  };
}

export async function listMaterials(): Promise<MaterialList> {
  const [rows, sellers, levels] = await Promise.all([
    db().select().from(materials),
    db().select({ id: suppliers.id, name: suppliers.name, isActive: suppliers.isActive }).from(suppliers),
    stockLevels(db(), { kind: "material" }),
  ]);
  const names = new Map(sellers.map((s) => [s.id, s.name]));
  // Names are encrypted, so they are put in order here.
  return {
    materials: rows.map((r) => toMaterial(r, levelOf(levels, { kind: "material", itemId: r.id }), names.get(r.supplierId ?? "") ?? "")).sort((a, b) => a.name.localeCompare(b.name)),
    suppliers: sellers.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function getMaterial(id: string): Promise<Material> {
  const [row] = await db().select().from(materials).where(eq(materials.id, id));
  if (!row) throw notFound("That material");
  const [levels, supplierName] = await Promise.all([stockLevels(db(), { kind: "material", itemIds: [id] }), nameOfSupplier(db(), row.supplierId)]);
  return toMaterial(row, levelOf(levels, { kind: "material", itemId: id }), supplierName);
}

async function nameOfSupplier(executor: Executor, id: string | null): Promise<string> {
  if (!id) return "";
  const [row] = await executor.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, id));
  if (!row) throw invalid("Choose the supplier again", { supplierId: "That supplier does not exist" });
  return row.name;
}

/* ---------------------------------------------------------------- writing */

const qtyIn = (unit: UnitKind) => (value: unknown) => (typeof value === "number" ? formatQty(value, unit) : "");

const fields = (unit: UnitKind): Record<string, FieldSpec> => ({
  name: { label: "Name" },
  code: { label: "Code" },
  kind: { label: "Kind" },
  measured: { label: "Measured" },
  minQty: { label: "Low-stock level", show: qtyIn(unit) },
  reorderQty: { label: "Usual buying quantity", show: qtyIn(unit) },
  supplier: { label: "Usual supplier" },
  hsn: { label: "HSN code" },
  gstRate: { label: "GST rate (%)" },
  notes: { label: "Notes" },
  isActive: { label: "In use", show: showYesNo },
});

/** The material as its history describes it: in words, not codes and ids. */
const inWords = (row: Row, supplier: string) => ({ ...row, kind: MATERIAL_KIND_LABELS[row.kind], measured: UNIT_KIND_LABELS[row.unit], supplier });

/** What the history would say about one save, for saving many at once. `before` is null for a new material. */
export const materialChanges = (before: Row | null, beforeSupplier: string, after: Row, afterSupplier: string) =>
  diff(before ? inWords(before, beforeSupplier) : null, inWords(after, afterSupplier), fields(after.unit));

const asValues = ({ opening: _opening, ...values }: Values) => ({ ...values, code: storedCode(values.code) });

async function unique<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    // On the field, so the cursor goes to the name.
    if (isUniqueViolation(err)) throw isCodeViolation(err) ? codeTaken() : invalid("A material with this name already exists", { name: "Already in the list" });
    throw err;
  }
}

export async function createMaterial(input: Values, by: By): Promise<Material> {
  const id = await unique(() =>
    db().transaction(async (tx) => {
      const supplier = await nameOfSupplier(tx, input.supplierId);
      await assertCodeFree(tx, input.code);
      const [row] = await tx.insert(materials).values(asValues(input)).returning();
      await audit(tx, by, { module: "material", recordId: row!.id, label: row!.name, action: "Created", changes: diff(null, inWords(row!, supplier), fields(row!.unit)) });
      if (input.opening) await addOpening(tx, { kind: "material", itemId: row!.id }, { name: row!.name, unit: row!.unit, minQty: row!.minQty }, input.opening, by);
      return row!.id;
    }),
  );
  stockChanged();
  return getMaterial(id);
}

/** Quantities are stored in the unit's own base, so it cannot change once anything has been counted in it. */
async function unitInUse(executor: Executor, id: string): Promise<boolean> {
  const [lot] = await executor
    .select({ id: stockLots.id })
    .from(stockLots)
    .where(and(eq(stockLots.kind, "material"), eq(stockLots.itemId, id)))
    .limit(1);
  if (lot) return true;
  const recipes = await executor.select({ lines: boms.lines }).from(boms);
  if (recipes.some((b) => b.lines.some((l) => l.itemId === id))) return true;
  const waiting = await executor
    .select({ lines: purchases.lines })
    .from(purchases)
    .where(inArray(purchases.status, ["draft", "ordered", "part_received"]));
  return waiting.some((p) => p.lines.some((l) => l.itemId === id));
}

export async function updateMaterial(id: string, input: Values, by: By): Promise<Material> {
  await unique(() =>
    db().transaction(async (tx) => {
      const [before] = await tx.select().from(materials).where(eq(materials.id, id)).for("update");
      if (!before) throw notFound("That material");
      if (before.unit !== input.unit && (await unitInUse(tx, id))) throw invalid("Stock, a BOM or a purchase already uses this unit, so it cannot change. Add a new material instead.", { unit: "Cannot change" });
      const was = await nameOfSupplier(tx, before.supplierId);
      const now = await nameOfSupplier(tx, input.supplierId);
      await assertCodeFree(tx, input.code, id);
      const [after] = await tx.update(materials).set(asValues(input)).where(eq(materials.id, id)).returning();
      const changes = diff(inWords(before, was), inWords(after!, now), fields(after!.unit));
      if (changes.length) await audit(tx, by, { module: "material", recordId: id, label: after!.name, action: "Details changed", changes });
    }),
  );
  stockChanged();
  return getMaterial(id);
}
