/** Workbooks of the advance and pending, pack size, platform sales, and sales against purchases reports: the same figures as their screens. */
import { PLATFORM_LABELS, financialYearLabel, formatDay, packLabel, timeLabel, type AdvanceRow, type Fulfilment, type MonthRow, type OrderStatus, type PackItem, type PackTotal, type PlatformSaleRow, type PlatformTotal } from "@hetal/core";
import { generated, limited, tableSheet, type Built, type Column, type Doc } from "./exportSheet";
import { parseRange } from "./reports";
import { platformReport } from "./reportsPlatforms";
import { advanceReport, monthlyReport, packReport, parseBasis, parseFinancialYear } from "./reportsSales";

const STATUS: Record<OrderStatus, string> = { draft: "Draft", on_hold: "On hold", awaiting_approval: "Needs approval", confirmed: "Confirmed", cancelled: "Cancelled" };
const FULFILMENT: Record<Fulfilment, string> = { pickup: "Pickup", delivery: "Delivery" };
const OTHER_PACKS: Record<string, string> = { each: "By the piece", other: "Other weights", mixed: "Mixed boxes", special: "Special boxes" };

export async function advanceBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const range = parseRange(query);
  const by = parseBasis(query);
  const report = await advanceReport(range, by);
  const rows = limited(report.rows);
  const returned = rows.some((r) => r.returnedPaise);

  tableSheet<AdvanceRow>(
    book,
    "Advance and pending",
    [
      business,
      `Advance and pending · ${formatDay(range.from)} to ${formatDay(range.to)}`,
      `Orders by ${by === "booked" ? "booking" : "delivery"} date, cancelled ones and counter bills left out. ${generated()}`,
    ],
    [
      { header: "Delivery date", width: 14, kind: "date", value: (r) => r.requiredDate },
      { header: "Time", width: 10, value: (r) => timeLabel(r.requiredTime) },
      { header: "Booked on", width: 14, kind: "date", value: (r) => r.bookedDate },
      { header: "Order no", width: 12, value: (r) => r.orderNo },
      { header: "Account", width: 28, value: (r) => r.account },
      { header: "Contact person", width: 22, value: (r) => r.contact },
      { header: "Mobile", width: 13, value: (r) => r.phone },
      { header: "Contact mobile", width: 13, value: (r) => r.contactPhone },
      { header: "Delivery type", width: 11, value: (r) => FULFILMENT[r.fulfilment] },
      { header: "Status", width: 16, value: (r) => STATUS[r.status] },
      { header: "Amount", width: 15, kind: "money", value: (r) => r.totalPaise, sum: true },
      { header: "Advance", width: 15, kind: "money", value: (r) => r.advancePaise, sum: true },
      ...(returned ? [{ header: "Returned", width: 15, kind: "money", value: (r) => r.returnedPaise, sum: true } satisfies Column<AdvanceRow>] : []),
      { header: "Pending", width: 15, kind: "money", value: (r) => r.pendingPaise, sum: true },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );
  return { suffix: `${range.from}_to_${range.to}`, rows: rows.length };
}

export async function packsBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const range = parseRange(query);
  const report = await packReport(range);
  const rows = limited(report.items);
  const heading = (title: string) => [
    business,
    `${title} · ${formatDay(range.from)} to ${formatDay(range.to)}`,
    `Confirmed orders, by required date. Values are after offers and discounts, without delivery fees. ${generated()}`,
  ];

  tableSheet<PackItem>(
    book,
    "Items",
    heading("Item-wise sales by pack size"),
    [
      { header: "Item", width: 30, value: (i) => i.name },
      { header: "Code", width: 10, value: (i) => i.code },
      { header: "Type", width: 8, value: (i) => (i.kind === "box" ? "Box" : "Sweet") },
      ...report.sizes.map((grams): Column<PackItem> => ({ header: packLabel(grams), width: 9, kind: "int", value: (i) => i.packs[grams] ?? 0, sum: true })),
      { header: "By the piece", width: 10, kind: "int", value: (i) => i.pieceQty, sum: true },
      { header: "Other weights", width: 13, kind: "kg", value: (i) => i.otherGrams, sum: true },
      { header: "In mixed boxes", width: 13, kind: "kg", value: (i) => i.mixedGrams, sum: true },
      { header: "Pieces in special boxes", width: 13, kind: "int", value: (i) => i.specialPieces },
      { header: "Packs", width: 9, kind: "int", value: (i) => i.boxes, sum: true },
      { header: "Weight sold", width: 14, kind: "kg", value: (i) => i.weightGrams, sum: true },
      { header: "Value", width: 17, kind: "money", value: (i) => i.valuePaise, sum: true },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );

  tableSheet<PackTotal>(
    book,
    "By pack size",
    heading("Pack-wise summary"),
    [
      { header: "Pack size", width: 26, value: (t) => (t.grams ? packLabel(t.grams) : (OTHER_PACKS[t.key] ?? t.key)) },
      { header: "Packs", width: 12, kind: "int", value: (t) => t.packs, sum: true },
      { header: "Weight sold", width: 18, kind: "kg", value: (t) => t.weightGrams, sum: true },
      { header: "Value", width: 20, kind: "money", value: (t) => t.valuePaise, sum: true },
    ],
    report.totals,
    { totals: [{ label: "Total" }] },
  );
  return { suffix: `${range.from}_to_${range.to}`, rows: rows.length };
}

export async function platformsBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const range = parseRange(query);
  const report = await platformReport(range);
  const rows = limited(report.rows);
  const heading = (title: string) => [
    business,
    `${title} · ${formatDay(range.from)} to ${formatDay(range.to)}`,
    `Counter bills sold through Swiggy or Zomato, by the day billed; cancelled ones left out. Commission is as worked out on the day of billing. ${generated()}`,
  ];

  tableSheet<PlatformSaleRow>(
    book,
    "Platform sales",
    heading("Platform sales"),
    [
      { header: "Date", width: 14, kind: "date", value: (r) => r.date },
      { header: "Platform", width: 11, value: (r) => PLATFORM_LABELS[r.platform] },
      { header: "Order ID", width: 22, value: (r) => r.orderId },
      { header: "Bill", width: 11, value: (r) => r.billNo },
      { header: "Invoice no", width: 18, value: (r) => r.invoiceNo },
      { header: "Amount", width: 15, kind: "money", value: (r) => r.amountPaise, sum: true },
      { header: "Of it parcel", width: 13, kind: "money", value: (r) => r.parcelPaise, sum: true },
      { header: "Returned", width: 13, kind: "money", value: (r) => r.returnedPaise, sum: true },
      { header: "Commission %", width: 13, value: (r) => `${r.commissionPct}%` },
      { header: "Commission", width: 15, kind: "money", value: (r) => r.commissionPaise, sum: true },
      { header: "Net due", width: 15, kind: "money", value: (r) => r.netPaise, sum: true },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );

  tableSheet<PlatformTotal>(
    book,
    "By platform",
    heading("Totals by platform"),
    [
      { header: "Platform", width: 14, value: (t) => PLATFORM_LABELS[t.platform] },
      { header: "Orders", width: 9, kind: "int", value: (t) => t.count, sum: true },
      { header: "Amount", width: 17, kind: "money", value: (t) => t.amountPaise, sum: true },
      { header: "Of it parcel", width: 13, kind: "money", value: (t) => t.parcelPaise, sum: true },
      { header: "Returned", width: 13, kind: "money", value: (t) => t.returnedPaise, sum: true },
      { header: "Commission", width: 15, kind: "money", value: (t) => t.commissionPaise, sum: true },
      { header: "Net due", width: 17, kind: "money", value: (t) => t.netPaise, sum: true },
    ],
    report.totals,
    { totals: [{ label: "Total" }] },
  );
  return { suffix: `${range.from}_to_${range.to}`, rows: rows.length };
}

const monthName = (month: string) => new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

export async function monthlyBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { fy, months } = await monthlyReport(parseFinancialYear(query));
  const netSales = (m: MonthRow) => m.salesPaise - m.salesReturnPaise;
  const netPurchases = (m: MonthRow) => m.purchasePaise - m.purchaseReturnPaise;

  tableSheet<MonthRow>(
    book,
    "Months",
    [
      business,
      `Sales and purchases by month · ${financialYearLabel(fy)}`,
      `Sales: confirmed orders by required date. Purchases: goods received by bill date. GST included. Not a profit figure: purchases include stock still in the shop. ${generated()}`,
    ],
    [
      { header: "Month", width: 14, value: (m) => monthName(m.month) },
      { header: "Orders", width: 9, kind: "int", value: (m) => m.orders, sum: true },
      { header: "Sales", width: 17, kind: "money", value: (m) => m.salesPaise, sum: true },
      { header: "Sales returns", width: 15, kind: "money", value: (m) => m.salesReturnPaise, sum: true },
      { header: "Net sales", width: 17, kind: "money", value: netSales, sum: true },
      { header: "Purchases", width: 17, kind: "money", value: (m) => m.purchasePaise, sum: true },
      { header: "Purchase returns", width: 15, kind: "money", value: (m) => m.purchaseReturnPaise, sum: true },
      { header: "Net purchases", width: 17, kind: "money", value: netPurchases, sum: true },
      { header: "Sales less purchases", width: 18, kind: "money", value: (m) => netSales(m) - netPurchases(m), sum: true },
    ],
    months,
    { totals: [{ label: "Total" }] },
  );
  return { suffix: `FY${financialYearLabel(fy)}`, rows: months.length };
}
