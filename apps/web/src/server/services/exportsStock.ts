/**
 * The workbooks for purchases, stock, production and GST. The figures are the ones the Reports screen shows
 * (services/reportsStock.ts); only the sheets are laid out here.
 */
import { BOUGHT_GROUP_LABELS, GST_STATES, formatDay, todayIso, type GstNote, type GstPurchase, type GstRateRow, type GstSale, type ReportQuery, type UnitKind } from "@hetal/core";
import { generated, limited, onA3, tableSheet, type Built, type Column, type Doc, type Kind } from "./exportSheet";
import { codesById } from "./itemCodes";
import { parseRange } from "./reports";
import { gstReport, productionReport, purchaseReport, receivedLines, salesRegister, stockReport } from "./reportsStock";

function period(query: Record<string, string>): { range: ReportQuery; suffix: string; text: string } {
  const range = parseRange(query);
  return { range, suffix: `${range.from}_to_${range.to}`, text: `${formatDay(range.from)} to ${formatDay(range.to)}` };
}

const headings = (business: string, text: string) => (title: string, note: string) => [business, `${title} · ${text}`, `${note} ${generated()}`];

/** A quantity, shown in the item's own unit. */
const quantity = <R extends { unit: UnitKind }>(header: string, value: (row: R) => number, width = 13): Column<R> => ({
  header,
  width,
  kind: (row): Kind => (row.unit === "weight" ? "kg" : row.unit === "volume" ? "litre" : "int"),
  value,
});

const money = <R>(header: string, value: (row: R) => number, sum = true, width = 16): Column<R> => ({ header, width, kind: "money", value, sum });
const perUnit = (unit: UnitKind) => (unit === "weight" ? "kg" : unit === "volume" ? "litre" : "piece");
const place = (code: string) => (code ? `${code} ${GST_STATES[code] ?? ""}`.trim() : "");
const TOTAL = { totals: [{ label: "Total" }] };

/** A report row keyed `material:<id>` or `product:<id>`. */
const codeOfKey = (codes: Map<string, string>, key: string) => codes.get(key.slice(key.indexOf(":") + 1)) ?? "";

export async function purchasesBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { range, suffix, text } = period(query);
  const [report, lines, codes] = await Promise.all([purchaseReport(range), receivedLines(range), codesById()]);
  limited(lines);
  const heading = headings(business, text);
  const received = "Goods received, by the supplier's bill date.";

  type Line = (typeof lines)[number];
  tableSheet<Line>(
    book,
    "Goods received",
    heading("Goods received", received),
    [
      { header: "Date", width: 13, kind: "date", value: (r) => r.date },
      { header: "Purchase", width: 11, value: (r) => r.purchaseNo },
      { header: "Supplier bill", width: 14, value: (r) => r.billNo },
      { header: "Supplier", width: 26, value: (r) => r.supplier },
      { header: "Item", width: 28, value: (r) => r.line.name },
      { header: "Quantity", width: 13, kind: (r) => (r.line.unit === "weight" ? "kg" : r.line.unit === "volume" ? "litre" : "int"), value: (r) => r.line.receivedQty },
      money<Line>("Rate", (r) => r.line.ratePaise, false, 13),
      money<Line>("Before GST", (r) => r.amountPaise),
      { header: "GST %", width: 8, kind: "int", value: (r) => r.line.gstRate },
      money<Line>("GST", (r) => r.taxPaise, true, 13),
      money<Line>("Total", (r) => r.amountPaise + r.taxPaise),
    ],
    lines,
    TOTAL,
  );
  onA3(book, "Goods received");

  type Supplier = (typeof report.suppliers)[number];
  tableSheet<Supplier>(
    book,
    "By supplier",
    heading("Purchases by supplier", `${received} "Owed now" is everything unpaid today, whatever the period.`),
    [
      { header: "Supplier", width: 30, value: (r) => r.name },
      { header: "Purchases", width: 11, kind: "int", value: (r) => r.bills, sum: true },
      money<Supplier>("Before GST", (r) => r.amountPaise),
      money<Supplier>("GST", (r) => r.taxPaise),
      money<Supplier>("Total", (r) => r.totalPaise),
      money<Supplier>("Paid", (r) => r.paidPaise),
      money<Supplier>("Owed now", (r) => r.duePaise),
      { header: "Last received", width: 14, kind: "date", value: (r) => r.lastDate },
    ],
    report.suppliers,
    TOTAL,
  );

  type Item = (typeof report.items)[number];
  tableSheet<Item>(
    book,
    "By item",
    heading("Purchases by item", `${received} Rates are per kg, litre or piece, before GST.`),
    [
      { header: "Code", width: 10, value: (r) => codeOfKey(codes, r.key) },
      { header: "Item", width: 28, value: (r) => r.name },
      { header: "Type", width: 15, value: (r) => BOUGHT_GROUP_LABELS[r.group] },
      quantity<Item>("Quantity", (r) => r.qty),
      money<Item>("Before GST", (r) => r.amountPaise),
      money<Item>("Average rate", (r) => r.ratePaise, false, 14),
      money<Item>("Lowest rate", (r) => r.lowestPaise, false, 14),
      money<Item>("Highest rate", (r) => r.highestPaise, false, 14),
      money<Item>("Last rate", (r) => r.lastPaise, false, 14),
      { header: "Per", width: 7, value: (r) => perUnit(r.unit) },
      { header: "Last received", width: 14, kind: "date", value: (r) => r.lastDate },
      { header: "Suppliers", width: 30, value: (r) => r.suppliers.join(", ") },
    ],
    report.items,
    TOTAL,
  );
  onA3(book, "By item");

  type Owed = (typeof report.payable)[number];
  tableSheet<Owed>(
    book,
    "To pay",
    [business, `Money owed to suppliers · ${formatDay(todayIso())}`, `Goods received and not paid for, oldest first, whatever the period, less any credit the supplier holds. ${generated()}`],
    [
      { header: "Purchase", width: 11, value: (r) => r.purchaseNo },
      { header: "Supplier", width: 28, value: (r) => r.supplier },
      { header: "Supplier bill", width: 14, value: (r) => r.billNo },
      { header: "Date", width: 13, kind: "date", value: (r) => r.date },
      { header: "Days", width: 7, kind: "int", value: (r) => r.days },
      money<Owed>("Received value", (r) => r.totalPaise),
      money<Owed>("Paid", (r) => r.paidPaise),
      money<Owed>("Due", (r) => r.duePaise),
    ],
    report.payable,
    TOTAL,
  );
  return { suffix, rows: lines.length };
}

export async function stockValueBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { range, suffix, text } = period(query);
  const [report, codes] = await Promise.all([stockReport(range), codesById()]);
  limited(report.items);
  limited(report.waste);
  const heading = headings(business, text);
  type Item = (typeof report.items)[number];
  const sorted = [...report.items].sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name));

  tableSheet<Item>(
    book,
    "Valuation",
    [business, `Stock valuation · end of ${formatDay(range.to)}`, `What was in stock, at what it cost (oldest first). ${generated()}`],
    [
      { header: "Code", width: 10, value: (r) => codeOfKey(codes, r.key) },
      { header: "Item", width: 30, value: (r) => r.name },
      { header: "Type", width: 16, value: (r) => BOUGHT_GROUP_LABELS[r.section] },
      { header: "Group", width: 18, value: (r) => r.group },
      quantity<Item>("In stock", (r) => r.closingQty, 14),
      money<Item>("Value at cost", (r) => r.closingPaise, true, 18),
    ],
    sorted.filter((r) => r.closingQty || r.closingPaise),
    TOTAL,
  );

  tableSheet<Item>(
    book,
    "Movement",
    heading("Stock movement", "Opening + in − used − sold − wasted + adjusted = closing. Values are at cost."),
    [
      { header: "Code", width: 10, value: (r) => codeOfKey(codes, r.key) },
      { header: "Item", width: 28, value: (r) => r.name },
      { header: "Group", width: 16, value: (r) => r.group },
      quantity<Item>("Opening", (r) => r.openingQty),
      money<Item>("Opening value", (r) => r.openingPaise),
      quantity<Item>("In", (r) => r.inQty),
      money<Item>("In value", (r) => r.inPaise),
      quantity<Item>("Used", (r) => r.usedQty),
      money<Item>("Used value", (r) => r.usedPaise),
      quantity<Item>("Sold", (r) => r.soldQty),
      money<Item>("Sold cost", (r) => r.soldPaise),
      quantity<Item>("Wasted", (r) => r.wastedQty),
      money<Item>("Wasted value", (r) => r.wastedPaise),
      quantity<Item>("Adjusted", (r) => r.adjustedQty),
      money<Item>("Adjusted value", (r) => r.adjustedPaise),
      quantity<Item>("Closing", (r) => r.closingQty),
      money<Item>("Closing value", (r) => r.closingPaise),
    ],
    sorted,
    TOTAL,
  );
  onA3(book, "Movement");

  type Waste = (typeof report.waste)[number];
  tableSheet<Waste>(
    book,
    "Wastage and counts",
    heading("Wastage and count corrections", "Newest first. A minus means stock went."),
    [
      { header: "When", width: 21, kind: "datetime", value: (r) => r.at },
      { header: "Item", width: 28, value: (r) => r.name },
      { header: "Reason", width: 14, value: (r) => (r.reason === "wasted" ? "Wasted" : "Count corrected") },
      quantity<Waste>("Quantity", (r) => r.qty),
      money<Waste>("Value", (r) => r.costPaise),
      { header: "Note", width: 40, value: (r) => r.note },
      { header: "By", width: 18, value: (r) => r.by },
    ],
    report.waste,
    TOTAL,
  );
  return { suffix, rows: report.items.length };
}

export async function batchesBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { range, suffix, text } = period(query);
  const [report, codes] = await Promise.all([productionReport(range), codesById()]);
  limited(report.batches);
  const heading = headings(business, text);

  type Batch = (typeof report.batches)[number];
  tableSheet<Batch>(
    book,
    "Batches",
    heading("Production batches", "Batches made, by the day they were made. Cost is materials (oldest first) and other costs."),
    [
      { header: "Batch", width: 11, value: (r) => r.runNo },
      { header: "Date", width: 13, kind: "date", value: (r) => r.date },
      { header: "Item", width: 28, value: (r) => r.name },
      quantity<Batch>("Planned", (r) => r.plannedQty),
      quantity<Batch>("Made", (r) => r.madeQty),
      money<Batch>("Materials", (r) => r.materialCostPaise),
      money<Batch>("Other costs", (r) => r.otherCostPaise, true, 14),
      money<Batch>("Total cost", (r) => r.totalCostPaise),
      money<Batch>("Cost each", (r) => r.unitCostPaise, false, 13),
      { header: "Per", width: 7, value: (r) => perUnit(r.unit) },
      { header: "Use by", width: 13, kind: "date", value: (r) => r.expiresOn },
      { header: "Entered by", width: 16, value: (r) => r.doneBy },
    ],
    report.batches,
    TOTAL,
  );
  onA3(book, "Batches");

  type Sweet = (typeof report.products)[number];
  tableSheet<Sweet>(
    book,
    "By item",
    heading("Production by item", "Cost per kg, litre or piece made."),
    [
      { header: "Code", width: 10, value: (r) => codes.get(r.productId) ?? "" },
      { header: "Item", width: 28, value: (r) => r.name },
      { header: "Batches", width: 10, kind: "int", value: (r) => r.batches, sum: true },
      quantity<Sweet>("Made", (r) => r.madeQty),
      money<Sweet>("Total cost", (r) => r.totalCostPaise),
      money<Sweet>("Average cost", (r) => r.unitCostPaise, false, 14),
      money<Sweet>("Lowest batch", (r) => r.lowestPaise, false, 14),
      money<Sweet>("Highest batch", (r) => r.highestPaise, false, 14),
      { header: "Per", width: 7, value: (r) => perUnit(r.unit) },
    ],
    report.products,
    TOTAL,
  );

  type Used = (typeof report.materials)[number];
  tableSheet<Used>(
    book,
    "Materials used",
    heading("Materials used in production", "What the recipes planned and what actually went in."),
    [
      { header: "Code", width: 10, value: (r) => codeOfKey(codes, r.key) },
      { header: "Material", width: 30, value: (r) => r.name },
      { header: "Group", width: 18, value: (r) => r.group },
      { header: "Batches", width: 10, kind: "int", value: (r) => r.batches },
      quantity<Used>("Planned", (r) => r.plannedQty),
      quantity<Used>("Used", (r) => r.usedQty),
      quantity<Used>("Over or under", (r) => r.usedQty - r.plannedQty, 14),
      money<Used>("Cost", (r) => r.costPaise),
    ],
    report.materials,
    TOTAL,
  );
  return { suffix, rows: report.batches.length };
}

const STATUS = (s: GstSale) => (s.voidedOn ? "VOIDED" : "Valid");
const VALID = { totals: [{ label: "Total (valid)", only: { column: "Status", value: "Valid" } }] };
const struck = (s: { voidedOn: string | null }) => (s.voidedOn ? { strike: true, color: { argb: "FF8A8178" } } : undefined);

const taxColumns = <R extends { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; taxPaise: number }>(): Column<R>[] => [
  money<R>("Taxable value", (r) => r.taxablePaise, true, 16),
  money<R>("CGST", (r) => r.cgstPaise, true, 13),
  money<R>("SGST", (r) => r.sgstPaise, true, 13),
  money<R>("IGST", (r) => r.igstPaise, true, 13),
  money<R>("GST", (r) => r.taxPaise, true, 13),
];

const rateColumns = <R extends GstRateRow>(): Column<R>[] => [
  { header: "HSN", width: 10, value: (r) => r.hsn },
  { header: "GST %", width: 8, kind: "int", value: (r) => r.gstRate },
  ...taxColumns<R>(),
];

/** One row for each invoice, for the register. */
export async function invoicesBook({ book, business, gstin }: Doc, query: Record<string, string>): Promise<Built> {
  const { range, suffix, text } = period(query);
  const rows = limited((await salesRegister(range)).rows);
  tableSheet<GstSale>(
    book,
    "GST register",
    [business, `GST invoice register · invoices dated ${text}`, `GSTIN: ${gstin || "not set in Settings"}. Voided invoices are listed, struck through, and left out of the total. ${generated()}`],
    [
      { header: "Invoice no", width: 18, value: (s) => s.invoiceNo },
      { header: "Invoice date", width: 14, kind: "date", value: (s) => s.date },
      { header: "Order no", width: 12, value: (s) => s.orderNo },
      { header: "Sold as", width: 13, value: (s) => (s.channel === "pos" ? "Counter bill" : "Order") },
      { header: "Type", width: 9, value: (s) => (s.type === "gst" ? "B2B" : "Cash") },
      { header: "Customer", width: 28, value: (s) => s.name },
      { header: "GSTIN", width: 18, value: (s) => s.gstin },
      { header: "Place of supply", width: 18, value: (s) => place(s.stateCode) },
      { header: "Status", width: 10, value: STATUS },
      // Offers and the one-off discount together, already taken off the figures that follow.
      money<GstSale>("Discount given", (s) => s.discountPaise, true, 14),
      ...taxColumns<GstSale>(),
      money<GstSale>("Total", (s) => s.totalPaise, true, 16),
      { header: "Voided on", width: 14, kind: "date", value: (s) => s.voidedOn },
      { header: "Void reason", width: 30, value: (s) => s.voidReason },
    ],
    rows,
    { ...VALID, font: struck },
  );
  onA3(book, "GST register");
  return { suffix, rows: rows.length };
}

/** What a GST return is filled in from: sales B2B and cash by rate, the HSN summary, and the purchase register. */
export async function gstBook({ book, business, gstin }: Doc, query: Record<string, string>): Promise<Built> {
  const { range, suffix, text } = period(query);
  const report = await gstReport(range);
  const mine = `GSTIN: ${gstin || "not set in Settings"}.`;

  type ByType = (typeof report.sales.byRate)[number];
  tableSheet<ByType>(
    book,
    "Sales by HSN",
    [business, `Sales by HSN and rate · invoices dated ${text}`, `${mine} Voided invoices are left out and the period's credit notes are taken off. ${generated()}`],
    [{ header: "Sales", width: 10, value: (r) => (r.type === "gst" ? "B2B" : "Cash") }, ...rateColumns<ByType>()],
    report.sales.byRate,
    TOTAL,
  );

  // One row for each rate on each invoice, as the return asks.
  type Line = GstRateRow & { sale: GstSale; voidedOn: string | null };
  const linesOf = (type: GstSale["type"]): Line[] => limited(report.sales.rows.filter((s) => s.type === type).flatMap((sale) => sale.rates.map((rate) => ({ ...rate, sale, voidedOn: sale.voidedOn }))));
  for (const [name, type] of [["B2B invoices", "gst"], ["Cash invoices", "cash"]] as const) {
    tableSheet<Line>(
      book,
      name,
      [business, `${name} · ${text}`, `${mine} A line for each rate. Voided invoices are struck through and left out of the total. ${generated()}`],
      [
        { header: "Invoice no", width: 18, value: (l) => l.sale.invoiceNo },
        { header: "Invoice date", width: 14, kind: "date", value: (l) => l.sale.date },
        { header: type === "gst" ? "Business" : "Customer", width: 28, value: (l) => l.sale.name },
        ...(type === "gst" ? [{ header: "GSTIN", width: 18, value: (l: Line) => l.sale.gstin }] : []),
        { header: "Place of supply", width: 18, value: (l) => place(l.sale.stateCode) },
        { header: "Status", width: 10, value: (l) => STATUS(l.sale) },
        ...rateColumns<Line>(),
        money<Line>("Invoice value", (l) => l.sale.totalPaise, false, 15),
      ],
      linesOf(type),
      { ...VALID, font: struck },
    );
    onA3(book, name);
  }

  type Bought = GstRateRow & { purchase: GstPurchase };
  const bought: Bought[] = limited(report.purchases.rows.flatMap((purchase) => purchase.rates.map((rate) => ({ ...rate, purchase }))));
  tableSheet<Bought>(
    book,
    "Purchases",
    [business, `Purchase register · ${text}`, `Goods received, by the supplier's bill date, a line for each rate. Tax credit needs a supplier with a GSTIN. ${generated()}`],
    [
      { header: "Date", width: 13, kind: "date", value: (l) => l.purchase.date },
      { header: "Purchase", width: 11, value: (l) => l.purchase.purchaseNo },
      { header: "Supplier bill", width: 14, value: (l) => l.purchase.billNo },
      { header: "Supplier", width: 26, value: (l) => l.purchase.supplier },
      { header: "GSTIN", width: 18, value: (l) => l.purchase.gstin },
      { header: "State", width: 18, value: (l) => place(l.purchase.stateCode) },
      ...rateColumns<Bought>(),
      money<Bought>("Total", (l) => l.taxablePaise + l.taxPaise, true, 16),
    ],
    bought,
    TOTAL,
  );
  onA3(book, "Purchases");

  tableSheet<GstRateRow>(book, "Purchases by HSN", [business, `Purchases by HSN and rate · ${text}`, `The period's debit notes are taken off. ${generated()}`], rateColumns<GstRateRow>(), report.purchases.byRate, TOTAL);

  // The notes themselves, a line for each rate, as the return asks.
  type Noted = GstRateRow & { note: GstNote };
  const noteLines = (notes: readonly GstNote[]): Noted[] => limited(notes.flatMap((note) => note.rates.map((rate) => ({ ...rate, note }))));
  for (const [name, title, against, who, notes] of [
    ["Credit notes", "Credit notes (sales returns)", "Against invoice", "Customer", report.sales.notes],
    ["Debit notes", "Debit notes (purchase returns)", "Against bill", "Supplier", report.purchases.notes],
  ] as const) {
    tableSheet<Noted>(
      book,
      name,
      [business, `${title} · ${text}`, `${mine} A line for each rate. Already taken off the sheet by HSN. ${generated()}`],
      [
        { header: "Note no", width: 16, value: (l) => l.note.noteNo },
        { header: "Date", width: 13, kind: "date", value: (l) => l.note.date },
        { header: against, width: 18, value: (l) => l.note.againstNo },
        { header: who, width: 28, value: (l) => l.note.name },
        { header: "GSTIN", width: 18, value: (l) => l.note.gstin },
        { header: "Place of supply", width: 18, value: (l) => place(l.note.stateCode) },
        ...(name === "Credit notes" ? [{ header: "Type", width: 9, value: (l: Noted) => (l.note.type === "gst" ? "B2B" : "Cash") }] : []),
        ...rateColumns<Noted>(),
        money<Noted>("Note value", (l) => l.note.totalPaise, false, 15),
      ],
      noteLines(notes),
      TOTAL,
    );
    onA3(book, name);
  }
  // The first sheet's rows, as for every workbook.
  return { suffix, rows: report.sales.byRate.length };
}
