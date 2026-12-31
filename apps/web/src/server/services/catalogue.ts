import { CATEGORIES, CATEGORY_LABELS, stockUnit, todayIso, type BoxType, type Catalogue, type Category, type ItemKey, type Offer, type OfferKind, type OfferScope, type Product } from "@hetal/core";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { boms, boxTypes, offers, productionRuns, products, purchases, stockLots } from "../db/schema";
import { conflict, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, diff, showMoney, showYesNo, type AuditInput, type By, type FieldSpec } from "./audit";
import { BOX_PRICE_LABELS, PRODUCT_PRICE_LABELS } from "./priceHistory";
import { assertCodeFree, codeTaken, isCodeViolation, storedCode } from "./itemCodes";
import { getSettings } from "./settings";
import { lockItem } from "./stock";
import { isUniqueViolation } from "./util";

type ProductRow = typeof products.$inferSelect;
type BoxRow = typeof boxTypes.$inferSelect;

export const toProduct = (r: ProductRow): Product => ({ ...r, code: r.code ?? "", ref: encryptId(r.id), category: r.category as Category });
export const toBox = (r: BoxRow): BoxType => ({ ...r, ref: encryptId(r.id), allowedCategory: r.allowedCategory as Category | null });
export const toOffer = (r: typeof offers.$inferSelect): Offer => ({
  id: r.id,
  name: r.name,
  kind: r.kind as OfferKind,
  value: r.value,
  scope: r.scope as OfferScope,
  category: r.category as Category | null,
  targetId: r.targetId,
  startsOn: r.startsOn,
  endsOn: r.endsOn,
  isActive: r.isActive,
  ...(r.code ? { code: r.code.toUpperCase() } : {}),
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

/** Everything, including switched-off entries: old orders must still resolve their names. */
export async function getCatalogue(executor: Executor = db()): Promise<Catalogue> {
  // Names are encrypted, so they are put in order here. Sweets first, in the order the categories are listed.
  const byName = (a: { name: string }, z: { name: string }) => a.name.localeCompare(z.name);
  const p = (await executor.select().from(products)).map(toProduct);
  const b = (await executor.select().from(boxTypes)).map(toBox);
  const today = todayIso();
  // Oldest first: when two offers take the same amount off, the same one is picked every time.
  const running = await executor
    .select()
    .from(offers)
    .where(and(eq(offers.isActive, true), lte(offers.startsOn, today), gte(offers.endsOn, today)))
    .orderBy(asc(offers.createdAt));
  return {
    products: p.sort((a, z) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(z.category) || byName(a, z)),
    boxTypes: b.sort(byName),
    offers: running.map(toOffer),
    packSizes: (await getSettings(executor)).packSizes,
  };
}

/** What a new order may use. */
export function activeOnly(c: Catalogue): Catalogue {
  return {
    // The public order form is answered from this too: how low the shop lets its stock run, its own item codes, and who
    // set an offer up, are not the customer's business.
    products: c.products.filter((p) => p.isActive).map(({ minStockQty: _level, code: _code, ...p }) => p),
    boxTypes: c.boxTypes.filter((b) => b.isActive),
    offers: c.offers?.map((o) => ({ ...o, createdBy: "" })),
    packSizes: c.packSizes,
  };
}

/* ---------------------------------------------------------------- history */

const categoryName = (value: unknown) => (value ? (CATEGORY_LABELS[value as Category] ?? String(value)) : "");
const orAny = (value: unknown) => (value === null || value === undefined ? "Any" : String(value));

// Price fields must carry the labels price history reads back.
const PRODUCT_FIELDS: Record<string, FieldSpec> = {
  name: { label: "Name" },
  code: { label: "Code" },
  category: { label: "Category", show: categoryName },
  price250Paise: { label: PRODUCT_PRICE_LABELS.price250Paise, show: showMoney },
  price300Paise: { label: PRODUCT_PRICE_LABELS.price300Paise, show: showMoney },
  price500Paise: { label: PRODUCT_PRICE_LABELS.price500Paise, show: showMoney },
  price1000Paise: { label: PRODUCT_PRICE_LABELS.price1000Paise, show: showMoney },
  priceEachPaise: { label: PRODUCT_PRICE_LABELS.priceEachPaise, show: showMoney },
  unitLabel: { label: "Sold as" },
  piecesPer250g: { label: "Pieces per 250 g" },
  description: { label: "Description" },
  tags: { label: "Tags" },
  imageUrl: { label: "Photo" },
  priceNote: { label: "Price note" },
  shelfLifeMinDays: { label: "Shelf life from (days)" },
  shelfLifeMaxDays: { label: "Shelf life to (days)" },
  ingredients: { label: "Ingredients" },
  chocolateContent: { label: "Chocolate content" },
  gstRate: { label: "GST rate (%)" },
  hsn: { label: "HSN code" },
  minStockQty: { label: "Low-stock level (g or pcs)" },
  isActive: { label: "On sale", show: showYesNo },
};

const BOX_FIELDS: Record<string, FieldSpec> = {
  name: { label: "Name" },
  pieces: { label: "Pieces" },
  varietyCount: { label: "Varieties", show: orAny },
  piecesPerVariety: { label: "Pieces of each variety", show: orAny },
  allowedCategory: { label: "Takes only", show: (value) => categoryName(value) || "Any" },
  pricePaise: { label: BOX_PRICE_LABELS.pricePaise, show: showMoney },
  imageUrl: { label: "Photo" },
  isActive: { label: "On sale", show: showYesNo },
};

const PRICE_LABELS = new Set<string>([...Object.values(PRODUCT_PRICE_LABELS), ...Object.values(BOX_PRICE_LABELS)]);

type Saved = { id: string; name: string; isActive: boolean };

/** What the history says about one save, or null when nothing changed. */
function entryFor(module: "product" | "box", spec: Record<string, FieldSpec>, before: Saved | null, after: Saved): AuditInput | null {
  const changes = diff(before, after, spec);
  if (before && !changes.length) return null;
  let action = "Created";
  if (before && before.isActive !== after.isActive) action = after.isActive ? "Switched on" : "Switched off";
  else if (before) action = changes.some((c) => PRICE_LABELS.has(c.field)) ? "Price changed" : "Details changed";
  return { module, recordId: after.id, label: after.name, action, changes };
}

async function record(executor: Executor, by: By, module: "product" | "box", spec: Record<string, FieldSpec>, before: Saved | null, after: Saved): Promise<void> {
  const entry = entryFor(module, spec, before, after);
  if (entry) await audit(executor, by, entry);
}

/** The entry `recordProduct` would write, for saving many at once. */
export const productHistory = (before: ProductRow | null, after: ProductRow) => entryFor("product", PRODUCT_FIELDS, before, after);

/** The history entry for one save, `before` being null for a new record. Also used by the catalogue refresh script. */
export const recordProduct = (executor: Executor, by: By, before: ProductRow | null, after: ProductRow) => record(executor, by, "product", PRODUCT_FIELDS, before, after);
export const recordBoxType = (executor: Executor, by: By, before: BoxRow | null, after: BoxRow) => record(executor, by, "box", BOX_FIELDS, before, after);

/* ---------------------------------------------------------------- writing */

/** A save and its history entry happen together, or not at all. */
async function save<T>(what: "sweet" | "box type", run: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    const saved = await db().transaction(run);
    changed("catalogue");
    return saved;
  } catch (err) {
    if (isUniqueViolation(err)) throw isCodeViolation(err) ? codeTaken() : conflict(`A ${what} with this name already exists`);
    throw err;
  }
}

/**
 * Stock, BOMs, planned batches and open purchases hold quantities in grams or in pieces. Selling the item the other way
 * would read them all in the new measure, so it is refused while any of them exist.
 */
async function checkMeasure(tx: Tx, before: ProductRow, input: Omit<Product, "id">): Promise<void> {
  const was = stockUnit(toProduct(before));
  if (stockUnit({ ...toProduct(before), ...input }) === was) return;
  const item = { kind: "product" as const, itemId: before.id };
  // Nothing of it can come into stock while this is looked at.
  await lockItem(tx, item);
  const isThis = (l: ItemKey) => l.kind === item.kind && l.itemId === item.itemId;

  const [lot] = await tx
    .select({ id: stockLots.id })
    .from(stockLots)
    .where(and(eq(stockLots.kind, "product"), eq(stockLots.itemId, before.id), eq(stockLots.open, true)))
    .limit(1);
  const inBom = (await tx.select().from(boms)).some((b) => b.productId === before.id || b.lines.some(isThis));
  const planned = (await tx.select().from(productionRuns).where(eq(productionRuns.status, "planned"))).some((r) => r.productId === before.id || r.inputs.some(isThis));
  const buying = (
    await tx
      .select({ lines: purchases.lines })
      .from(purchases)
      .where(inArray(purchases.status, ["draft", "ordered", "part_received"]))
  ).some((p) => p.lines.some(isThis));

  const holding = [lot ? "stock entered" : "", inBom ? "a BOM" : "", planned ? "a planned batch" : "", buying ? "an open purchase" : ""].filter(Boolean);
  if (!holding.length) return;
  const measure = was === "count" ? "pieces" : "weight";
  throw conflict(`${before.name} is counted by ${measure} and has ${holding.join(", ")}, so it cannot be changed to be sold by ${was === "count" ? "weight" : "the piece"}. Clear those first, or add it as a new item.`);
}

// Fields the forms do not send (a box's photo and standard contents) keep their stored values.
export async function saveProduct(input: Omit<Product, "id">, by: By, id?: string): Promise<Product> {
  return save("sweet", async (tx) => {
    const [before] = id ? await tx.select().from(products).where(eq(products.id, id)).for("update") : [];
    if (id && !before) throw notFound("That sweet");
    if (before) await checkMeasure(tx, before, input);
    const values = { ...input, code: storedCode(input.code) };
    await assertCodeFree(tx, values.code, id);
    const [after] = id ? await tx.update(products).set(values).where(eq(products.id, id)).returning() : await tx.insert(products).values(values).returning();
    await recordProduct(tx, by, before ?? null, after!);
    return toProduct(after!);
  });
}

export async function saveBoxType(input: Omit<BoxType, "id">, by: By, id?: string): Promise<BoxType> {
  return save("box type", async (tx) => {
    const [before] = id ? await tx.select().from(boxTypes).where(eq(boxTypes.id, id)).for("update") : [];
    if (id && !before) throw notFound("That box type");
    const [after] = id ? await tx.update(boxTypes).set(input).where(eq(boxTypes.id, id)).returning() : await tx.insert(boxTypes).values(input).returning();
    await recordBoxType(tx, by, before ?? null, after!);
    return toBox(after!);
  });
}
