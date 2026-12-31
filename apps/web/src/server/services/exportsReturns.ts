/** Workbooks of the credit notes (sales returns) and debit notes (purchase returns) of a period: the notes, then their lines. */
import { PAYMENT_METHOD_LABELS, formatDay, perUnit, type PurchaseReturn, type ReturnLine, type SalesReturn } from "@hetal/core";
import { generated, limited, tableSheet, type Built, type Column, type Doc } from "./exportSheet";
import { parseRange } from "./reports";
import { listPurchaseReturns, listSalesReturns } from "./returns";

const heading = (business: string, title: string, from: string, to: string, note: string) => [business, `${title} · ${formatDay(from)} to ${formatDay(to)}`, `${note} ${generated()}`];

/** Each line with the note it is on. */
const linesOf = <N extends { lines: ReturnLine[] }>(notes: readonly N[]) => notes.flatMap((note) => note.lines.map((line) => ({ note, line })));

/** The columns both kinds of line share. */
function lineColumns<N extends SalesReturn | PurchaseReturn>(): Column<{ note: N; line: ReturnLine }>[] {
  return [
    { header: "HSN", width: 10, value: (r) => r.line.hsn },
    // Boxes of a sale; a weight, volume or count of a purchase, in the unit it is priced by.
    { header: "Quantity", width: 11, kind: (r) => (r.line.unit === "weight" ? "kg" : r.line.unit === "volume" ? "litre" : "int"), value: (r) => r.line.qty },
    { header: "Rate", width: 13, kind: "money", value: (r) => r.line.ratePaise },
    { header: "Rate per", width: 9, value: (r) => (r.line.unit ? perUnit(r.line.unit) : "box") },
    { header: "Taxable value", width: 16, kind: "money", value: (r) => r.line.amountPaise - r.line.taxPaise, sum: true },
    { header: "GST rate (%)", width: 12, kind: "int", value: (r) => r.line.gstRate },
    { header: "GST", width: 13, kind: "money", value: (r) => r.line.taxPaise, sum: true },
    { header: "Amount", width: 16, kind: "money", value: (r) => r.line.amountPaise, sum: true },
  ];
}

export async function creditNotesBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { from, to } = parseRange(query);
  const notes = limited(await listSalesReturns(from, to));
  const head = (title: string) => heading(business, title, from, to, "By the date of the credit note.");

  tableSheet<SalesReturn>(
    book,
    "Credit notes",
    head("Credit notes"),
    [
      { header: "Note", width: 16, value: (n) => n.returnNo },
      { header: "Date", width: 13, kind: "date", value: (n) => n.date },
      { header: "Order no", width: 12, value: (n) => n.orderNo },
      { header: "Invoice", width: 17, value: (n) => n.invoiceNo },
      { header: "Customer", width: 26, value: (n) => n.customerName },
      { header: "Mobile", width: 13, value: (n) => n.phone },
      { header: "Why", width: 30, value: (n) => n.reason },
      { header: "Value", width: 16, kind: "money", value: (n) => n.totalPaise, sum: true },
      { header: "GST in it", width: 13, kind: "money", value: (n) => n.taxPaise, sum: true },
      { header: "Handed back", width: 15, kind: "money", value: (n) => n.refundPaise, sum: true },
      { header: "By way of", width: 13, value: (n) => (n.refundMethod ? PAYMENT_METHOD_LABELS[n.refundMethod] : "Off what was due") },
      { header: "Stock", width: 15, value: (n) => (n.restocked ? "Back in stock" : "Not restocked") },
      { header: "Entered by", width: 18, value: (n) => n.by },
    ],
    notes,
    { totals: [{ label: "Total" }] },
  );

  tableSheet(
    book,
    "Items",
    head("Items returned"),
    [
      { header: "Note", width: 16, value: (r) => r.note.returnNo },
      { header: "Date", width: 13, kind: "date", value: (r) => r.note.date },
      { header: "Invoice", width: 17, value: (r) => r.note.invoiceNo },
      { header: "Item", width: 30, value: (r) => r.line.name },
      { header: "Pack", width: 18, value: (r) => r.line.detail ?? "" },
      ...lineColumns<SalesReturn>(),
    ],
    linesOf(notes),
    { totals: [{ label: "Total" }] },
  );

  return { suffix: `${from}_to_${to}`, rows: notes.length };
}

export async function debitNotesBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { from, to } = parseRange(query);
  const notes = limited(await listPurchaseReturns(from, to));
  const head = (title: string) => heading(business, title, from, to, "By the date of the debit note.");

  tableSheet<PurchaseReturn>(
    book,
    "Debit notes",
    head("Debit notes"),
    [
      { header: "Note", width: 12, value: (n) => n.returnNo },
      { header: "Date", width: 13, kind: "date", value: (n) => n.date },
      { header: "Purchase", width: 12, value: (n) => n.purchaseNo },
      { header: "Supplier bill", width: 16, value: (n) => n.billNo },
      { header: "Supplier", width: 28, value: (n) => n.supplierName || "Cash buy" },
      { header: "Why", width: 30, value: (n) => n.reason },
      { header: "Value", width: 16, kind: "money", value: (n) => n.totalPaise, sum: true },
      { header: "GST in it", width: 13, kind: "money", value: (n) => n.taxPaise, sum: true },
      { header: "Entered by", width: 18, value: (n) => n.by },
    ],
    notes,
    { totals: [{ label: "Total" }] },
  );

  tableSheet(
    book,
    "Items",
    head("Items sent back"),
    [
      { header: "Note", width: 12, value: (r) => r.note.returnNo },
      { header: "Date", width: 13, kind: "date", value: (r) => r.note.date },
      { header: "Supplier", width: 28, value: (r) => r.note.supplierName || "Cash buy" },
      { header: "Item", width: 30, value: (r) => r.line.name },
      ...lineColumns<PurchaseReturn>(),
    ],
    linesOf(notes),
    { totals: [{ label: "Total" }] },
  );

  return { suffix: `${from}_to_${to}`, rows: notes.length };
}
