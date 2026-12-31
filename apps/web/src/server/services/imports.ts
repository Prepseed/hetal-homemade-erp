/**
 * Bringing lists in from Excel. A sheet is first only planned: every row is said to be added, updated, already there
 * or rejected, and why. Confirming plans it again inside one transaction, refuses if the answer is no longer the one
 * that was shown, and writes all of it or none. Importing the same file twice writes nothing the second time.
 *
 * A cell left empty never clears anything: what is saved stays.
 */
import { createHash } from "node:crypto";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  GST_STATES,
  MATERIAL_KINDS,
  MATERIAL_KIND_LABELS,
  UNIT_KINDS,
  UNIT_KIND_LABELS,
  amountFor,
  codeSchema,
  customerCreateSchema,
  customerSchema,
  formatMoney,
  formatQty,
  fromBase,
  materialSchema,
  productSchema,
  stockUnit,
  toBase,
  todayIso,
  type ExportFile,
  type ImportAction,
  type ImportKind,
  type ImportRequest,
  type ImportResult,
  type ImportRow,
  type MaterialKind,
  type StockItem,
  type StockKind,
  type UnitKind,
} from "@hetal/core";
import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { db, type Executor, type Tx } from "../db/client";
import { customers, materials, products, stockLots, suppliers } from "../db/schema";
import { conflict } from "../http/errors";
import { changed } from "../realtime";
import { audit, auditMany, diff, type AuditInput, type By } from "./audit";
import { productHistory } from "./catalogue";
import { CUSTOMER_FIELDS, customerDetails, customerValues } from "./customers";
import { IMPORT_COLUMNS, UNIT_WORDS, dateIn, mobileIn, numberIn, readSheet, templateFile, type Prefill, type SheetRow } from "./importSheet";
import { materialChanges } from "./materials";
import { keyOf, stockItems } from "./stock";
import { stockChanged } from "./stockAlerts";
import { addOpening, itemOf, writeStockLevels } from "./stockBook";
import { isUniqueViolation } from "./util";

interface Plan {
  rows: ImportRow[];
  blank: number;
  apply(tx: Tx, by: By): Promise<void>;
  /** Tells the screens what moved, once it is saved. */
  announce(): void;
}

const CHUNK = 200;
const chunks = <T>(list: T[]): T[][] => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** A saved name keeps its own capitals and spacing: a list typed in capitals must not rename everything. */
const keepName = (typed: string, saved: string | undefined) => (saved !== undefined && nameKey(typed) === nameKey(saved) ? saved : typed);

function groupBy<T>(list: readonly T[], keyFor: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const group = groups.get(keyFor(item));
    if (group) group.push(item);
    else groups.set(keyFor(item), [item]);
  }
  return groups;
}

/** One row's answer. */
function answers() {
  const rows: ImportRow[] = [];
  const say = (row: number, action: ImportAction, name: string, detail: string) => void rows.push({ row, action, name, detail });
  return { rows, say };
}

/** Remembers which row claimed something first, so a second row saying the same thing is turned away. */
function claims() {
  const taken = new Map<string, number>();
  return {
    firstRow: (keys: (string | false | undefined)[]) => keys.map((key) => (key ? taken.get(key) : undefined)).find((row) => row !== undefined),
    take: (row: number, keys: (string | false | undefined)[]) => keys.forEach((key) => key && taken.set(key, row)),
  };
}

/** The validator's own words, under the heading the person sees in the sheet. */
function problem(kind: ImportKind, error: z.ZodError, keys: Record<string, string> = {}): string {
  const issue = error.issues[0]!;
  const key = String(issue.path[0] ?? "");
  const column = IMPORT_COLUMNS[kind].find((c) => c.key === (keys[key] ?? key));
  return column ? `${column.header}: ${issue.message}` : issue.message;
}

const changeText = (changes: { field: string; from: string; to: string }[]) => changes.map((c) => `${c.field}: ${c.from || "empty"} → ${c.to || "empty"}`).join("; ");

/** Only what was typed: an empty cell says nothing. */
const filled = <T extends Record<string, unknown>>(values: T) => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== "")) as Partial<T>;

/** The one line in the audit trail that says how much an import wrote. */
async function summary(tx: Tx, by: By, module: AuditInput["module"], what: string, added: number, updated: number): Promise<void> {
  if (!added && !updated) return;
  const changes = [
    ...(added ? [{ field: `${what} added`, from: "", to: String(added) }] : []),
    ...(updated ? [{ field: `${what} updated`, from: "", to: String(updated) }] : []),
  ];
  await audit(tx, by, { module, label: "Excel import", action: "Imported", changes });
}

/* ---------------------------------------------------------------- customers */

async function planCustomers(executor: Executor, sheet: SheetRow[]): Promise<Plan> {
  type Data = z.output<typeof customerCreateSchema>;
  const saved = await executor.select().from(customers);
  const byPhone = new Map(saved.map((r) => [r.phone, r]));
  const { rows, say } = answers();
  const seen = claims();
  const adds: Data[] = [];
  const updates: { id: string; data: Data; entry: AuditInput }[] = [];

  for (const { row, cells } of sheet) {
    const name = cells.name!;
    const fail = (why: string) => say(row, "reject", name || cells.mobile!, why);

    const phone = mobileIn(cells.mobile!);
    if (!phone) {
      fail("Mobile: enter a 10-digit mobile number");
      continue;
    }
    const earlier = seen.firstRow([phone]);
    if (earlier) {
      fail(`Same mobile number as row ${earlier}`);
      continue;
    }
    seen.take(row, [phone]);

    const kind = cells.kind!.toLowerCase();
    if (kind && kind !== "person" && kind !== "business") {
      fail("Customer type: Person or Business");
      continue;
    }
    const typed = cells.state!.toLowerCase();
    const stateCode = typed ? Object.entries(GST_STATES).find(([code, state]) => code === typed.padStart(2, "0") || state.toLowerCase() === typed)?.[0] : "";
    if (stateCode === undefined) {
      fail("State: not a state name or GST code");
      continue;
    }
    const altPhone = cells.altPhone ? mobileIn(cells.altPhone) : "";
    if (altPhone === null) {
      fail("Second mobile: enter a 10-digit mobile number");
      continue;
    }
    const birthday = cells.birthday ? dateIn(cells.birthday) : "";
    const anniversary = cells.anniversary ? dateIn(cells.anniversary) : "";
    if (birthday === null || anniversary === null) {
      fail(`${birthday === null ? "Birthday" : "Anniversary"}: a date such as 31/03/1990`);
      continue;
    }

    const current = byPhone.get(phone);
    const base = current
      ? customerDetails(current)
      : { name: "", address: "", notes: "", email: "", altPhone: "", birthday: "", anniversary: "", gstin: "", kind: cells.companyName ? "business" : "person", companyName: "", stateCode: "" };
    const input = {
      ...base,
      ...filled({ name: keepName(name, current?.name), address: cells.address, notes: cells.notes, email: cells.email, altPhone, birthday, anniversary, gstin: cells.gstin!.toUpperCase(), kind, companyName: cells.companyName, stateCode }),
      phone,
    };
    const parsed = (current ? customerSchema : customerCreateSchema).safeParse(input);
    if (!parsed.success) {
      fail(problem("customers", parsed.error, { phone: "mobile", stateCode: "state" }));
      continue;
    }
    const data = { ...parsed.data, phone } as Data;

    if (!current) {
      adds.push(data);
      say(row, "add", data.name, [phone, data.companyName].filter(Boolean).join(" · "));
      continue;
    }
    const changes = diff(customerDetails(current), customerDetails({ ...current, ...customerValues(data), phone }), CUSTOMER_FIELDS);
    if (!changes.length) {
      say(row, "same", current.name, "Already saved like this");
      continue;
    }
    updates.push({ id: current.id, data, entry: { module: "customer", recordId: current.id, label: data.name, action: "Details changed", changes } });
    say(row, "update", current.name, changeText(changes));
  }

  return {
    rows,
    blank: 0,
    announce: () => {},
    apply: async (tx, by) => {
      const history: AuditInput[] = [];
      for (const chunk of chunks(adds)) {
        const added = await tx
          .insert(customers)
          .values(chunk.map((data) => ({ ...customerValues(data), phone: data.phone, phoneLast4: data.phone.slice(-4) })))
          .returning();
        for (const r of added) {
          const created = { ...customerDetails(r), kind: r.kind === "business" ? r.kind : undefined };
          history.push({ module: "customer", recordId: r.id, label: r.name, action: "Created", changes: diff(null, created, CUSTOMER_FIELDS) });
        }
      }
      for (const { id, data, entry } of updates) {
        await tx
          .update(customers)
          .set({ ...customerValues(data), phone: data.phone, phoneLast4: data.phone.slice(-4) })
          .where(eq(customers.id, id));
        history.push(entry);
      }
      await auditMany(tx, by, history);
      await summary(tx, by, "customer", "Customers", adds.length, updates.length);
    },
  };
}

/* ---------------------------------------------------------------- items we sell */

const PRICES = ["price250Paise", "price300Paise", "price500Paise", "price1000Paise", "priceEachPaise"] as const;

/** A new item with nothing but what the sheet says. */
const BLANK_ITEM = {
  code: "",
  price250Paise: null,
  price300Paise: null,
  price500Paise: null,
  price1000Paise: null,
  priceEachPaise: null,
  unitLabel: "",
  piecesPer250g: null,
  description: "",
  tags: [],
  imageUrl: "",
  priceNote: "",
  shelfLifeMinDays: null,
  shelfLifeMaxDays: null,
  ingredients: "",
  chocolateContent: "",
  isActive: true,
};

async function planItems(executor: Executor, sheet: SheetRow[]): Promise<Plan> {
  type Data = z.output<typeof productSchema>;
  const sweets = await executor.select().from(products);
  const others = await executor.select({ name: materials.name, code: materials.code }).from(materials);
  const byCode = new Map(sweets.flatMap((p) => (p.code ? [[p.code, p] as const] : [])));
  const byName = new Map(sweets.map((p) => [nameKey(p.name), p]));
  const materialCodes = new Map(others.flatMap((m) => (m.code ? [[m.code, m.name] as const] : [])));
  const { rows, say } = answers();
  const seen = claims();
  const adds: Data[] = [];
  const updates: { id: string; data: Partial<Data>; entry: AuditInput }[] = [];

  for (const { row, cells } of sheet) {
    const name = cells.name!.replace(/\s+/g, " ");
    const fail = (why: string) => say(row, "reject", name || cells.code!, why);

    const code = codeSchema.safeParse(cells.code);
    if (!code.success) {
      fail(problem("items", code.error));
      continue;
    }
    const current = (code.data ? byCode.get(code.data) : undefined) ?? (name ? byName.get(nameKey(name)) : undefined);
    const namesake = name ? byName.get(nameKey(name)) : undefined;
    if (materialCodes.has(code.data)) {
      fail(`Code: ${code.data} is already used by the material ${materialCodes.get(code.data)}`);
      continue;
    }
    if (current && namesake && namesake.id !== current.id) {
      fail(`Another item is already called ${namesake.name}`);
      continue;
    }
    if (!current && !name) {
      fail("Name: type the item's name");
      continue;
    }
    const keys = [current && `id:${current.id}`, `name:${nameKey(name || current!.name)}`, code.data && `code:${code.data}`];
    const earlier = seen.firstRow(keys);
    if (earlier) {
      fail(`Same item, name or code as row ${earlier}`);
      continue;
    }
    seen.take(row, keys);

    let wrong = "";
    const typed: Record<string, unknown> = {};
    if (cells.category) {
      const word = cells.category.toLowerCase();
      const category = CATEGORIES.find((c) => c === word || CATEGORY_LABELS[c].toLowerCase() === word);
      if (category) typed.category = category;
      else wrong = `Category: "${cells.category}" is not one of the list`;
    }
    for (const key of PRICES) {
      if (!cells[key]) continue;
      const rupees = numberIn(cells[key]!);
      if (rupees === null) wrong ||= `${IMPORT_COLUMNS.items.find((c) => c.key === key)!.header}: type a number of rupees`;
      else typed[key] = Math.round(rupees * 100);
    }
    if (cells.gstRate) {
      const rate = numberIn(cells.gstRate.replace("%", ""));
      if (rate === null) wrong ||= "GST %: type a number";
      else typed.gstRate = rate;
    }
    if (cells.isActive) {
      const word = cells.isActive.toLowerCase();
      if (word === "yes" || word === "no") typed.isActive = word === "yes";
      else wrong ||= "On sale: yes or no";
    }
    if (wrong) {
      fail(wrong);
      continue;
    }
    Object.assign(typed, filled({ name: keepName(name, current?.name), code: code.data, unitLabel: cells.unitLabel, hsn: cells.hsn }));

    if (!current) {
      if (!typed.category) {
        fail("Category: choose one from the list");
        continue;
      }
      const parsed = productSchema.safeParse({ ...BLANK_ITEM, ...typed });
      if (!parsed.success) {
        fail(problem("items", parsed.error));
        continue;
      }
      adds.push(parsed.data);
      const prices = PRICES.flatMap((key) => (parsed.data[key] === null ? [] : [`${IMPORT_COLUMNS.items.find((c) => c.key === key)!.header.replace("Price ", "")} ${formatMoney(parsed.data[key]!)}`]));
      say(row, "add", parsed.data.name, [parsed.data.code, CATEGORY_LABELS[parsed.data.category], ...(prices.length ? prices : ["no price yet"])].filter(Boolean).join(" · "));
      continue;
    }

    // Only the typed cells are checked and written, so an item's other details are never disturbed.
    const parsed = productSchema.partial().safeParse(typed);
    if (!parsed.success) {
      fail(problem("items", parsed.error));
      continue;
    }
    const after = { ...current, ...(parsed.data as Partial<typeof current>) };
    if (stockUnit(after) !== stockUnit(current)) {
      fail("Changing between selling by weight and by the piece is done on the item itself, in the catalogue");
      continue;
    }
    const entry = productHistory(current, after);
    if (!entry) {
      say(row, "same", current.name, "Already saved like this");
      continue;
    }
    updates.push({ id: current.id, data: parsed.data, entry });
    say(row, "update", current.name, changeText(entry.changes ?? []));
  }

  return {
    rows,
    blank: 0,
    announce: () => {
      changed("catalogue");
      stockChanged();
    },
    apply: async (tx, by) => {
      const history: AuditInput[] = [];
      for (const chunk of chunks(adds)) {
        const added = await tx
          .insert(products)
          .values(chunk.map((data) => ({ ...data, code: data.code || null })))
          .returning();
        for (const r of added) history.push(productHistory(null, r)!);
      }
      for (const { id, data, entry } of updates) {
        await tx.update(products).set(data).where(eq(products.id, id));
        history.push(entry);
      }
      await auditMany(tx, by, history);
      await summary(tx, by, "product", "Items", adds.length, updates.length);
    },
  };
}

/* ---------------------------------------------------------------- materials */

const UNIT_NAMES: Record<string, UnitKind> = { kg: "weight", kilogram: "weight", kgs: "weight", litre: "volume", liter: "volume", ltr: "volume", l: "volume", piece: "count", pieces: "count", pc: "count", pcs: "count", nos: "count" };
const unitOf = (text: string): UnitKind | undefined => UNIT_NAMES[text.toLowerCase()] ?? UNIT_KINDS.find((u) => u === text.toLowerCase() || UNIT_KIND_LABELS[u].toLowerCase() === text.toLowerCase());
const unitWord = (unit: UnitKind) => UNIT_WORDS[unit === "weight" ? 0 : unit === "volume" ? 1 : 2];
/** "a number of …". */
const unitWords = (unit: UnitKind) => (unit === "weight" ? "kg" : `${unitWord(unit)}s`);

/** A quantity typed in kg, litres or pieces, in grams, millilitres or pieces. */
function quantityIn(text: string, unit: UnitKind): number | null {
  const value = numberIn(text);
  if (value === null || (unit === "count" && !Number.isInteger(value))) return null;
  const base = toBase(value, unit);
  return base <= 100_000_000 ? base : null;
}

async function planMaterials(executor: Executor, sheet: SheetRow[]): Promise<Plan> {
  type Data = z.output<typeof materialSchema>;
  const saved = await executor.select().from(materials);
  const sweets = await executor.select({ name: products.name, code: products.code }).from(products);
  const sellers = await executor.select({ id: suppliers.id, name: suppliers.name }).from(suppliers);
  const byCode = new Map(saved.flatMap((m) => (m.code ? [[m.code, m] as const] : [])));
  const byName = new Map(saved.map((m) => [nameKey(m.name), m]));
  const itemCodes = new Map(sweets.flatMap((p) => (p.code ? [[p.code, p.name] as const] : [])));
  const supplierNames = new Map(sellers.map((s) => [s.id, s.name]));
  const supplierIds = new Map(sellers.map((s) => [nameKey(s.name), s.id]));
  const supplierOf = (id: string | null) => supplierNames.get(id ?? "") ?? "";
  const { rows, say } = answers();
  const seen = claims();
  const adds: Data[] = [];
  const updates: { id: string; data: Partial<Data>; entry: AuditInput }[] = [];

  for (const { row, cells } of sheet) {
    const name = cells.name!.replace(/\s+/g, " ");
    const fail = (why: string) => say(row, "reject", name || cells.code!, why);

    const code = codeSchema.safeParse(cells.code);
    if (!code.success) {
      fail(problem("materials", code.error));
      continue;
    }
    const current = (code.data ? byCode.get(code.data) : undefined) ?? (name ? byName.get(nameKey(name)) : undefined);
    const namesake = name ? byName.get(nameKey(name)) : undefined;
    if (itemCodes.has(code.data)) {
      fail(`Code: ${code.data} is already used by the item ${itemCodes.get(code.data)}`);
      continue;
    }
    if (current && namesake && namesake.id !== current.id) {
      fail(`Another material is already called ${namesake.name}`);
      continue;
    }
    if (!current && !name) {
      fail("Name: type the material's name");
      continue;
    }
    const keys = [current && `id:${current.id}`, `name:${nameKey(name || current!.name)}`, code.data && `code:${code.data}`];
    const earlier = seen.firstRow(keys);
    if (earlier) {
      fail(`Same material, name or code as row ${earlier}`);
      continue;
    }
    seen.take(row, keys);

    let kind: MaterialKind | undefined;
    if (cells.kind) {
      const word = cells.kind.toLowerCase();
      kind = MATERIAL_KINDS.find((k) => k === word || MATERIAL_KIND_LABELS[k].toLowerCase() === word);
      if (!kind) {
        fail(`Kind: "${cells.kind}" is not one of the list`);
        continue;
      }
    }
    const typedUnit = cells.unit ? unitOf(cells.unit) : undefined;
    if (cells.unit && !typedUnit) {
      fail("Measured in: kg, litre or piece");
      continue;
    }
    if (current && typedUnit && typedUnit !== current.unit) {
      fail(`Measured in: it is saved in ${unitWords(current.unit)}, and an import does not change that`);
      continue;
    }
    const unit = current?.unit ?? typedUnit;
    if (!unit || (!current && !kind)) {
      fail(!unit ? "Measured in: kg, litre or piece" : "Kind: choose one from the list");
      continue;
    }

    let wrong = "";
    const typed: Record<string, unknown> = {};
    for (const [key, header] of [["minQty", "Low-stock level"], ["reorderQty", "Usual buying quantity"]] as const) {
      if (!cells[key]) continue;
      const qty = quantityIn(cells[key]!, unit);
      if (qty === null) wrong ||= `${header}: a number of ${unitWords(unit)}${unit === "count" ? ", with no fraction" : ""}`;
      else typed[key] = qty;
    }
    if (cells.gstRate) {
      const rate = numberIn(cells.gstRate.replace("%", ""));
      if (rate === null) wrong ||= "GST %: type a number";
      else typed.gstRate = rate;
    }
    if (cells.supplier) {
      const id = supplierIds.get(nameKey(cells.supplier));
      if (id) typed.supplierId = id;
      else wrong ||= `Usual supplier: no supplier called "${cells.supplier}". Add them under Purchases first`;
    }
    if (wrong) {
      fail(wrong);
      continue;
    }
    Object.assign(typed, filled({ name: keepName(name, current?.name), code: code.data, kind, hsn: cells.hsn, notes: cells.notes }));

    if (!current) {
      const parsed = materialSchema.safeParse({ kind, unit, code: "", minQty: null, reorderQty: null, supplierId: null, hsn: "", gstRate: 0, notes: "", isActive: true, ...typed });
      if (!parsed.success) {
        fail(problem("materials", parsed.error, { supplierId: "supplier" }));
        continue;
      }
      adds.push(parsed.data);
      const level = parsed.data.minQty === null ? "" : `warn below ${formatQty(parsed.data.minQty, unit)}`;
      say(row, "add", parsed.data.name, [parsed.data.code, MATERIAL_KIND_LABELS[parsed.data.kind], `in ${unitWords(unit)}`, level].filter(Boolean).join(" · "));
      continue;
    }

    const parsed = materialSchema.partial().safeParse(typed);
    if (!parsed.success) {
      fail(problem("materials", parsed.error, { supplierId: "supplier" }));
      continue;
    }
    const after = { ...current, ...(parsed.data as Partial<typeof current>) };
    const changes = materialChanges(current, supplierOf(current.supplierId), after, supplierOf(after.supplierId));
    if (!changes.length) {
      say(row, "same", current.name, "Already saved like this");
      continue;
    }
    updates.push({ id: current.id, data: parsed.data, entry: { module: "material", recordId: current.id, label: after.name, action: "Details changed", changes } });
    say(row, "update", current.name, changeText(changes));
  }

  return {
    rows,
    blank: 0,
    announce: stockChanged,
    apply: async (tx, by) => {
      const history: AuditInput[] = [];
      for (const chunk of chunks(adds)) {
        const added = await tx
          .insert(materials)
          .values(chunk.map(({ opening: _opening, ...data }) => ({ ...data, code: data.code || null })))
          .returning();
        for (const r of added) history.push({ module: "material", recordId: r.id, label: r.name, action: "Created", changes: materialChanges(null, "", r, supplierOf(r.supplierId)) });
      }
      for (const { id, data, entry } of updates) {
        const { opening: _opening, ...values } = data;
        await tx.update(materials).set(values).where(eq(materials.id, id));
        history.push(entry);
      }
      await auditMany(tx, by, history);
      await summary(tx, by, "material", "Materials", adds.length, updates.length);
    },
  };
}

/* ---------------------------------------------------------------- finding an item for the two stock sheets */

const TYPE_NAMES: Record<string, StockKind> = { material: "material", "item we sell": "product", item: "product", finished: "product", "finished item": "product", product: "product" };

function finder(items: StockItem[]) {
  const byCode = new Map(items.flatMap((i) => (i.code ? [[i.code, i] as const] : [])));
  const byName = groupBy(items, (i) => nameKey(i.name));
  return (cells: SheetRow["cells"]): { item: StockItem } | { why: string } => {
    const code = cells.code!.toUpperCase();
    if (code) {
      const item = byCode.get(code);
      if (!item) return { why: `Nothing has the code ${code}` };
      if (cells.name && nameKey(cells.name) !== nameKey(item.name)) return { why: `The code ${code} belongs to ${item.name}` };
      return { item };
    }
    if (!cells.name) return { why: "Type the code or the name" };
    const type = TYPE_NAMES[cells.type!.toLowerCase()];
    if (cells.type && !type) return { why: 'Type: "Material" or "Item we sell"' };
    const found = (byName.get(nameKey(cells.name)) ?? []).filter((i) => !type || i.kind === type);
    if (!found.length) return { why: `Nothing called "${cells.name}" is saved. Add it first` };
    if (found.length > 1) return { why: "A material and an item share this name: fill in Type" };
    return { item: found[0]! };
  };
}

const perUnit = (unit: UnitKind) => (unit === "weight" ? "kg" : unit === "volume" ? "litre" : "piece");

/** Opening batches already entered, by item. */
async function openingLots(executor: Executor) {
  const lots = await executor
    .select({ kind: stockLots.kind, itemId: stockLots.itemId, qtyIn: stockLots.qtyIn, costPaise: stockLots.costPaise, expiresOn: stockLots.expiresOn })
    .from(stockLots)
    .where(eq(stockLots.source, "opening"));
  return groupBy(
    lots.filter((l) => l.qtyIn > 0),
    keyOf,
  );
}

/* ---------------------------------------------------------------- opening stock */

async function planOpening(executor: Executor, sheet: SheetRow[]): Promise<Plan> {
  const find = finder(await stockItems(executor));
  const entered = await openingLots(executor);
  const { rows, say } = answers();
  const seen = claims();
  const adds: { kind: StockKind; itemId: string; qty: number; ratePaise: number; receivedOn: string; expiresOn: string }[] = [];
  let blank = 0;

  for (const { row, cells } of sheet) {
    // The list comes filled in with every item: a row with no figures is one not counted.
    if (!cells.qty && !cells.rate) {
      blank++;
      continue;
    }
    const fail = (why: string) => say(row, "reject", cells.name || cells.code!, why);
    const found = find(cells);
    if ("why" in found) {
      fail(found.why);
      continue;
    }
    const { item } = found;
    const qty = cells.qty ? quantityIn(cells.qty, item.unit) : null;
    if (!qty) {
      fail(`Quantity: a number of ${unitWords(item.unit)}${item.unit === "count" ? ", with no fraction" : ""}`);
      continue;
    }
    const rupees = cells.rate ? numberIn(cells.rate) : null;
    if (rupees === null || rupees > 1_000_000) {
      fail(`Rate: what one ${perUnit(item.unit)} cost, in rupees, or 0`);
      continue;
    }
    const ratePaise = Math.round(rupees * 100);
    const receivedOn = cells.receivedOn ? dateIn(cells.receivedOn) : "";
    const expiresOn = cells.expiresOn ? dateIn(cells.expiresOn) : "";
    if (receivedOn === null || (receivedOn && receivedOn > todayIso())) {
      fail("Came in on: a date such as 31/03/2026, not in the future");
      continue;
    }
    if (expiresOn === null) {
      fail("Expires on: a date such as 31/03/2026");
      continue;
    }
    const batch = `${keyOf(item)}|${qty}|${ratePaise}|${receivedOn}|${expiresOn}`;
    const earlier = seen.firstRow([batch]);
    if (earlier) {
      fail(`Same quantity, rate and dates as row ${earlier}`);
      continue;
    }
    seen.take(row, [batch]);

    const what = `${formatQty(qty, item.unit)} at ${formatMoney(ratePaise)} a ${perUnit(item.unit)}`;
    const before = entered.get(keyOf(item));
    if (before) {
      const same = before.some((l) => l.qtyIn === qty && l.costPaise === amountFor(qty, ratePaise, item.unit) && (l.expiresOn ?? "") === expiresOn);
      if (same) say(row, "same", item.name, `${what} is already entered`);
      else fail("Opening stock is already entered for this. Correct the figure with a stock count");
      continue;
    }
    adds.push({ kind: item.kind, itemId: item.itemId, qty, ratePaise, receivedOn, expiresOn });
    say(row, "add", item.name, [what, receivedOn && `came in ${receivedOn.split("-").reverse().join("/")}`, expiresOn && `expires ${expiresOn.split("-").reverse().join("/")}`].filter(Boolean).join(" · "));
  }

  return {
    rows,
    blank,
    announce: stockChanged,
    apply: async (tx, by) => {
      // Always in the same order, so two people saving at once cannot wait on each other.
      for (const { kind, itemId, ...entry } of [...adds].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))) {
        const item = { kind, itemId };
        await addOpening(tx, item, await itemOf(tx, item), entry, by);
      }
      await summary(tx, by, "stock", "Opening batches", adds.length, 0);
    },
  };
}

/* ---------------------------------------------------------------- low-stock levels */

async function planLevels(executor: Executor, sheet: SheetRow[]): Promise<Plan> {
  const find = finder(await stockItems(executor));
  const { rows, say } = answers();
  const seen = claims();
  const updates: { kind: StockKind; itemId: string; minQty: number | null }[] = [];
  let blank = 0;
  let sweets = false;

  for (const { row, cells } of sheet) {
    if (!cells.minQty) {
      blank++;
      continue;
    }
    const fail = (why: string) => say(row, "reject", cells.name || cells.code!, why);
    const found = find(cells);
    if ("why" in found) {
      fail(found.why);
      continue;
    }
    const { item } = found;
    const none = /^(none|-)$/i.test(cells.minQty);
    const minQty = none ? null : quantityIn(cells.minQty, item.unit);
    if (!none && minQty === null) {
      fail(`New low-stock level: a number of ${unitWords(item.unit)}${item.unit === "count" ? ", with no fraction" : ""}, or "none"`);
      continue;
    }
    const earlier = seen.firstRow([keyOf(item)]);
    if (earlier) {
      fail(`Same item as row ${earlier}`);
      continue;
    }
    seen.take(row, [keyOf(item)]);

    const show = (qty: number | null) => (qty === null ? "no warning" : formatQty(qty, item.unit));
    if ((item.minQty ?? null) === minQty) {
      say(row, "same", item.name, `Already ${show(minQty)}`);
      continue;
    }
    updates.push({ kind: item.kind, itemId: item.itemId, minQty });
    sweets ||= item.kind === "product";
    say(row, "update", item.name, `Warn below: ${show(item.minQty ?? null)} → ${show(minQty)}`);
  }

  return {
    rows,
    blank,
    announce: () => {
      stockChanged();
      if (sweets) changed("catalogue");
    },
    apply: async (tx, by) => {
      const { count } = await writeStockLevels(tx, updates, by);
      await summary(tx, by, "stock", "Low-stock levels", 0, count);
    },
  };
}

/* ---------------------------------------------------------------- the template and the two steps */

const PLANNERS: Record<ImportKind, (executor: Executor, sheet: SheetRow[]) => Promise<Plan>> = {
  customers: planCustomers,
  items: planItems,
  materials: planMaterials,
  opening: planOpening,
  levels: planLevels,
};

/** The stock sheets come filled in with what is saved, so only the figures have to be typed. */
async function prefill(kind: ImportKind): Promise<Prefill[]> {
  if (kind !== "opening" && kind !== "levels") return [];
  const items = await stockItems(db());
  const entered = kind === "opening" ? await openingLots(db()) : new Map<string, unknown>();
  return items
    .filter((i) => i.isActive && !entered.has(keyOf(i)))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
    .map((i) => ({
      code: i.code,
      name: i.name,
      type: i.kind === "material" ? "Material" : "Item we sell",
      unit: unitWord(i.unit),
      current: i.minQty === null ? "" : String(fromBase(i.minQty, i.unit)),
    }));
}

export async function importTemplate(kind: ImportKind): Promise<ExportFile> {
  return templateFile(kind, await prefill(kind));
}

const digestOf = (kind: ImportKind, plan: Plan) => createHash("sha256").update(JSON.stringify([kind, plan.blank, plan.rows])).digest("hex");

function result(kind: ImportKind, plan: Plan, done: boolean): ImportResult {
  const counts: Record<ImportAction, number> = { add: 0, update: 0, same: 0, reject: 0 };
  for (const row of plan.rows) counts[row.action]++;
  return { kind, rows: plan.rows, counts, blank: plan.blank, digest: digestOf(kind, plan), done };
}

export async function runImport(kind: ImportKind, { file, confirm }: ImportRequest, by: By): Promise<ImportResult> {
  const sheet = await readSheet(kind, file);
  if (!confirm) return result(kind, await PLANNERS[kind](db(), sheet), false);

  try {
    const plan = await db().transaction(async (tx) => {
      // One import at a time, so the second of two sees what the first one wrote.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('excel-import'))`);
      const now = await PLANNERS[kind](tx, sheet);
      if (digestOf(kind, now) !== confirm) throw conflict("Something changed since this was checked. Look at the new preview and import again.");
      await now.apply(tx, by);
      return now;
    });
    plan.announce();
    return result(kind, plan, true);
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("A name, code or mobile number in the file was saved by someone else meanwhile. Check the file again.");
    throw err;
  }
}
