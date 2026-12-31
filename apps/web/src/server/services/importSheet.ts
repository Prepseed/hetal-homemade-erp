/**
 * The Excel side of importing: the columns of each template, the template itself, and reading a filled one back.
 * Cells are read as text whatever Excel made of them; what they mean is checked in services/imports.
 */
import { CATEGORIES, CATEGORY_LABELS, GST_STATES, IMPORT_KIND_LABELS, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, MATERIAL_KINDS, MATERIAL_KIND_LABELS, todayIso, type ExportFile, type ImportKind } from "@hetal/core";
import ExcelJS from "exceljs";
import { invalid } from "../http/errors";
import { isRealDate } from "./util";

export interface ImportColumn {
  key: string;
  /** Without the "*" that marks a needed one. */
  header: string;
  required?: boolean;
  width: number;
  help: string;
  /** Offered as a drop-down in the sheet. */
  list?: readonly string[];
  /** Kept as typed: Excel would drop a leading zero. */
  text?: boolean;
}

export const UNIT_WORDS = ["kg", "litre", "piece"] as const;
export const ITEM_TYPES = ["Material", "Item we sell"] as const;
const YES_NO = ["yes", "no"] as const;

const money = "Rupees, such as 420 or 420.50.";
const date = "A date, such as 31/03/2026.";
const keep = "Left empty for one already saved, it stays as it is.";

const CODE: ImportColumn = { key: "code", header: "Code", width: 12, text: true, help: "Short code: letters, numbers, dot, slash or -. Up to 16 characters. No two items or materials may share one." };

/** How an existing item is named in the opening stock and low-stock sheets. */
const WHICH: ImportColumn[] = [
  { ...CODE, help: "Its code, if it has one. Code or name is needed." },
  { key: "name", header: "Name", width: 34, help: "Its name, exactly as saved." },
  { key: "type", header: "Type", width: 14, list: ITEM_TYPES, help: "Only needed when a material and an item share a name." },
  { key: "unit", header: "Measured in", width: 13, help: "For your information: quantities are in this unit. Not read." },
];

export const IMPORT_COLUMNS: Record<ImportKind, ImportColumn[]> = {
  customers: [
    { key: "name", header: "Name", required: true, width: 28, help: "The person. For a business, who to ask for." },
    { key: "mobile", header: "Mobile", required: true, width: 15, text: true, help: "10 digits. It is how a customer is recognised: one record for each number." },
    { key: "kind", header: "Customer type", width: 14, list: ["Person", "Business"], help: "Person when left empty, unless a company is given." },
    { key: "companyName", header: "Company", width: 28, help: "Needed for a business." },
    { key: "gstin", header: "GSTIN", width: 18, text: true, help: "15 characters, for a business that has one." },
    { key: "state", header: "State", width: 16, help: "State name or GST state code. Empty: the shop's own state." },
    { key: "address", header: "Address", width: 42, help: "Up to 500 characters." },
    { key: "email", header: "E-mail", width: 28, help: "An e-mail address." },
    { key: "altPhone", header: "Second mobile", width: 15, text: true, help: "10 digits." },
    { key: "birthday", header: "Birthday", width: 13, help: date },
    { key: "anniversary", header: "Anniversary", width: 13, help: date },
    { key: "notes", header: "Notes", width: 36, help: "Up to 1000 characters." },
  ],
  items: [
    CODE,
    { key: "name", header: "Name", required: true, width: 34, help: "2 to 80 characters. No two items may share a name." },
    { key: "category", header: "Category", required: true, width: 16, list: CATEGORIES.map((c) => CATEGORY_LABELS[c]), help: `One of the list. ${keep}` },
    { key: "price250Paise", header: "Price 250 g", width: 12, help: money },
    { key: "price300Paise", header: "Price 300 g", width: 12, help: money },
    { key: "price500Paise", header: "Price 500 g", width: 12, help: money },
    { key: "price1000Paise", header: "Price 1 kg", width: 12, help: money },
    { key: "priceEachPaise", header: "Price per piece", width: 15, help: "For what is sold by the piece or bottle. Leave the weight prices empty then." },
    { key: "unitLabel", header: "Sold as", width: 18, help: 'What one piece is, such as "500 ml bottle".' },
    { key: "gstRate", header: "GST %", width: 9, help: "0 to 40. Empty: the shop's usual rate." },
    { key: "hsn", header: "HSN", width: 11, text: true, help: "Empty: the shop's usual code." },
    { key: "isActive", header: "On sale", width: 10, list: YES_NO, help: "yes (usual) or no." },
  ],
  materials: [
    CODE,
    { key: "name", header: "Name", required: true, width: 34, help: "2 to 80 characters. No two materials may share a name." },
    { key: "kind", header: "Kind", required: true, width: 15, list: MATERIAL_KINDS.map((k) => MATERIAL_KIND_LABELS[k]), help: `One of the list. ${keep}` },
    { key: "unit", header: "Measured in", required: true, width: 13, list: UNIT_WORDS, help: "kg, litre or piece. It cannot be changed for one already saved." },
    { key: "minQty", header: "Low-stock level", width: 15, help: "In kg, litres or pieces. A warning shows below it." },
    { key: "reorderQty", header: "Usual buying quantity", width: 20, help: "In kg, litres or pieces." },
    { key: "supplier", header: "Usual supplier", width: 26, help: "The name of a supplier already saved under Purchases." },
    { key: "gstRate", header: "GST %", width: 9, help: "0 to 40." },
    { key: "hsn", header: "HSN", width: 11, text: true, help: "HSN code." },
    { key: "notes", header: "Notes", width: 36, help: "Up to 500 characters." },
  ],
  opening: [
    ...WHICH,
    { key: "qty", header: "Quantity", required: true, width: 12, help: "What is on the shelf, in kg, litres or pieces. Leave a row empty to skip it." },
    { key: "rate", header: "Rate per kg, litre or piece", required: true, width: 26, help: `What one of them cost. ${money} 0 if it is not known.` },
    { key: "receivedOn", header: "Came in on", width: 13, help: `${date} Empty: today. Older batches are used first.` },
    { key: "expiresOn", header: "Expires on", width: 13, help: date },
  ],
  levels: [
    ...WHICH,
    { key: "current", header: "Level now", width: 12, help: "For your information. Not read." },
    { key: "minQty", header: "New low-stock level", required: true, width: 20, help: 'In kg, litres or pieces. Empty: left as it is. "none": no warning.' },
  ],
};

/* ---------------------------------------------------------------- the template */

export type Prefill = Partial<Record<string, string>>;

const EXAMPLE: Record<ImportKind, Prefill> = {
  customers: { name: "EXAMPLE - this row is ignored", mobile: "9800000000", kind: "Business", companyName: "Example Traders", address: "1 Example Road, Ahmedabad" },
  items: { code: "EX1", name: "EXAMPLE - this row is ignored", category: CATEGORY_LABELS.katli, price250Paise: "250", price500Paise: "500", price1000Paise: "980", gstRate: "5" },
  materials: { code: "EX2", name: "EXAMPLE - this row is ignored", kind: MATERIAL_KIND_LABELS.raw, unit: "kg", minQty: "5", reorderQty: "25" },
  opening: { name: "EXAMPLE - this row is ignored", type: "Material", unit: "kg", qty: "12.5", rate: "640", receivedOn: "01/04/2026" },
  levels: { name: "EXAMPLE - this row is ignored", type: "Material", unit: "kg", minQty: "5" },
};

const BRAND = "FFF7941D";
const INK = "FF2E2110";
const title = (column: ImportColumn) => (column.required ? `${column.header} *` : column.header);

/** A workbook to fill in: the rows to type into, and what each column means. */
export async function templateFile(kind: ImportKind, rows: readonly Prefill[]): Promise<ExportFile> {
  const columns = IMPORT_COLUMNS[kind];
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Data", { views: [{ state: "frozen", ySplit: 1 }] });
  columns.forEach((column, i) => {
    const col = sheet.getColumn(i + 1);
    col.width = column.width;
    if (column.text) col.numFmt = "@";
    const cell = sheet.getCell(1, i + 1);
    cell.value = title(column);
    cell.font = { bold: true, color: { argb: INK } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });

  [EXAMPLE[kind], ...rows].forEach((values, r) => {
    columns.forEach((column, i) => {
      const value = values[column.key];
      if (!value) return;
      const cell = sheet.getCell(r + 2, i + 1);
      // Text stays text: a name can never be read as a formula.
      cell.value = value;
      if (r === 0) cell.font = { italic: true, color: { argb: "FF8A8178" } };
    });
  });

  const reach = Math.max(rows.length + 50, 500);
  columns.forEach((column, i) => {
    if (!column.list) return;
    for (let r = 2; r <= reach; r++) sheet.getCell(r, i + 1).dataValidation = { type: "list", allowBlank: true, formulae: [`"${column.list.join(",")}"`] };
  });

  const guide = book.addWorksheet("How to fill");
  guide.columns = [{ width: 28 }, { width: 90 }, { width: 70 }];
  guide.addRow(["Column", "What to type", "Allowed values"]).font = { bold: true };
  for (const column of columns) {
    const allowed = column.list ? column.list.join(", ") : column.key === "state" ? Object.entries(GST_STATES).map(([code, name]) => `${code} ${name}`).join(", ") : "";
    guide.addRow([title(column), column.help, allowed]).alignment = { vertical: "top", wrapText: true };
  }
  guide.addRow([]);
  for (const line of [
    'Fill in the sheet "Data". Do not rename or remove its headings. A heading with * is needed.',
    'The grey example row, and any row whose name starts with "EXAMPLE", is ignored.',
    "Nothing is saved until you have seen what will happen and pressed Import. Importing the same file again adds nothing twice.",
    `At most ${IMPORT_MAX_ROWS[kind].toLocaleString("en-IN")} rows and ${IMPORT_MAX_BYTES / 1024 / 1024} MB.`,
  ])
    guide.addRow([line]);

  const bytes = await book.xlsx.writeBuffer();
  return { fileName: `hetal-import-${IMPORT_KIND_LABELS[kind].toLowerCase().replace(/[^a-z]+/g, "-")}-${todayIso()}.xlsx`, base64: Buffer.from(bytes).toString("base64"), rows: rows.length };
}

/* ---------------------------------------------------------------- reading */

export interface SheetRow {
  /** The row's number as Excel shows it. */
  row: number;
  /** By column key; "" where nothing is typed. */
  cells: Record<string, string>;
}

/** Whatever Excel holds in a cell, as the text a person would read. */
function textOf(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  if (typeof value !== "object") return String(value).trim();
  if ("richText" in value) return value.richText.map((part) => part.text).join("").trim();
  if ("text" in value) return textOf(value.text as ExcelJS.CellValue);
  if ("result" in value) return textOf(value.result as ExcelJS.CellValue);
  return "";
}

const headingKey = (text: string) => text.replace(/\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The filled rows of a template. The file is read from memory and not kept. */
export async function readSheet(kind: ImportKind, base64: string): Promise<SheetRow[]> {
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > IMPORT_MAX_BYTES) throw invalid("The file is larger than 2 MB");
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  } catch {
    throw invalid("That file could not be read as an Excel workbook (.xlsx)");
  }
  const sheet = book.getWorksheet("Data") ?? book.worksheets[0];
  if (!sheet) throw invalid("That workbook has no sheet in it");
  // A sheet with far more rows than allowed is refused before it is walked through.
  const limit = IMPORT_MAX_ROWS[kind];
  if (sheet.actualRowCount > limit + 50) throw invalid(`At most ${limit.toLocaleString("en-IN")} rows can be imported at once. Split the file.`);

  const columns = IMPORT_COLUMNS[kind];
  const at = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, i) => at.set(headingKey(textOf(cell.value)), i));
  const needed = columns.filter((c) => c.required || c.key === "name");
  const missing = needed.filter((c) => !at.has(headingKey(c.header)));
  if (missing.length) throw invalid(`This is not the template for ${IMPORT_KIND_LABELS[kind].toLowerCase()}: the column "${missing[0]!.header}" is missing. Download the template and fill that in.`);

  const rows: SheetRow[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const cells = Object.fromEntries(columns.map((c) => [c.key, at.has(headingKey(c.header)) ? textOf(row.getCell(at.get(headingKey(c.header))!).value) : ""]));
    if (Object.values(cells).every((v) => !v)) return;
    if (/^example\b/i.test(cells.name ?? "")) return;
    rows.push({ row: number, cells });
  });
  if (rows.length > limit) throw invalid(`At most ${limit.toLocaleString("en-IN")} rows can be imported at once. Split the file.`);
  if (!rows.length) throw invalid("There is nothing filled in on the sheet");
  return rows;
}

/* ---------------------------------------------------------------- what a cell means */

/** A number as typed: "1,250", "₹ 420.50". Null when it is not one. */
export function numberIn(text: string): number | null {
  const clean = text.replace(/[₹,\s]|rs\.?/gi, "");
  return /^\d+(\.\d+)?$|^\.\d+$/.test(clean) ? Number(clean) : null;
}

/** "31/03/2026", "31-3-2026" or "2026-03-31", as `2026-03-31`. Null when it is not a real date. */
export function dateIn(text: string): string | null {
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const iso = local ? `${local[3]}-${local[2]!.padStart(2, "0")}-${local[1]!.padStart(2, "0")}` : text;
  return isRealDate(iso) ? iso : null;
}

/** Exactly ten digits, allowing the country code or a leading 0 in front. Null otherwise. */
export function mobileIn(text: string): string | null {
  if (/[^\d\s()+-]/.test(text)) return null;
  let digits = text.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
