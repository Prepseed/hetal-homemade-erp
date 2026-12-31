/**
 * The books of account, checked against a RUNNING server through the same encrypted API client the apps use: that every
 * statement balances, that the ledgers agree with the GST return, the collections and what customers owe, and that each
 * everyday action posts itself and keeps them balanced. It makes entries (most are cancelled again) and books two orders
 * to cancel, so it refuses anything but a local server.
 *
 *   yarn db:local   (one terminal)     yarn dev   (another)     yarn exec tsx scripts/demo-accounts.ts
 */
import "dotenv/config";
import crypto from "node:crypto";
import {
  MONEY_MOVES,
  MONEY_MOVE_LABELS,
  MOVE_NAMED,
  PLATFORMS,
  addDays,
  taxTotal,
  todayIso,
  type BalanceSheet,
  type BooksSetup,
  type Catalogue,
  type Collections,
  type CustomerDetail,
  type DayBook,
  type EntryInput,
  type ExportFile,
  type ExportKind,
  type GstReport,
  type OrderDetail,
  type PartyDues,
  type ProfitAndLoss,
  type QuickBooks,
  type Settings,
  type StaffUser,
  type Statement,
  type SupplierDetail,
  type TrialBalance,
  type Voucher,
} from "@hetal/core";
import { ApiError, createApiClient, type ApiClient, type Params, type SessionStore } from "@hetal/core/client";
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

const sum = <T>(list: readonly T[], pick: (item: T) => number) => list.reduce((total, item) => total + pick(item), 0);

await signInToLocal(api);
const today = todayIso();
const setup = await api.get<BooksSetup>("/api/accounts");
const from = setup.startsOn || addDays(today, -89);
const range = { from, to: today };

const report = <T>(name: string, params: Params) => api.get<T>(`/api/accounts/reports/${name}`, params);
const trial = (on = today) => report<TrialBalance>("trial-balance", { on });
const ledger = (name: string) => {
  const found = setup.ledgers.find((l) => l.name === name);
  if (!found) throw new Error(`No ledger called "${name}": run this on the sample data, where none has been renamed`);
  return found;
};
const statementOf = (kind: string, id: string, period: Params = range) => report<Statement>("statement", { account: `${kind}:${id}`, ...period });

/* ---------------------------------------------------------------- everything balances */

console.log("\nThe statements balance");
const dates = [today, addDays(today, -1), addDays(today, -30), from, addDays(from, -1)];
for (const on of dates) {
  const tb = await trial(on);
  same(`  trial balance on ${on}: debits equal credits`, tb.debitPaise, tb.creditPaise);
  const bs = await report<BalanceSheet>("balance-sheet", { on });
  same(`  balance sheet on ${on}: assets equal liabilities`, bs.assetsPaise, bs.liabilitiesPaise);
}
const day = await report<DayBook>("daybook", range);
check(
  `  each of ${day.entries.length} day book entries adds up to nothing`,
  day.entries.every((e) => sum(e.lines, (l) => l.amountPaise) === 0),
);
const year = await report<ProfitAndLoss>("profit-loss", range);
same(
  "  profit is sales, less what they cost, less expenses",
  year.netProfitPaise,
  year.sales.totalPaise + year.closingStockPaise - year.openingStockPaise - year.purchases.totalPaise - year.directExpenses.totalPaise + year.otherIncome.totalPaise - year.indirectExpenses.totalPaise,
);

/* ---------------------------------------------------------------- against the GST return */

console.log("\nThe tax ledgers agree with the GST return");
const gst = await api.get<GstReport>("/api/reports/gst", range);
const settings = await api.get<Settings>("/api/settings");
const billed = gst.sales.rows.filter((r) => !r.voidedOn);
const movement = async (name: string) => {
  const found = await statementOf("ledger", ledger(name).id);
  return { debit: found.debitPaise, credit: found.creditPaise };
};
// Paying GST moves these ledgers too, and is not part of the return: it is taken back out before comparing.
const gstPaid = (await api.get<Voucher[]>("/api/accounts/vouchers", range)).filter((v) => v.source === "gst" && !v.cancelledAt);
const settled = (name: string) => sum(gstPaid, (v) => sum(v.lines.filter((l) => l.account.id === ledger(name).id), (l) => l.amountPaise));
const sales = await movement("Sales of goods");
same("  sales credited = taxable value of the invoices", sales.credit - sales.debit, sum(billed, (r) => r.taxablePaise));
const returned = await movement("Sales returns");
same("  returns debited = taxable value of the credit notes", returned.debit - returned.credit, sum(gst.sales.notes, (n) => n.taxablePaise));
for (const [head, key] of [["CGST", "cgstPaise"], ["SGST", "sgstPaise"], ["IGST", "igstPaise"]] as const) {
  const out = await movement(`${head} on sales`);
  same(`  ${head} on sales`, out.credit - out.debit + settled(`${head} on sales`), sum(billed, (r) => r[key]) - sum(gst.sales.notes, (n) => n[key]));
  const into = await movement(`${head} on purchases`);
  same(`  ${head} on purchases`, into.debit - into.credit - settled(`${head} on purchases`), settings.stockCostIncludesTax ? 0 : sum(gst.purchases.rows, (r) => r[key]) - sum(gst.purchases.notes, (n) => n[key]));
}

/* ---------------------------------------------------------------- against collections and dues */

console.log("\nThe money agrees with collections, and balances with what is owed");
const platformLedgers = new Set(setup.ledgers.filter((l) => l.name === "Swiggy receivable" || l.name === "Zomato receivable").map((l) => l.id));
const collected = await api.get<Collections>("/api/collections", range);
const counter = day.entries.filter((e) => (e.type === "receipt" || e.type === "refund") && !e.lines.some((l) => platformLedgers.has(l.account.id)));
same(
  "  money received in the books = collections",
  sum(counter, (e) => sum(e.lines.filter((l) => l.account.kind === "ledger"), (l) => l.amountPaise)),
  sum(
    collected.received.filter((r) => !(PLATFORMS as readonly string[]).includes(r.method)),
    (r) => r.amountPaise,
  ),
);

const cash = await statementOf("ledger", setup.methodLedgers.cash);
const cashRow = (await trial()).rows.find((r) => r.account?.id === setup.methodLedgers.cash);
same("  cash book closes where the trial balance has it", cash.closingPaise, (cashRow?.debitPaise ?? 0) - (cashRow?.creditPaise ?? 0));

const parties = await report<PartyDues>("parties", { on: today });
const tbNow = await trial();
const rowOf = (key: string) => tbNow.rows.find((r) => r.key === key);
same("  receivable from customers", sum(parties.rows.filter((r) => r.kind === "customer"), (r) => r.receivablePaise), rowOf("customers:due")?.debitPaise ?? 0);

// A customer whose every order is billed, with nothing returned, cancelled or typed against them, owes the books what
// they owe the shop.
const billedOrders = new Set(billed.map((r) => r.orderNo));
const apart = new Set([
  ...setup.openings.filter((o) => o.kind === "customer").map((o) => o.id),
  ...day.entries.filter((e) => e.type === "voucher" || e.type === "credit_note").flatMap((e) => e.lines.map((l) => l.account.id)),
]);
let compared = 0;
for (const row of parties.rows.filter((r) => r.kind === "customer" && !apart.has(r.account.id))) {
  if (compared >= 5) break;
  const found = await api.get<CustomerDetail>(`/api/customers/${row.account.id}`);
  const whole =
    found.orders.length < 50 &&
    // Nothing paid over the price of an order.
    found.totals.paidPaise <= found.totals.valuePaise - found.totals.duePaise &&
    found.orders.every((o) => o.status === "confirmed" && o.date >= addDays(from, 30) && (billedOrders.has(o.orderNo) || !o.amountPaise));
  if (!whole) continue;
  compared++;
  same(`  customer ${compared}: the ledger agrees with what is due`, row.receivablePaise - row.payablePaise, found.totals.duePaise);
}
check(`  compared ${compared} customers`, compared > 0, "none had every order billed");

/* ---------------------------------------------------------------- vouchers */

console.log("\nVouchers");
const rent = { kind: "ledger", id: ledger("Rent").id };
const till = { kind: "ledger", id: setup.methodLedgers.cash };
const rentOf = (tb: TrialBalance) => tb.rows.find((r) => r.account?.id === rent.id)?.debitPaise ?? 0;
const voucher = (type: string, lines: [account: { kind: string; id: string }, amountPaise: number][], date = today) =>
  api.post<Voucher>("/api/accounts/vouchers", { type, date, narration: "Demo check", lines: lines.map(([account, amountPaise]) => ({ ...account, amountPaise })) });

await refused("debits and credits differ", () => voucher("journal", [[rent, 100_00], [till, -90_00]]), /422/);
await refused("one line only", () => voucher("journal", [[rent, 100_00]]), /422/);
await refused("a payment with no cash or bank going out", () => voucher("payment", [[till, 100_00], [rent, -100_00]]), /422/);
await refused("a receipt with nothing coming in", () => voucher("receipt", [[rent, 100_00], [till, -100_00]]), /422/);
await refused("a contra with an expense in it", () => voucher("contra", [[rent, 100_00], [till, -100_00]]), /422/);
await refused("dated tomorrow", () => voucher("payment", [[rent, 100_00], [till, -100_00]], addDays(today, 1)), /422/);

const before = rentOf(await trial());
const entered = await voucher("payment", [[rent, 1_234_00], [till, -1_234_00]]);
check(`  entered ${entered.voucherNo}`, entered.totalPaise === 1_234_00 && entered.lines.length === 2);
same("  it shows in the expense", rentOf(await trial()) - before, 1_234_00);
await api.post(`/api/accounts/vouchers/${entered.id}`, { reason: "Demo check" });
same("  cancelled, it is out of the books", rentOf(await trial()), before);
check("  and still on record", (await api.get<Voucher[]>("/api/accounts/vouchers", { from: today, to: today })).some((v) => v.id === entered.id && v.cancelledAt));
await refused("cancelled twice", () => api.post(`/api/accounts/vouchers/${entered.id}`, { reason: "Demo check" }), /409/);

/* ---------------------------------------------------------------- everyday actions post themselves */

console.log("\nEveryday entries post themselves");
const quick = () => api.get<QuickBooks>("/api/accounts/quick");
const enter = async (entry: EntryInput) => (await api.post<{ voucher: Voucher | null }>("/api/accounts/entries", entry)).voucher!;
const cancel = (v: Voucher) => api.post(`/api/accounts/vouchers/${v.id}`, { reason: "Demo check" });
async function balanced(label: string): Promise<void> {
  const tb = await trial();
  const bs = await report<BalanceSheet>("balance-sheet", { on: today });
  check(`  ${label}: the books still balance`, tb.debitPaise === tb.creditPaise && bs.assetsPaise === bs.liabilitiesPaise, `${tb.debitPaise}/${tb.creditPaise}, ${bs.assetsPaise}/${bs.liabilitiesPaise}`);
}
const start = await quick();
const { cashId, bankId } = start;
check("  the books have a start date without being set up", Boolean(start.startsOn));
const inHand = async (id: string) => (await quick()).money.find((m) => m.id === id)!.balancePaise;

const cashBefore = await inHand(cashId);
const spent = await enter({ entry: "expense", head: "Demo check expense", amountPaise: 500_00, paidFrom: cashId, date: today });
same("  an expense comes out of cash", cashBefore - (await inHand(cashId)), 500_00);
check("  a new head makes its own account", (await quick()).heads.expense.includes("Demo check expense"));
await balanced("expense");
await cancel(spent);
same("  cancelled, the cash is back", await inHand(cashId), cashBefore);
await refused("a head the books keep themselves", () => enter({ entry: "expense", head: "Sales of goods", amountPaise: 100, paidFrom: cashId, date: today }), /422/);

const bankBefore = await inHand(bankId);
const taken = await enter({ entry: "deposit", amountPaise: 1_000_00, date: today });
check("  cash taken to the bank moves it", (await inHand(cashId)) === cashBefore - 1_000_00 && (await inHand(bankId)) === bankBefore + 1_000_00);
await balanced("deposit");
await cancel(taken);

for (const move of MONEY_MOVES) {
  const moved = await enter({ entry: "money", move, head: MOVE_NAMED[move] ? `Demo check ${MOVE_NAMED[move]}` : "", amountPaise: 2_000_00, account: bankId, date: today });
  await balanced(MONEY_MOVE_LABELS[move]);
  await cancel(moved);
}

const owing = start.platforms.find((p) => p.owedPaise >= 100_00);
if (owing) {
  const owed = async () => (await quick()).platforms.find((p) => p.platform === owing.platform)!.owedPaise;
  const payout = (receivedPaise: number, tdsPaise = 0) => enter({ entry: "payout", platform: owing.platform, date: today, into: bankId, receivedPaise, tdsPaise });
  const made = await payout(90_00, 10_00);
  same("  a payout and its TDS come off what the platform owes", owing.owedPaise - (await owed()), 100_00);
  await balanced("payout");
  await cancel(made);
  same("  cancelled, it is owed again", await owed(), owing.owedPaise);
  await refused("far more than is owed", () => payout(owing.owedPaise * 2), /422/);
} else console.log("  --   no platform owes anything: payout not checked");

if (!start.gst.paid && taxTotal(start.gst.owed) > 0) {
  const payGst = () => enter({ entry: "gst", period: start.gst.period, date: today, from: bankId, paidPaise: start.gst.cashPaise });
  const made = await payGst();
  const after = await quick();
  check("  GST paid: the month is settled", after.gst.paid && taxTotal(after.gst.owed) === 0, `${taxTotal(after.gst.owed)} still owing`);
  await refused("the same month twice", payGst, /409/);
  await balanced("GST");
  await cancel(made);
  same("  cancelled, it is due again", (await quick()).gst.cashPaise, start.gst.cashPaise);
} else console.log("  --   no GST due: paying it not checked");

const old = start.oldDues.find((d) => Math.abs(d.amountPaise) >= 100_00);
if (old) {
  const left = async () => (await quick()).oldDues.find((d) => d.id === old.id)?.amountPaise ?? 0;
  const settle = (amountPaise: number) => enter({ entry: "dues", kind: old.kind, id: old.id, amountPaise, account: bankId, date: today });
  const made = await settle(100_00);
  same("  an old balance comes down by what was settled", Math.abs(await left()), Math.abs(old.amountPaise) - 100_00);
  await balanced("old balance");
  await cancel(made);
  await refused("more than is left of it", () => settle(Math.abs(old.amountPaise) + 1), /422/);
} else console.log("  --   no old balance: settling one not checked");

const held = start.supplierCredits.find((c) => c.supplierId && c.amountPaise >= 100);
if (held) {
  await api.post("/api/accounts/entries", { entry: "supplier_refund", supplierId: held.supplierId, purchaseId: null, amountPaise: 100, method: "bank", date: today });
  same("  a supplier's money back comes off what they hold", (await quick()).supplierCredits.find((c) => c.supplierId === held.supplierId)?.amountPaise ?? 0, held.amountPaise - 100);
  await balanced("supplier money back");
  const back = (await api.get<SupplierDetail>(`/api/suppliers/${held.supplierId}`)).payments.find((p) => p.amountPaise === -100);
  if (back) await api.post(`/api/purchases/${back.purchaseRef}/actions`, { action: "unpay", paymentId: back.id });
} else console.log("  --   no supplier holds money: taking it back not checked");

console.log("\nRepeating expenses");
const note = `Demo repeat ${crypto.randomBytes(3).toString("hex")}`;
const monthly = { head: "Demo check internet", amountPaise: 999_00, paidFrom: bankId, day: Number(today.slice(8)), note };
const booked = async () => (await api.get<Voucher[]>("/api/accounts/vouchers", { from: today, to: today })).filter((v) => v.narration === note && !v.cancelledAt);
const repeat = await api.post<{ id: string }>("/api/accounts/repeats", monthly);
same("  due today: entered at once", (await booked()).length, 1);
await api.patch(`/api/accounts/repeats/${repeat.id}`, monthly);
same("  saved again: not entered twice", (await booked()).length, 1);
await cancel((await booked())[0]!);
await api.patch(`/api/accounts/repeats/${repeat.id}`, { ...monthly, amountPaise: 1_099_00 });
same("  cancelled: not entered again", (await booked()).length, 0);
await balanced("repeating expense");
await api.delete(`/api/accounts/repeats/${repeat.id}`);
check("  stopped: gone from the list", !(await quick()).repeats.some((r) => r.id === repeat.id));

console.log("\nMoney given back on a cancelled order");
const sweet = (await api.get<Catalogue>("/api/catalogue")).products.find((p) => p.isActive && p.price500Paise !== null)!;
const act = (order: { id: string }, body: Record<string, unknown>) => api.post<OrderDetail>(`/api/orders/${order.id}/actions`, body);
const phone = `90000${crypto.randomInt(10_000, 99_999)}`;
async function paidOrder(): Promise<OrderDetail> {
  const lines = [{ id: crypto.randomUUID(), kind: "single", productId: sweet.id, packGrams: 500, boxes: 1 }];
  let order = await api.post<OrderDetail>("/api/orders", { source: "phone", customerName: "Demo Books Customer", phone, requiredDate: addDays(today, 10), requiredTime: "17:00", fulfilment: "pickup", address: "", notes: "", lines });
  order = await act(order, { action: "confirm", reviewedWithCustomer: true, availabilityVerified: true });
  order = await act(order, { action: "pack", packed: true });
  order = await act(order, { action: "check", checklist: { customer: true, items: true, quantities: true, packaging: true, condition: true, instructions: true } });
  return act(order, { action: "payment", method: "upi", amountPaise: order.totalPaise });
}
const waiting = async (orderNo: string) => (await quick()).customerRefunds.find((r) => r.orderNo === orderNo)?.amountPaise ?? 0;
const moneyOn = async (orderNo: string) => (await report<DayBook>("daybook", { from: today, to: today })).entries.filter((e) => e.number === orderNo);

const atOnce = await act(await paidOrder(), { action: "cancel", reason: "Demo check", refundMethod: "upi" });
const both = await moneyOn(atOnce.orderNo);
check("  given back with the cancellation: received and returned, both in the books", both.length === 2 && atOnce.paidPaise === 0 && both.some((e) => e.type === "refund"), `${both.length} entries`);

const later = await act(await paidOrder(), { action: "cancel", reason: "Demo check" });
same("  not yet given back: waiting on the everyday screen", await waiting(later.orderNo), later.paidPaise);
await refused("more than is held", () => act(later, { action: "refund", method: "upi", amountPaise: later.paidPaise + 1 }), /422/);
await act(later, { action: "refund", method: "upi", amountPaise: later.paidPaise });
same("  given back: nothing waiting", await waiting(later.orderNo), 0);
await balanced("refunds");

/* ---------------------------------------------------------------- Excel */

console.log("\nExports");
async function download(kind: ExportKind, params: Params) {
  const file = await api.get<ExportFile>(`/api/exports/${kind}`, params);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(file.base64, "base64") as unknown as Parameters<typeof book.xlsx.load>[0]);
  return { file, book };
}
const EXPORTS: [ExportKind, Params][] = [
  ["daybook", range],
  ["statement", { account: `ledger:${setup.methodLedgers.cash}`, ...range }],
  ["statement", { account: `ledger:${setup.methodLedgers.bank}`, ...range }],
  ["trialbalance", { on: today }],
  ["profitloss", range],
  ["balancesheet", { on: today }],
  ["partydues", { on: today }],
];
for (const [kind, params] of EXPORTS) {
  const { file, book } = await download(kind, params);
  check(`  ${file.fileName}: ${file.rows} rows`, book.worksheets.length === 1 && file.rows > 0);
}
await refused("a statement with no account", () => api.get("/api/exports/statement", range), /422/);

/* ---------------------------------------------------------------- who may see them */

console.log("\nA sales person has no accounts");
const account = { name: "Demo Sales (accounts check)", email: `demo-accounts-${crypto.randomBytes(4).toString("hex")}@hetalshomemade.com`, phone: "", roles: ["sales"], isActive: true };
const password = crypto.randomBytes(18).toString("base64url");
const staff = await api.post<StaffUser>("/api/users", { ...account, password });
try {
  const seller = client();
  await seller.login(account.email, password);
  await refused("no set-up", () => seller.get("/api/accounts"), /403/);
  await refused("no balance sheet", () => seller.get("/api/accounts/reports/balance-sheet"), /403/);
  await refused("no export", () => seller.get("/api/exports/trialbalance"), /403/);
  await refused("no everyday screen", () => seller.get("/api/accounts/quick"), /403/);
  await refused("no entries", () => seller.post("/api/accounts/entries", { entry: "deposit", amountPaise: 100, date: today }), /403/);
  await seller.logout();
} finally {
  await api.patch(`/api/users/${staff.id}`, { ...account, isActive: false });
}

await api.logout();
console.log(failed ? `\n${failed} check(s) FAILED\n` : "\nAll checks passed\n");
process.exit(failed ? 1 : 0);
