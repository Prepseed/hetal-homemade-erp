/** The sheet writing every Excel workbook shares: headings, a brand header row, real money and dates, and print setup. */
import { formatDateTime } from "@hetal/core";
import ExcelJS from "exceljs";
import { invalid } from "../http/errors";

export const MAX_ROWS = 20_000;
const BRAND = "FFF7941D";
const INK = "FF2E2110";
const IST_OFFSET_MS = 5.5 * 3_600_000;

const FORMATS = {
  text: undefined,
  int: "#,##0",
  // Indian grouping (lakh, crore) does not depend on the computer's locale this way.
  money: '[>=10000000]"₹"##\\,##\\,##\\,##0.00;[>=100000]"₹"##\\,##\\,##0.00;"₹"##,##0.00',
  date: "dd-mmm-yyyy",
  datetime: "dd-mmm-yyyy h:mm AM/PM",
  kg: '#,##0.000 "kg"',
  litre: '#,##0.000 "L"',
  change: "+0.0%;-0.0%;0.0%",
  percent: "0.0%",
};
export type Kind = keyof typeof FORMATS;

/* ---------------------------------------------------------------- sheet writing */

export interface Column<R> {
  header: string;
  width: number;
  kind?: Kind | ((row: R) => Kind);
  /** Paise for money, grams for kg, `YYYY-MM-DD` for a date, an instant for a date and time. */
  value: (row: R) => string | number | Date | null;
  /** Added up in the totals rows. */
  sum?: boolean;
}

export interface TableOptions<R> {
  /** `only` adds up just the rows showing that text in that column. */
  totals?: { label: string; only?: { column: string; value: string } }[];
  font?: (row: R) => Partial<ExcelJS.Font> | undefined;
  grid?: boolean;
}

interface Page {
  ws: ExcelJS.Worksheet;
  next: number;
}

interface Table {
  header: number;
  last: number;
  columns: number;
}

function cellValue(kind: Kind, value: string | number | Date | null): ExcelJS.CellValue {
  if (value === null || value === "") return null;
  if (typeof value === "number") return kind === "money" ? value / 100 : kind === "kg" || kind === "litre" ? value / 1000 : value;
  if (kind === "date") return new Date(`${value as string}T00:00:00Z`);
  // Excel has no time zones: store the Indian wall-clock time.
  if (kind === "datetime") return new Date(new Date(value).getTime() + IST_OFFSET_MS);
  // Text stays text. A formula needs a `{ formula }` object, which nothing a person typed can become.
  return value;
}

const thin = { style: "thin" as const, color: { argb: "FFBFB5A8" } };
const BOX = { top: thin, left: thin, bottom: thin, right: thin };

export function startSheet(book: ExcelJS.Workbook, name: string, heading: string[], widths: number[]): Page {
  const ws = book.addWorksheet(name);
  widths.forEach((width, i) => (ws.getColumn(i + 1).width = width));
  const across = widths.reduce((a, b) => a + b, 0);
  heading.forEach((text, i) => {
    const row = ws.getRow(i + 1);
    const size = i === 0 ? 16 : i === 1 ? 12 : 10;
    row.getCell(1).value = text;
    row.getCell(1).font = i < 2 ? { bold: true, size, color: { argb: INK } } : { italic: true, size, color: { argb: "FF6B5F4E" } };
    row.getCell(1).alignment = { vertical: "top", wrapText: true };
    ws.mergeCells(i + 1, 1, i + 1, widths.length);
    // Excel never fits the height of a merged cell to its text, so a long line on a narrow sheet would be cut off.
    row.height = Math.ceil((text.length * size) / 11 / across) * size * 1.4;
  });
  return { ws, next: heading.length + 2 };
}

export function writeTable<R>(page: Page, columns: Column<R>[], rows: readonly R[], options: TableOptions<R> = {}): Table {
  const { ws } = page;
  const header = page.next;
  const kindOf = (column: Column<R>, row: R): Kind => (typeof column.kind === "function" ? column.kind(row) : (column.kind ?? "text"));

  columns.forEach((column, i) => {
    const cell = ws.getCell(header, i + 1);
    cell.value = column.header;
    cell.font = { bold: true, color: { argb: INK } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.border = BOX;
  });

  rows.forEach((row, index) => {
    const font = options.font?.(row);
    columns.forEach((column, i) => {
      const kind = kindOf(column, row);
      const cell = ws.getCell(header + 1 + index, i + 1);
      cell.value = cellValue(kind, column.value(row));
      const format = FORMATS[kind];
      if (format) cell.numFmt = format;
      cell.alignment = { vertical: "top", wrapText: kind === "text" };
      if (font) cell.font = font;
      if (options.grid) cell.border = BOX;
    });
  });

  const last = header + rows.length;
  // A blank row keeps the totals out of the filter and out of any sorting.
  let line = last + 1;
  for (const total of options.totals ?? []) {
    line++;
    const label = ws.getCell(line, 1);
    label.value = total.label;
    label.font = { bold: true };
    const only = total.only;
    const match = only ? columns.findIndex((c) => c.header === only.column) : -1;
    const counted = only ? rows.filter((row) => columns[match]!.value(row) === only.value) : rows;

    columns.forEach((column, i) => {
      const cell = ws.getCell(line, i + 1);
      cell.border = { top: thin, bottom: thin };
      if (!column.sum) return;
      const kind = typeof column.kind === "string" ? column.kind : "int";
      const result = cellValue(
        kind,
        counted.reduce((sum, row) => sum + Number(column.value(row) ?? 0), 0),
      ) as number;
      const range = (c: number) => `${ws.getColumn(c).letter}${header + 1}:${ws.getColumn(c).letter}${last}`;
      // SUBTOTAL follows the filter; SUMIF keeps to its own rows whatever is shown.
      const formula = only ? `SUMIF(${range(match + 1)},"${only.value}",${range(i + 1)})` : `SUBTOTAL(9,${range(i + 1)})`;
      cell.value = rows.length ? { formula, result } : 0;
      cell.numFmt = FORMATS[kind] ?? "General";
      cell.font = { bold: true };
    });
  }

  page.next = options.totals?.length ? line + 2 : last + 2;
  return { header, last, columns: columns.length };
}

/** `single` is off for a sheet of several blocks: a filter or a header repeated on each page would belong to one only. */
export function finishSheet({ ws }: Page, table: Table, single = true): void {
  ws.views = [{ state: "frozen", ySplit: table.header }];
  if (single) ws.autoFilter = { from: { row: table.header, column: 1 }, to: { row: table.last, column: table.columns } };
  ws.pageSetup = {
    ...ws.pageSetup,
    paperSize: 9,
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    ...(single ? { printTitlesRow: `${table.header}:${table.header}` } : {}),
    margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.6, header: 0.2, footer: 0.3 },
  };
  ws.headerFooter.oddFooter = "Page &P of &N";
}

export function tableSheet<R>(book: ExcelJS.Workbook, name: string, heading: string[], columns: Column<R>[], rows: readonly R[], options: TableOptions<R> = {}): void {
  const page = startSheet(
    book,
    name,
    heading,
    columns.map((c) => c.width),
  );
  finishSheet(page, writeTable(page, columns, rows, options));
}

/** Too many columns to read on A4. */
export function onA3(book: ExcelJS.Workbook, name: string): void {
  book.getWorksheet(name)!.pageSetup.paperSize = 8 as ExcelJS.PaperSize;
}

export interface Doc {
  book: ExcelJS.Workbook;
  business: string;
  gstin: string;
}

export interface Built {
  /** The part of the file name after the kind. */
  suffix: string;
  /** Data rows on the main sheet. */
  rows: number;
}

export function limited<T>(rows: T[], advice = "Choose a shorter period."): T[] {
  if (rows.length > MAX_ROWS) throw invalid(`This export has more than ${MAX_ROWS.toLocaleString("en-IN")} rows. ${advice}`);
  return rows;
}

export const generated = () => `Generated ${formatDateTime(new Date())}`;
