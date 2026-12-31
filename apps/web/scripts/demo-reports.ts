/**
 * Reports and Excel exports, checked against a RUNNING server through the same encrypted API client the apps use. It
 * books one order far in the future (and cancels it at the end), so it refuses anything but a local server.
 *
 *   yarn db:local   (one terminal)     yarn dev   (another)     yarn exec tsx scripts/demo-reports.ts
 */
import "dotenv/config";
import crypto from "node:crypto";
import {
  EXPORT_KINDS,
  REPORT_MAX_DAYS,
  addDays,
  todayIso,
  type Catalogue,
  type ExportFile,
  type ExportKind,
  type MoneyReport,
  type OrderDetail,
  type ProductionSheet,
  type ReportSummary,
  type SalesSnapshot,
  type StaffUser,
} from "@hetal/core";
import { ApiError, createApiClient, type ApiClient, type SessionStore } from "@hetal/core/client";
import ExcelJS from "exceljs";
import { signInToLocal } from "./local-only";

const base = process.env.DEMO_URL ?? process.env.APP_URL ?? "http://localhost:3000";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw new Error("The demo books records: it only runs against a local server");

function client(): ApiClient {
  let tokens: { accessToken: string; refreshToken: string } | null = null;
  const session: SessionStore = {
    mode: "desktop",
    accessToken: () => tokens?.accessToken ?? null,
    refreshToken: async () => tokens?.refreshToken ?? null,
    save: async (next) => void (tokens = next),
  };
  return createApiClient({ baseUrl: base, session });
}
const api = client();

let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? ` (${detail})` : ""}`);
}
const same = (label: string, actual: unknown, expected: unknown) => check(label, actual === expected, `${String(actual)} instead of ${String(expected)}`);

async function refused(label: string, run: () => Promise<unknown>, expected: RegExp): Promise<void> {
  try {
    await run();
    check(label, false, "it was accepted");
  } catch (err) {
    const message = err instanceof ApiError ? `${err.status} ${err.code} ${err.message}` : String(err);
    check(label, expected.test(message), message);
  }
}

/* ---------------------------------------------------------------- reading a workbook */

type Cells = Record<string, ExcelJS.CellValue>;

/** The table with a column headed `first`: its rows up to the blank line, then the totals rows by label. */
function table(book: ExcelJS.Workbook, sheet: string, first: string) {
  const ws = book.getWorksheet(sheet);
  if (!ws) throw new Error(`no sheet ${sheet}`);
  let header = 0;
  ws.eachRow((row, n) => {
    // Any column: some sheets put the item's code ahead of its name.
    if (!header && Array.isArray(row.values) && row.values.includes(first)) header = n;
  });
  if (!header) throw new Error(`no "${first}" header on ${sheet}`);
  const headers: string[] = [];
  ws.getRow(header).eachCell((cell) => headers.push(String(cell.value)));
  const read = (n: number): Cells => Object.fromEntries(headers.map((h, i) => [h, ws.getRow(n).getCell(i + 1).value]));
  const empty = (n: number) => Object.values(read(n)).every((v) => v === null || v === "");

  const rows: Cells[] = [];
  let n = header + 1;
  for (; n <= ws.rowCount && !empty(n); n++) rows.push(read(n));
  const totals: Record<string, Cells> = {};
  for (n++; n <= ws.rowCount && String(ws.getRow(n).getCell(1).value).startsWith("Total"); n++) totals[String(ws.getRow(n).getCell(1).value)] = read(n);
  return { ws, header, headers, rows, totals };
}

const number = (value: ExcelJS.CellValue | undefined): number => (typeof value === "number" ? value : Number((value as { result?: number } | null)?.result ?? 0));
const rupees = (value: ExcelJS.CellValue | undefined) => Math.round(number(value) * 100);
const dayOf = (value: ExcelJS.CellValue | undefined) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value));

async function download(kind: ExportKind, params: Record<string, string>) {
  const file = await api.get<ExportFile>(`/api/exports/${kind}`, params);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(file.base64, "base64") as unknown as Parameters<typeof book.xlsx.load>[0]);
  return { file, book };
}

/** The only formulas in any workbook are the totals the server wrote itself. */
function strayFormulas(book: ExcelJS.Workbook): string[] {
  const stray: string[] = [];
  book.eachSheet((ws) =>
    ws.eachRow((row) =>
      row.eachCell((cell) => {
        if (cell.type === ExcelJS.ValueType.Formula && !/^(SUBTOTAL\(9,|SUMIF\()/.test(cell.formula)) stray.push(`${ws.name}!${cell.address}`);
      }),
    ),
  );
  return stray;
}

/* ---------------------------------------------------------------- the report */

const sum = <T>(list: T[], pick: (item: T) => number) => list.reduce((total, item) => total + pick(item), 0);
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

function consistent(r: ReportSummary): void {
  const t = r.totals;
  same("  every date of the range, in order", r.daily.map((d) => d.date).join(), Array.from({ length: days(r.from, r.to) }, (_, i) => addDays(r.from, i)).join());
  same("  daily orders add up", sum(r.daily, (d) => d.orders), t.orders);
  same("  daily boxes add up", sum(r.daily, (d) => d.boxes), t.boxes);
  same("  daily value adds up", sum(r.daily, (d) => d.valuePaise), t.valuePaise);
  check("  pickup + delivery = orders on every day", r.daily.every((d) => d.pickup + d.delivery === d.orders));
  same("  byFulfilment orders", sum(r.byFulfilment, (f) => f.orders), t.orders);
  same("  byFulfilment value", sum(r.byFulfilment, (f) => f.valuePaise), t.valuePaise);
  same("  bySource orders", sum(r.bySource, (s) => s.orders), t.orders);
  same("  bySource value", sum(r.bySource, (s) => s.valuePaise), t.valuePaise);
  same("  byStatus confirmed", r.byStatus.find((s) => s.key === "confirmed")?.orders, t.orders);
  same("  byStatus cancelled", r.byStatus.find((s) => s.key === "cancelled")?.orders, t.cancelledOrders);
  same("  payment methods add up to collected", sum(r.byPaymentMethod, (p) => p.amountPaise), t.collectedPaise);
  // A credit note takes money off what is due without any being collected.
  check("  outstanding covers value less returns and collected", t.outstandingPaise >= t.valuePaise - t.returnedPaise - t.collectedPaise);
  same("  pack sizes add up to boxes", sum(r.packSizes, (p) => p.boxes), t.boxes);
  same("  plain boxes by category = 250 + 500 + 1000", sum(r.byCategory, (c) => c.boxes), sum(r.packSizes.filter((p) => p.key !== "mixed" && p.key !== "special"), (p) => p.boxes));
  same("  weekdays orders", sum(r.weekdays, (w) => w.orders), t.orders);
  same("  weekdays boxes", sum(r.weekdays, (w) => w.boxes), t.boxes);
  same("  average order", t.averageOrderPaise, t.orders ? Math.round(t.valuePaise / t.orders) : 0);
  check("  top lists are capped and sorted", r.topProducts.length <= 10 && r.topCustomers.length <= 10 && r.topCustomers.every((c, i, all) => !i || all[i - 1]!.valuePaise >= c.valuePaise));
}

/* ---------------------------------------------------------------- the run */

await signInToLocal(api);
const catalogue = await api.get<Catalogue>("/api/catalogue");
const celebration = catalogue.boxTypes.find((b) => b.name === "Celebration Box")!;
const sweets = catalogue.products.filter((p) => p.category === "katli" && p.isActive && p.price500Paise !== null && p.price1000Paise !== null).slice(0, 4);
const today = todayIso();
const wide = { from: addDays(today, -180), to: addDays(today, 180) };
/** A day nobody else books, so the figures for it move only because of this script. */
const date = addDays(today, 200 + crypto.randomInt(0, 100));
const one = { from: date, to: date };
const report = (range: { from: string; to: string }) => api.get<ReportSummary>("/api/reports", range);

console.log("\nReport, one year");
const year = await report(wide);
consistent(year);
const earlier = await report({ from: addDays(wide.from, -days(wide.from, wide.to)), to: addDays(wide.from, -1) });
same("  previous period value matches its own report", year.previous.valuePaise, earlier.totals.valuePaise);
same("  previous period orders match its own report", year.previous.orders, earlier.totals.orders);

console.log("\nReport moves with an order");
const before = await report(one);
const phone = `9${String(crypto.randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
const typed = "=2+5 Demo Customer";
const lines = [
  { id: "plain", kind: "single", productId: sweets[0]!.id, packGrams: 500, boxes: 2 },
  { id: "mixed", kind: "mixed", packGrams: 1000, boxes: 1, varieties: sweets.slice(0, 2).map((p) => ({ productId: p.id })) },
  { id: "special", kind: "special", boxTypeId: celebration.id, boxes: 1, varieties: sweets.map((p) => ({ productId: p.id, pieces: 4 })) },
];
const draft = (customerName: string) => ({
  source: "phone",
  customerName,
  phone,
  requiredDate: date,
  requiredTime: "5 pm",
  fulfilment: "delivery",
  address: "12 Demo Society, Ambawadi, Ahmedabad",
  notes: "",
  lines,
  discountPaise: 5_000,
  discountReason: "Demo discount",
});
let order = await api.post<OrderDetail>("/api/orders", draft(typed));
const act = async (action: Record<string, unknown>) => (order = await api.post<OrderDetail>(`/api/orders/${order.id}/actions`, action));
const ticks = { customer: true, items: true, quantities: true, packaging: true, condition: true, instructions: true };

const injected = await download("orders", one);
const typedRow = table(injected.book, "Orders", "Order no").rows.find((r) => r["Order no"] === order.orderNo);
check("a name starting with = stays text, not a formula", typedRow?.Customer === typed && strayFormulas(injected.book).length === 0, String(typedRow?.Customer));

order = await api.patch<OrderDetail>(`/api/orders/${order.id}`, { ...draft("Demo Customer"), revision: order.revision });
await act({ action: "confirm", reviewedWithCustomer: true, availabilityVerified: true, deliveryFeasible: true });
await act({ action: "pack", packed: true });
await act({ action: "check", checklist: { ...ticks, quantities: false }, notes: "One box short" });
await act({ action: "pack", packed: true });
await act({ action: "check", checklist: ticks });
await act({ action: "payment", method: "upi", amountPaise: 10_000, reference: "=DEMO-UPI" });
await act({ action: "payment", method: "card", amountPaise: 20_000, reference: "DEMO-CARD" });
await act({ action: "invoice" });

const after = await report(one);
consistent(after);
const moved = (pick: (r: ReportSummary) => number) => pick(after) - pick(before);
// What the items were charged: the one-off discount comes off them, not off the delivery fee.
const items = order.itemsTotalPaise - order.discountPaise;
same("  one more order", moved((r) => r.totals.orders), 1);
same("  4 more boxes", moved((r) => r.totals.boxes), 4);
same("  value includes the delivery fee", moved((r) => r.totals.valuePaise), order.totalPaise);
same("  collected", moved((r) => r.totals.collectedPaise), 30_000);
same("  outstanding", moved((r) => r.totals.outstandingPaise), order.totalPaise - 30_000);
same("  one failed check", moved((r) => r.totals.failedChecks), 1);
same("  one amended order", moved((r) => r.totals.amendedOrders), 1);
same("  category values are the items without delivery", moved((r) => sum(r.byCategory, (c) => c.valuePaise)), items);
same("  2 x 500 g + 1 kg by weight", moved((r) => sum(r.byCategory, (c) => c.weightGrams)), 2000);
same("  16 pieces in the special box", moved((r) => sum(r.byCategory, (c) => c.pieces)), 16);
same("  UPI payment counted", moved((r) => r.byPaymentMethod.find((p) => p.key === "upi")!.count), 1);

console.log("\nExports for that day");
const sales = await download("sales", one);
same("sales has six sheets", sales.book.worksheets.map((w) => w.name).join(), "Summary,Daily,Sweets,Categories,Payments,Customers");
same("sales file name", sales.file.fileName, `Hetals-sales-${date}_to_${date}.xlsx`);
const measures = Object.fromEntries(table(sales.book, "Summary", "Measure").rows.map((r) => [String(r.Measure), r["This period"]]));
same("  summary orders", number(measures.Orders), after.totals.orders);
same("  summary sales value in rupees", rupees(measures["Sales value"]), after.totals.valuePaise);
const daily = table(sales.book, "Daily", "Date");
same("  daily rows", daily.rows.length, sales.file.rows);
same("  date cell is a real date", dayOf(daily.rows[0]?.Date), date);
same("  daily total", rupees(daily.totals.Total?.["Sales value"]), after.totals.valuePaise);
same("  sweets total is items value", rupees(table(sales.book, "Sweets", "Sweet").totals.Total?.Value), sum(after.byCategory, (c) => c.valuePaise));
same("  categories rows", table(sales.book, "Categories", "Category").rows.length, after.byCategory.length);
same("  payments total", rupees(table(sales.book, "Payments", "Method").totals.Total?.Amount), after.totals.collectedPaise);
same("  customers total", rupees(table(sales.book, "Customers", "Customer").totals.Total?.["Sales value"]), after.totals.valuePaise);

const booked = await download("orders", one);
const orderTable = table(booked.book, "Orders", "Order no");
same("orders: one row per order", orderTable.rows.length, booked.file.rows);
same("orders rows = orders of every status", booked.file.rows, sum(after.byStatus, (s) => s.orders));
const mine = orderTable.rows.find((r) => r["Order no"] === order.orderNo)!;
check("  mobile is text, total is a number", mine.Mobile === phone && rupees(mine.Total) === order.totalPaise);
same("  confirmed total matches the report", rupees(orderTable.totals["Total (confirmed)"]?.Total), after.totals.valuePaise);
const view = orderTable.ws.views[0];
check("  brand header row, frozen, filtered", (orderTable.ws.getRow(orderTable.header).getCell(1).fill as ExcelJS.FillPattern).fgColor?.argb === "FFF7941D" && view?.state === "frozen" && view.ySplit === orderTable.header && Boolean(orderTable.ws.autoFilter));
check("  landscape, one page wide", orderTable.ws.pageSetup.orientation === "landscape" && orderTable.ws.pageSetup.fitToPage === true);
check("  money is shown as rupees", String(orderTable.ws.getRow(orderTable.header + 1).getCell(orderTable.headers.indexOf("Total") + 1).numFmt).includes("₹"));

const itemised = await download("items", one);
const itemTable = table(itemised.book, "Items", "Order no");
same("items: rows", itemTable.rows.length, itemised.file.rows);
same("  three lines for this order", itemTable.rows.filter((r) => r["Order no"] === order.orderNo).length, 3);
same("  confirmed value without delivery", rupees(itemTable.totals["Total (confirmed)"]?.["Net value"]), sum(after.byCategory, (c) => c.valuePaise));

const paid = await download("payments", one);
const paidTable = table(paid.book, "Payments", "Received on");
same("payments: rows", paidTable.rows.length, paid.file.rows);
same("  two payments for this order", paidTable.rows.filter((r) => r["Order no"] === order.orderNo).length, 2);
check("  reference is decrypted and stays text", paidTable.rows.some((r) => r.Reference === "=DEMO-UPI") && strayFormulas(paid.book).length === 0);
same("  confirmed total matches the report", rupees(paidTable.totals["Total (confirmed)"]?.Amount), after.totals.collectedPaise);

// The register goes by invoice date, so the invoices just raised are under today.
const billed = { from: today, to: today };
const register = await download("invoices", billed);
const invoiceTable = table(register.book, "GST register", "Invoice no");
same("invoices: rows", invoiceTable.rows.length, register.file.rows);
const bill = invoiceTable.rows.find((r) => r["Invoice no"] === order.invoice!.invoiceNo)!;
check("  taxable + GST = total", rupees(bill["Taxable value"]) + rupees(bill.GST) === order.totalPaise && rupees(bill.GST) === order.invoice!.taxPaise && bill.Status === "Valid");

const list = await download("customers", {});
const customerTable = table(list.book, "Customers", "Customer");
same("customers: rows", customerTable.rows.length, list.file.rows);
same("  file name", list.file.fileName, `Hetals-customers-${today}.xlsx`);
const me = customerTable.rows.find((r) => r.Mobile === phone);
check("  this customer with one order", number(me?.Orders) === 1 && rupees(me?.["Sales value"]) === order.totalPaise && String(me?.Address).includes("Ambawadi"));

const sheet = await api.get<ProductionSheet>("/api/kitchen", { date });
const production = await download("production", { date });
const productionTable = table(production.book, "Production", "Sweet");
same("production: a row per sweet", productionTable.rows.length, sheet.rows.length);
same("  file name", production.file.fileName, `Hetals-production-${date}.xlsx`);
same("  weight total in kg", number(productionTable.totals.Total?.["Weight to make"]), sheet.totalWeightGrams / 1000);
same("  pieces total", number(productionTable.totals.Total?.Pieces), sheet.totalPieces);
same("  special boxes block", table(production.book, "Production", "Special box").rows.length, sheet.specialBoxes.length);

console.log("\nMoney report and dashboard");
const money = await api.get<MoneyReport>("/api/reports/money", one);
const charged = money.sales;
same("  list value - discounts + delivery = net", charged.grossPaise - charged.offerDiscountPaise - charged.ownPriceDiscountPaise - charged.manualDiscountPaise + charged.deliveryFeePaise, charged.netPaise);
same("  net is the report's sales value", charged.netPaise, after.totals.valuePaise);
check("  the one-off discount is counted", charged.manualDiscountPaise >= order.discountPaise && order.discountPaise === 5_000);
same("  items add up to the sales without delivery", sum(money.items, (i) => i.valuePaise), charged.netPaise - charged.deliveryFeePaise);
same("  customers add up to the sales", sum(money.customers, (c) => c.valuePaise), charged.netPaise);
same("  due ages add up", sum(money.dues.buckets, (b) => b.amountPaise), money.dues.totalPaise);
same("  due rows add up", sum(money.dues.rows, (d) => d.duePaise), money.dues.totalPaise);
const todays = await api.get<MoneyReport>("/api/reports/money", { from: today, to: today });
same("  received by method", sum(todays.income.byMethod, (m) => m.amountPaise), todays.income.receivedPaise);
same("  received by channel", sum(todays.income.byChannel, (c) => c.amountPaise), todays.income.receivedPaise);
same("  received by day", sum(todays.income.daily, (d) => d.totalPaise), todays.income.receivedPaise);
same("  taxable + GST = total billed", todays.gst.taxablePaise + todays.gst.taxPaise, todays.gst.totalPaise);
const snapshot = await api.get<SalesSnapshot>("/api/dashboard/money", one);
same("  dashboard sales", snapshot.salesPaise, after.totals.valuePaise);
same("  dashboard discounts", snapshot.discountPaise, charged.offerDiscountPaise + charged.manualDiscountPaise);
same("  a one-day period still has a week of trend", snapshot.daily.length, 7);
same("  the trend ends on the day", snapshot.daily.at(-1)?.date, date);
same("  24 hours", snapshot.hourly.length, 24);
check("  the 5 pm order is at 17:00", (snapshot.hourly[17]?.orders ?? 0) >= 1);
same("  dues are every unpaid balance", snapshot.duePaise, money.dues.totalPaise);

console.log("\nThe new workbooks");
const collected = await download("collections", { from: today, to: today });
same("collections total is the money received", rupees(table(collected.book, "Collections", "Received on").totals["Total received"]?.Amount), todays.income.receivedPaise);
const owed = await download("dues", {});
same("dues total", rupees(table(owed.book, "Dues", "Order no").totals.Total?.["Balance due"]), money.dues.totalPaise);
same("  file name", owed.file.fileName, `Hetals-dues-${today}.xlsx`);
const reduced = table((await download("discounts", one)).book, "Discounted orders", "Order no").rows.find((r) => r["Order no"] === order.orderNo);
check("discounts lists this order with its reason and who gave it", rupees(reduced?.["One-off discount"]) === 5_000 && reduced?.Reason === "Demo discount" && Boolean(reduced?.["Given by"]));
const trail = table((await download("audit", { from: today, to: today })).book, "Audit trail", "When");
check("audit lists the downloads made above", trail.rows.some((r) => r.Section === "Exports" && r.Action === "Downloaded"));

console.log("\nCancelled and voided");
await act({ action: "cancel", reason: "Demo clean-up" });
const gone = await report(one);
same("the cancelled order is no longer a sale", gone.totals.valuePaise, before.totals.valuePaise);
const voided = table((await download("invoices", billed)).book, "GST register", "Invoice no");
const struck = voided.rows.findIndex((r) => r.Status === "VOIDED" && r["Order no"] === order.orderNo);
check("its invoice is listed as VOIDED and struck through", struck >= 0 && voided.ws.getRow(voided.header + 1 + struck).getCell(1).font?.strike === true);
same("voided invoices are not in the total", rupees(voided.totals["Total (valid)"]?.Total), sum(voided.rows.filter((r) => r.Status === "Valid"), (r) => rupees(r.Total)));
const kept = table((await download("payments", one)).book, "Payments", "Received on");
check("money on a cancelled order is still listed", rupees(kept.totals["Total received"]?.Amount) - rupees(kept.totals["Total (confirmed)"]?.Amount) >= 30_000);

console.log("\nEvery kind, a year and an empty month");
// The books of account are checked by demo-accounts.ts.
const BOOKS = ["daybook", "statement", "trialbalance", "profitloss", "balancesheet", "partydues"] as const;
type Reported = Exclude<ExportKind, (typeof BOOKS)[number]>;
const headers: Record<Reported, [string, string]> = {
  sales: ["Daily", "Date"],
  orders: ["Orders", "Order no"],
  items: ["Items", "Order no"],
  payments: ["Payments", "Received on"],
  invoices: ["GST register", "Invoice no"],
  customers: ["Customers", "Customer"],
  production: ["Production", "Sweet"],
  collections: ["Collections", "Received on"],
  dues: ["Dues", "Order no"],
  discounts: ["Discounted orders", "Order no"],
  audit: ["Audit trail", "When"],
  purchases: ["Goods received", "Date"],
  stock: ["Movement", "Item"],
  batches: ["Batches", "Batch"],
  gst: ["Sales by HSN", "Sales"],
  advance: ["Advance and pending", "Delivery date"],
  packs: ["Items", "Item"],
  creditnotes: ["Credit notes", "Note"],
  debitnotes: ["Debit notes", "Note"],
  monthly: ["Months", "Month"],
  platforms: ["Platform sales", "Date"],
};
for (const [label, range, day] of [
  ["year", wide, addDays(today, 1)],
  ["empty", { from: "2001-01-01", to: "2001-01-31" }, "2001-01-01"],
] as const) {
  for (const kind of EXPORT_KINDS.filter((k): k is Reported => !(BOOKS as readonly string[]).includes(k))) {
    const { file, book } = await download(kind, kind === "production" ? { date: day } : kind === "customers" || kind === "dues" ? {} : range);
    const read = table(book, ...headers[kind]);
    check(`${label} ${kind}: ${file.rows} rows`, read.rows.length === file.rows && strayFormulas(book).length === 0, `${read.rows.length} read`);
  }
}

console.log("\nRefusals");
await refused("start after end", () => report({ from: today, to: addDays(today, -1) }), /422/);
await refused("more than the longest period", () => report({ from: today, to: addDays(today, REPORT_MAX_DAYS) }), /422/);
check("exactly the longest period is allowed", (await report({ from: today, to: addDays(today, REPORT_MAX_DAYS - 1) })).daily.length === REPORT_MAX_DAYS);
await refused("a date that does not exist", () => report({ from: "2026-02-30", to: today }), /422/);
await refused("no dates", () => api.get("/api/exports/orders"), /422/);
await refused("production without a date", () => api.get("/api/exports/production"), /422/);
await refused("an unknown export", () => api.get("/api/exports/everything"), /404/);
await refused("signed out", () => client().get("/api/reports", wide), /401/);

console.log("\nA sales person has no reports");
const account = {
  name: "Demo Sales (reports check)",
  email: `demo-reports-${crypto.randomBytes(4).toString("hex")}@hetalshomemade.com`,
  phone: "",
  roles: ["sales"],
  isActive: true,
};
const password = crypto.randomBytes(18).toString("base64url");
const staff = await api.post<StaffUser>("/api/users", { ...account, password });
try {
  const sales = client();
  await sales.login(account.email, password);
  await refused("no report", () => sales.get("/api/reports", wide), /403/);
  for (const path of ["/api/reports/money", "/api/dashboard/money"]) await refused(`no ${path}`, () => sales.get(path, wide), /403/);
  for (const kind of ["sales", "orders", "items", "payments", "invoices", "collections", "dues", "discounts", "audit"] as const) {
    await refused(`no ${kind} export`, () => sales.get(`/api/exports/${kind}`, wide), /403/);
  }
  check("may export customers", (await sales.get<ExportFile>("/api/exports/customers")).rows > 0);
  check("may export the production sheet", Boolean((await sales.get<ExportFile>("/api/exports/production", { date })).base64));
  await sales.logout();
} finally {
  await api.patch(`/api/users/${staff.id}`, { ...account, isActive: false });
}

await api.logout();
console.log(failed ? `\n${failed} check(s) FAILED\n` : "\nAll checks passed\n");
process.exit(failed ? 1 : 0);
