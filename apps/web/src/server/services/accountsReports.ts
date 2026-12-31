/**
 * The books, read. Entries for sales, money, purchases and notes are worked out here from their own records every time,
 * so they cannot drift from them: a cancelled invoice or a reversed payment is simply not there. Vouchers and opening
 * balances are added, and every statement comes from that one list.
 *
 * Every amount with a sign is a debit when positive. Each entry adds up to nothing, so the books balance by construction;
 * only the opening balances can be out, and that difference is shown on its own line.
 */
import {
  CREDIT_NOTE,
  DEBIT_NOTE,
  ENTRY_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  PLATFORMS,
  PLATFORM_LABELS,
  VOUCHER_SOURCE_LABELS,
  VOUCHER_TYPE_LABELS,
  accountFromKey,
  accountKey,
  addDays,
  financialYearOf,
  todayIso,
  type AccountRef,
  type BalanceSheet,
  type BooksSetup,
  type DayBook,
  type DayBookEntry,
  type EntryType,
  type MoneyMethod,
  type PartyDueRow,
  type PartyDues,
  type Platform,
  type ProfitAndLoss,
  type ReportLine,
  type ReportSection,
  type Statement,
  type TrialBalance,
  type TrialBalanceRow,
} from "@hetal/core";
import { and, asc, between, eq, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { encryptId, resolveId } from "../crypto/idParam";
import { db } from "../db/client";
import { openingBalances, orders, payments, purchases, stockLots, stockMoves, supplierPayments, voucherLines, vouchers } from "../db/schema";
import { invalid, notFound } from "../http/errors";
import { nameIn, namesOf, readBooks, readChart, type BooksRecord, type Chart, type LedgerRow, type Named } from "./accounts";
import { indiaDay, parseDate } from "./reports";
import { gstReport } from "./reportsStock";
import { getSettings } from "./settings";
import { endOfDay, startOfDay } from "./util";

/** Stands for "from the first record" until a day is chosen for the books to start. */
const BEGINNING = "2000-01-01";

const fyStart = (date: string) => `${financialYearOf(date)}-04-01`;
const later = (a: string, b: string) => (a > b ? a : b);
const sumOf = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);
const chunks = <T>(list: readonly T[], size = 500): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const isPlatform = (method: string): method is Platform => (PLATFORMS as readonly string[]).includes(method);

interface Posting {
  account: string;
  paise: number;
}

export interface Entry {
  key: string;
  date: string;
  type: EntryType;
  label: string;
  number: string;
  narration: string;
  href: string;
  voucherId: string | null;
  lines: Posting[];
}

export interface Book {
  chart: Chart;
  records: BooksRecord;
  start: string;
  /** From the day the books start up to the day asked for, oldest first. */
  entries: Entry[];
  openings: Map<string, number>;
}

export const ledgerKey = (id: string) => accountKey({ kind: "ledger", id });

async function openingsByAccount(): Promise<Map<string, number>> {
  return new Map((await db().select().from(openingBalances)).map((o) => [accountKey({ kind: o.kind, id: o.partyId }), o.amountPaise]));
}

async function entriesTo(to: string, start: string, chart: Chart, records: BooksRecord): Promise<Entry[]> {
  if (to < start) return [];
  const system = (code: string) => ledgerKey(chart.system(code).id);
  const entries: Entry[] = [];
  const add = (entry: Omit<Entry, "label" | "voucherId" | "lines"> & { label?: string; voucherId?: string; lines: [account: string, paise: number][] }) => {
    const lines = entry.lines.filter(([, paise]) => paise !== 0).map(([account, paise]) => ({ account, paise }));
    if (lines.length) entries.push({ voucherId: null, ...entry, label: entry.label ?? ENTRY_TYPE_LABELS[entry.type], lines });
  };

  // The same figures the GST returns are made from, so the tax ledgers and the returns cannot disagree.
  const [report, settings, orderRows, purchaseRows] = await Promise.all([
    gstReport({ from: start, to }),
    getSettings(),
    db().select({ id: orders.id, orderNo: orders.orderNo, customerId: orders.customerId, status: orders.status }).from(orders),
    db().select({ id: purchases.id, purchaseNo: purchases.purchaseNo, supplierId: purchases.supplierId }).from(purchases),
  ]);
  const orderOf = new Map(orderRows.map((o) => [o.id, o]));
  const customerOf = (orderId: string) => accountKey({ kind: "customer", id: orderOf.get(orderId)!.customerId });
  const purchaseOf = new Map(purchaseRows.map((p) => [p.id, p]));
  const creditorOf = (purchaseId: string) => {
    const supplierId = purchaseOf.get(purchaseId)?.supplierId;
    return supplierId ? accountKey({ kind: "supplier", id: supplierId }) : system("cash_suppliers");
  };

  /* Sales, and what came back. */
  const billedOn = new Map<string, string>();
  for (const row of report.sales.rows) {
    const orderId = resolveId(row.orderRef)!;
    if (row.voidedOn || !orderOf.has(orderId)) continue;
    billedOn.set(orderId, row.date);
    const round = row.totalPaise - row.taxablePaise - row.cgstPaise - row.sgstPaise - row.igstPaise;
    add({
      key: `sale:${row.invoiceNo}`,
      date: row.date,
      type: "sale",
      number: row.invoiceNo,
      narration: `Order ${row.orderNo}`,
      href: `/orders/${row.orderRef}`,
      lines: [
        [customerOf(orderId), row.totalPaise],
        [system("sales"), -row.taxablePaise],
        [system("cgst_out"), -row.cgstPaise],
        [system("sgst_out"), -row.sgstPaise],
        [system("igst_out"), -row.igstPaise],
        [system("round_off"), -round],
      ],
    });
  }
  for (const note of report.sales.notes) {
    const orderId = resolveId(note.ref)!;
    if (!orderOf.has(orderId)) continue;
    const round = note.totalPaise - note.taxablePaise - note.cgstPaise - note.sgstPaise - note.igstPaise;
    add({
      key: `credit:${note.noteNo}`,
      date: note.date,
      type: "credit_note",
      number: note.noteNo,
      narration: `Against ${note.againstNo}`,
      href: `/orders/${note.ref}`,
      lines: [
        [customerOf(orderId), -note.totalPaise],
        [system("sales_returns"), note.taxablePaise],
        [system("cgst_out"), note.cgstPaise],
        [system("sgst_out"), note.sgstPaise],
        [system("igst_out"), note.igstPaise],
        [system("round_off"), round],
      ],
    });
  }

  /* Purchases, and what was sent back. With GST counted in the cost of stock, none of it is claimed back. */
  const inCost = settings.stockCostIncludesTax;
  for (const row of report.purchases.rows) {
    add({
      key: `purchase:${row.purchaseNo}`,
      date: row.date,
      type: "purchase",
      number: row.purchaseNo,
      narration: row.billNo ? `Bill ${row.billNo}` : "",
      href: `/purchases/${row.ref}`,
      lines: [
        [creditorOf(resolveId(row.ref)!), -row.totalPaise],
        [system("purchases"), inCost ? row.totalPaise : row.taxablePaise],
        [system("cgst_in"), inCost ? 0 : row.cgstPaise],
        [system("sgst_in"), inCost ? 0 : row.sgstPaise],
        [system("igst_in"), inCost ? 0 : row.igstPaise],
      ],
    });
  }
  for (const note of report.purchases.notes) {
    const round = note.totalPaise - note.taxablePaise - note.cgstPaise - note.sgstPaise - note.igstPaise;
    add({
      key: `debit:${note.noteNo}`,
      date: note.date,
      type: "debit_note",
      number: note.noteNo,
      narration: `Against ${note.againstNo}`,
      href: `/purchases/${note.ref}`,
      lines: [
        [creditorOf(resolveId(note.ref)!), note.totalPaise],
        [system("purchase_returns"), -(inCost ? note.totalPaise : note.taxablePaise)],
        [system("cgst_in"), inCost ? 0 : -note.cgstPaise],
        [system("sgst_in"), inCost ? 0 : -note.sgstPaise],
        [system("igst_in"), inCost ? 0 : -note.igstPaise],
        [system("round_off"), inCost ? 0 : -round],
      ],
    });
  }

  /* Money in from customers, and back to them. A credit note sits beside the payments but no money moves. */
  const since = startOfDay(start);
  const received = await db()
    .select()
    .from(payments)
    .where(and(ne(payments.method, CREDIT_NOTE), lt(payments.createdAt, endOfDay(to)), or(gte(payments.createdAt, since), gte(payments.handedInAt, since))));
  const moneyLedger = (method: string) => ledgerKey(records.methodLedgers[method as MoneyMethod] ?? records.methodLedgers.bank);
  for (const p of received) {
    const order = orderOf.get(p.orderId);
    if (!order) continue;
    // A platform keeps the money until it settles; cash and cheques taken at the door stay with whoever took them.
    const intoLedger = isPlatform(p.method) ? system(p.method) : moneyLedger(p.method);
    const atDoor = p.channel === "delivery" && (p.method === "cash" || p.method === "cheque");
    const holder = atDoor ? system("delivery_cash") : intoLedger;
    const method = PAYMENT_METHOD_LABELS[p.method as keyof typeof PAYMENT_METHOD_LABELS] ?? p.method;
    const href = `/orders/${encryptId(p.orderId)}`;
    const date = indiaDay(p.createdAt);
    if (date >= start) {
      add({
        key: `payment:${p.id}`,
        date,
        type: p.amountPaise < 0 ? "refund" : "receipt",
        number: order.orderNo,
        narration: [method, atDoor && p.collectedBy ? `collected by ${p.collectedBy}` : "", p.reference ?? ""].filter(Boolean).join(" · "),
        href,
        lines: [
          [holder, p.amountPaise],
          [customerOf(p.orderId), -p.amountPaise],
        ],
      });
    }
    if (atDoor && p.handedInAt) {
      const handed = indiaDay(p.handedInAt);
      if (handed >= start && handed <= to) {
        add({
          key: `handin:${p.id}`,
          date: handed,
          type: "hand_in",
          number: order.orderNo,
          narration: `${method} from ${p.collectedBy ?? "delivery"}`,
          href,
          lines: [
            [intoLedger, p.amountPaise],
            [holder, -p.amountPaise],
          ],
        });
      }
    }
  }

  /* What each platform keeps of a sale, on the day it was billed. A cancelled bill has none. */
  const platformOrders = [...new Set((await db().select({ orderId: payments.orderId }).from(payments).where(inArray(payments.method, [...PLATFORMS]))).map((p) => p.orderId))].filter((id) => billedOn.has(id));
  for (const some of chunks(platformOrders)) {
    for (const o of await db().select({ id: orders.id, extras: orders.extras }).from(orders).where(inArray(orders.id, some))) {
      const sale = o.extras?.platform;
      const order = orderOf.get(o.id)!;
      if (!sale || order.status === "cancelled") continue;
      add({
        key: `commission:${o.id}`,
        date: billedOn.get(o.id)!,
        type: "commission",
        number: order.orderNo,
        narration: `${PLATFORM_LABELS[sale.platform]} order ${sale.orderId} · ${sale.commissionPct}%`,
        href: `/orders/${encryptId(o.id)}`,
        lines: [
          [system(`${sale.platform}_commission`), sale.commissionPaise],
          [system(sale.platform), -sale.commissionPaise],
        ],
      });
    }
  }

  /* Money out to suppliers. */
  const paid = await db()
    .select()
    .from(supplierPayments)
    .where(and(ne(supplierPayments.method, DEBIT_NOTE), between(supplierPayments.paidOn, start, to)));
  for (const p of paid) {
    add({
      key: `supplier:${p.id}`,
      date: p.paidOn,
      type: "supplier_payment",
      // Money a supplier gave back stands here as a payment below nothing.
      ...(p.amountPaise < 0 ? { label: "Money back from supplier" } : {}),
      number: purchaseOf.get(p.purchaseId)?.purchaseNo ?? "",
      narration: [PAYMENT_METHOD_LABELS[p.method as keyof typeof PAYMENT_METHOD_LABELS] ?? p.method, p.reference ?? ""].filter(Boolean).join(" · "),
      href: `/purchases/${encryptId(p.purchaseId)}`,
      lines: [
        [creditorOf(p.purchaseId), p.amountPaise],
        [moneyLedger(p.method), -p.amountPaise],
      ],
    });
  }

  /* Vouchers. */
  const entered = await db()
    .select()
    .from(vouchers)
    .where(and(isNull(vouchers.cancelledAt), between(vouchers.date, start, to)));
  const linesOf = new Map<string, [string, number][]>();
  for (const some of chunks(entered.map((v) => v.id))) {
    for (const l of await db().select().from(voucherLines).where(inArray(voucherLines.voucherId, some)).orderBy(asc(voucherLines.position))) {
      const list = linesOf.get(l.voucherId) ?? [];
      list.push([accountKey({ kind: l.kind, id: l.partyId }), l.amountPaise]);
      linesOf.set(l.voucherId, list);
    }
  }
  for (const v of entered) {
    add({
      key: `voucher:${v.id}`,
      date: v.date,
      type: "voucher",
      label: v.source ? VOUCHER_SOURCE_LABELS[v.source] : VOUCHER_TYPE_LABELS[v.type],
      number: v.voucherNo,
      narration: [v.narration, v.reference].filter(Boolean).join(" · "),
      href: "",
      voucherId: v.id,
      lines: linesOf.get(v.id) ?? [],
    });
  }

  // By day; within a day, the sale before the money for it.
  const rank: Record<EntryType, number> = { sale: 0, purchase: 0, credit_note: 1, debit_note: 1, receipt: 2, refund: 2, hand_in: 3, commission: 3, supplier_payment: 2, voucher: 4 };
  return entries.sort((a, b) => a.date.localeCompare(b.date) || rank[a.type] - rank[b.type] || a.number.localeCompare(b.number, "en", { numeric: true }) || a.key.localeCompare(b.key));
}

export async function readBook(to: string): Promise<Book> {
  const chart = await readChart();
  const records = await readBooks(chart);
  const start = records.startsOn || BEGINNING;
  const [entries, openings] = await Promise.all([entriesTo(to, start, chart, records), openingsByAccount()]);
  return { chart, records, start, entries, openings };
}

/** What each account has come to by the last day of the book, everything counted (income and expense never reset). */
export function balancesOf(book: Book): Map<string, number> {
  const out = new Map(book.openings);
  for (const e of book.entries) for (const l of e.lines) out.set(l.account, (out.get(l.account) ?? 0) + l.paise);
  return out;
}

/** What moved on each account between two dates, both counted. */
function movements(entries: readonly Entry[], from: string, to: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) {
    if (e.date < from || e.date > to) continue;
    for (const l of e.lines) out.set(l.account, (out.get(l.account) ?? 0) + l.paise);
  }
  return out;
}

/**
 * The value of stock on hand as each of these days began, from the stock records: what is there now, less what has moved
 * since. Opening stock counts as having been there from the start, whenever it was typed in.
 */
async function stockValues(dates: string[]): Promise<number[]> {
  const earliest = dates.reduce((a, b) => (a < b ? a : b));
  // One snapshot, so what is on the shelf and the movements that explain it cannot disagree.
  const { lots, moves } = await db().transaction(
    async (tx) => ({
      lots: await tx.select({ paise: stockLots.costLeftPaise }).from(stockLots).where(eq(stockLots.open, true)),
      moves: await tx
        .select({ at: stockMoves.at, paise: stockMoves.costPaise })
        .from(stockMoves)
        .where(and(gte(stockMoves.at, startOfDay(earliest)), ne(stockMoves.reason, "opening"))),
    }),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  const now = sumOf(lots, (l) => l.paise);
  return dates.map((date) => {
    const since = startOfDay(date);
    return now - sumOf(moves, (m) => (m.at >= since ? m.paise : 0));
  });
}

const isTrading = (ledger: LedgerRow | undefined) => ledger?.nature === "income" || ledger?.nature === "expense";

function ledgerOf(chart: Chart, key: string): LedgerRow | undefined {
  const ref = accountFromKey(key);
  return ref?.kind === "ledger" ? chart.ledgers.get(ref.id) : undefined;
}

const refsIn = (keys: Iterable<string>): AccountRef[] => [...keys].flatMap((k) => accountFromKey(k) ?? []);

/* ---------------------------------------------------------------- what a request asks for */

/** `from` and `to`, of any length: a ledger can be read back to the day the books started. */
export function booksRange(query: Record<string, string>): { from: string; to: string } {
  const range = { from: parseDate(query.from, "from"), to: parseDate(query.to, "to") };
  if (range.from > range.to) throw invalid("The start date is after the end date", { to: "Choose a later date" });
  return range;
}

/** The day a balance is asked "as on": today when none is given. */
export const booksDay = (query: Record<string, string>): string => (query.on ? parseDate(query.on, "on") : todayIso());

export function accountAsked(query: Record<string, string>): AccountRef {
  const ref = accountFromKey(query.account ?? "");
  if (!ref || !resolveId(ref.id)) throw invalid("Choose an account", { account: "Choose an account" });
  return { kind: ref.kind, id: resolveId(ref.id)! };
}

/* ---------------------------------------------------------------- day book */

export async function dayBook(from: string, to: string): Promise<DayBook> {
  const book = await readBook(to);
  const entries = book.entries.filter((e) => e.date >= from);
  const names = await namesOf(refsIn(new Set(entries.flatMap((e) => e.lines.map((l) => l.account)))), book.chart);
  const rows = entries.map(
    (e): DayBookEntry => ({
      key: e.key,
      date: e.date,
      type: e.type,
      label: e.label,
      number: e.number,
      narration: e.narration,
      href: e.href,
      voucherId: e.voucherId,
      totalPaise: sumOf(e.lines, (l) => Math.max(0, l.paise)),
      // Debits first, as a voucher is written.
      lines: [...e.lines]
        .sort((a, b) => Number(a.paise < 0) - Number(b.paise < 0))
        .map((l) => {
          const account = accountFromKey(l.account)!;
          return { account, name: nameIn(names, account).name, amountPaise: l.paise };
        }),
    }),
  );
  return { from, to, entries: rows, totalPaise: sumOf(rows, (r) => r.totalPaise) };
}

/* ---------------------------------------------------------------- ledger statement, cash book, bank book */

export async function statement(account: AccountRef, from: string, to: string): Promise<Statement> {
  const book = await readBook(to);
  const key = accountKey(account);
  const ledger = account.kind === "ledger" ? book.chart.ledgers.get(account.id) : undefined;
  const touching = book.entries.filter((e) => e.lines.some((l) => l.account === key));
  const names = await namesOf([account, ...refsIn(new Set(touching.flatMap((e) => e.lines.map((l) => l.account))))], book.chart);
  const named: Named | undefined = names.get(key);
  if (!named) throw notFound("That account");

  const begin = later(from, book.start);
  // Income and expense start again each financial year; what is owned and owed carries on.
  const resetFrom = isTrading(ledger) ? later(book.start, fyStart(begin)) : book.start;
  let balance = resetFrom === book.start && to >= book.start ? (book.openings.get(key) ?? 0) : 0;
  const onKey = (e: Entry) => sumOf(e.lines, (l) => (l.account === key ? l.paise : 0));
  for (const e of touching) if (e.date >= resetFrom && e.date < begin) balance += onKey(e);
  const openingPaise = balance;

  const rows = touching
    .filter((e) => e.date >= begin && e.date <= to)
    .map((e) => {
      const mine = onKey(e);
      balance += mine;
      const others = e.lines.filter((l) => l.account !== key);
      const opposite = others.filter((l) => Math.sign(l.paise) === -Math.sign(mine));
      return {
        key: e.key,
        date: e.date,
        label: e.label,
        number: e.number,
        particulars: [...new Set((opposite.length ? opposite : others).map((l) => nameIn(names, accountFromKey(l.account)!).name))].join(", "),
        narration: e.narration,
        href: e.href,
        voucherId: e.voucherId,
        debitPaise: Math.max(0, mine),
        creditPaise: Math.max(0, -mine),
        balancePaise: balance,
      };
    });
  return {
    account,
    title: ledger?.money === "cash" ? "Cash book" : ledger?.money === "bank" ? "Bank book" : "Ledger statement",
    name: named.name,
    detail: named.detail,
    from: begin,
    to,
    openingPaise,
    rows,
    debitPaise: sumOf(rows, (r) => r.debitPaise),
    creditPaise: sumOf(rows, (r) => r.creditPaise),
    closingPaise: balance,
  };
}

/* ---------------------------------------------------------------- what every account stands at */

interface Position {
  from: string;
  /** Assets, liabilities and parties: everything since the books started. */
  standing: Map<string, number>;
  /** Income and expense since the start of this financial year. */
  current: Map<string, number>;
  /** Stock at the start of this financial year, and at the start of the books. */
  stockAtFrom: number;
  stockAtStart: number;
  stockNow: number;
  /** Profit of the years before this one, as a credit is positive. */
  earlierProfit: number;
  /** Profit of this financial year so far. */
  profit: number;
  /** What the opening balances and the opening stock are out by. */
  difference: number;
}

async function position(book: Book, on: string): Promise<Position> {
  const from = later(book.start, fyStart(on));
  // Before the books start there is nothing in them.
  if (on < book.start) return { from, standing: new Map(), current: new Map(), stockAtFrom: 0, stockAtStart: 0, stockNow: 0, earlierProfit: 0, profit: 0, difference: 0 };
  const [stockAtStart = 0, stockAtFrom = 0, stockNow = 0] = await stockValues([book.start, from, addDays(on, 1)]);
  const standing = new Map<string, number>();
  const current = new Map<string, number>();
  let earlier = 0;
  const put = (map: Map<string, number>, key: string, paise: number) => map.set(key, (map.get(key) ?? 0) + paise);
  const post = (key: string, paise: number, date: string) => {
    if (!isTrading(ledgerOf(book.chart, key))) put(standing, key, paise);
    else if (date >= from) put(current, key, paise);
    else earlier += paise;
  };
  for (const [key, paise] of book.openings) post(key, paise, book.start);
  for (const e of book.entries) for (const l of e.lines) post(l.account, l.paise, e.date);

  return {
    from,
    standing,
    current,
    stockAtFrom,
    stockAtStart,
    stockNow,
    earlierProfit: -earlier + stockAtFrom - stockAtStart,
    profit: -sumOf([...current.values()], (v) => v) + stockNow - stockAtFrom,
    difference: sumOf([...book.openings.values()], (v) => v) + stockAtStart,
  };
}

/* ---------------------------------------------------------------- trial balance */

export async function trialBalance(on: string): Promise<TrialBalance> {
  const book = await readBook(on);
  const at = await position(book, on);
  const rows: TrialBalanceRow[] = [];
  const row = (key: string, name: string, group: string, paise: number, account: AccountRef | null = null) => {
    if (paise) rows.push({ key, name, group, account, debitPaise: Math.max(0, paise), creditPaise: Math.max(0, -paise) });
  };

  for (const ledger of book.chart.ledgers.values()) {
    const key = ledgerKey(ledger.id);
    row(key, ledger.name, ledger.group, (isTrading(ledger) ? at.current : at.standing).get(key) ?? 0, { kind: "ledger", id: ledger.id });
  }
  // Parties in one line each way: the list of who owes what is its own report.
  const parties = (kind: "customer" | "supplier", sign: 1 | -1) => sumOf([...at.standing], ([key, paise]) => (key.startsWith(`${kind}:`) && Math.sign(paise) === sign ? paise : 0));
  row("customers:due", "Due from customers", "Sundry debtors", parties("customer", 1));
  row("customers:advance", "Advances from customers", "Current liabilities", parties("customer", -1));
  row("suppliers:due", "Due to suppliers", "Sundry creditors", parties("supplier", -1));
  row("suppliers:advance", "Advances to suppliers", "Current assets", parties("supplier", 1));
  row("stock:opening", "Opening stock", "Stock in hand", at.stockAtFrom);
  row("profit:earlier", "Profit and loss brought forward", "Capital", -at.earlierProfit);
  row("opening:difference", "Difference in opening balances", "Capital", -at.difference);

  return { on, from: at.from, rows, debitPaise: sumOf(rows, (r) => r.debitPaise), creditPaise: sumOf(rows, (r) => r.creditPaise) };
}

/* ---------------------------------------------------------------- profit and loss */

const section = (key: string, title: string, lines: ReportLine[]): ReportSection => ({ key, title, lines: lines.filter((l) => l.amountPaise !== 0), totalPaise: sumOf(lines, (l) => l.amountPaise) });

export async function profitAndLoss(from: string, to: string): Promise<ProfitAndLoss> {
  const book = await readBook(to);
  const begin = later(from, book.start);
  const moved = begin <= to ? movements(book.entries, begin, to) : new Map<string, number>();
  if (begin === book.start && begin <= to) for (const [key, paise] of book.openings) moved.set(key, (moved.get(key) ?? 0) + paise);
  const [openingStockPaise = 0, closingStockPaise = 0] = begin <= to ? await stockValues([begin, addDays(to, 1)]) : [];

  const of = (code: string, title: string, sign: 1 | -1) =>
    section(
      code,
      title,
      [...book.chart.ledgers.values()].filter((l) => l.section === code).map((l) => ({ key: l.id, name: l.name, amountPaise: sign * (moved.get(ledgerKey(l.id)) ?? 0) || 0, account: { kind: "ledger", id: l.id } })),
    );
  const sales = of("sales", "Sales", -1);
  const bought = of("purchases", "Purchases", 1);
  const directExpenses = of("direct_expenses", "Direct expenses", 1);
  const otherIncome = of("other_income", "Other income", -1);
  const indirectExpenses = of("indirect_expenses", "Indirect expenses", 1);
  const grossProfitPaise = sales.totalPaise + closingStockPaise - openingStockPaise - bought.totalPaise - directExpenses.totalPaise;
  return {
    from: begin,
    to,
    openingStockPaise,
    closingStockPaise,
    sales,
    purchases: bought,
    directExpenses,
    grossProfitPaise,
    otherIncome,
    indirectExpenses,
    netProfitPaise: grossProfitPaise + otherIncome.totalPaise - indirectExpenses.totalPaise,
  };
}

/* ---------------------------------------------------------------- balance sheet */

export async function balanceSheet(on: string): Promise<BalanceSheet> {
  const book = await readBook(on);
  const at = await position(book, on);
  const line = (key: string, name: string, amountPaise: number, account: AccountRef | null = null): ReportLine => ({ key, name, amountPaise, account });
  const ledgersIn = (sections: string[], sign: 1 | -1) =>
    [...book.chart.ledgers.values()].filter((l) => sections.includes(l.section) && !isTrading(l)).map((l) => line(l.id, l.name, sign * (at.standing.get(ledgerKey(l.id)) ?? 0) || 0, { kind: "ledger", id: l.id }));
  const parties = (kind: "customer" | "supplier", sign: 1 | -1) => sumOf([...at.standing], ([key, paise]) => (key.startsWith(`${kind}:`) && Math.sign(paise) === sign ? sign * paise : 0));

  const assets = [
    section("fixed_assets", "Fixed assets", ledgersIn(["fixed_assets"], 1)),
    section("money", "Cash and bank", ledgersIn(["cash_in_hand", "bank_accounts"], 1)),
    section("receivable", "Receivable", [line("customers:due", "Due from customers", parties("customer", 1)), line("suppliers:advance", "Advances to suppliers", parties("supplier", 1)), ...ledgersIn(["debtors"], 1)]),
    section("tax", "Tax credits", ledgersIn(["tax_credits"], 1)),
    section("other_assets", "Other current assets", ledgersIn(["current_assets"], 1)),
    section("stock", "Stock", [line("stock:closing", "Closing stock", at.stockNow)]),
  ];
  const liabilities = [
    section("capital", "Capital and reserves", [
      ...ledgersIn(["capital"], -1),
      line("profit:earlier", "Profit of earlier years", at.earlierProfit),
      line("profit:year", "Profit of this year", at.profit),
      line("opening:difference", "Difference in opening balances", at.difference),
    ]),
    section("loans", "Loans", ledgersIn(["loans"], -1)),
    section("payable", "Payable", [line("suppliers:due", "Due to suppliers", parties("supplier", -1)), line("customers:advance", "Advances from customers", parties("customer", -1)), ...ledgersIn(["creditors"], -1)]),
    section("duties", "Duties and taxes", ledgersIn(["duties"], -1)),
    section("other_liabilities", "Other current liabilities", ledgersIn(["current_liabilities"], -1)),
  ];
  const kept = (sections: ReportSection[]) => sections.filter((s) => s.lines.length);
  return {
    on,
    from: at.from,
    assets: kept(assets),
    liabilities: kept(liabilities),
    assetsPaise: sumOf(assets, (s) => s.totalPaise),
    liabilitiesPaise: sumOf(liabilities, (s) => s.totalPaise),
  };
}

/* ---------------------------------------------------------------- receivable and payable */

export async function partyDues(on: string): Promise<PartyDues> {
  const book = await readBook(on);
  const at = await position(book, on);
  const platforms = new Set(PLATFORMS.map((p) => ledgerKey(book.chart.system(p).id)));
  const unnamed = ledgerKey(book.chart.system("cash_suppliers").id);
  const owing = [...at.standing].filter(([key, paise]) => paise !== 0 && (key.startsWith("customer:") || key.startsWith("supplier:") || platforms.has(key) || key === unnamed));
  const names = await namesOf(refsIn(owing.map(([key]) => key)), book.chart);
  const rows = owing
    .map(([key, paise]): PartyDueRow => {
      const account = accountFromKey(key)!;
      const named = nameIn(names, account);
      return {
        account,
        name: named.name,
        detail: named.detail,
        kind: platforms.has(key) ? "platform" : key === unnamed || account.kind === "supplier" ? "supplier" : "customer",
        receivablePaise: Math.max(0, paise),
        payablePaise: Math.max(0, -paise),
      };
    })
    .sort((a, b) => b.receivablePaise + b.payablePaise - (a.receivablePaise + a.payablePaise) || a.name.localeCompare(b.name));
  return { on, rows, receivablePaise: sumOf(rows, (r) => r.receivablePaise), payablePaise: sumOf(rows, (r) => r.payablePaise) };
}

/* ---------------------------------------------------------------- set-up */

export async function getSetup(): Promise<BooksSetup> {
  const chart = await readChart();
  const records = await readBooks(chart);
  const openings = await openingsByAccount();
  const names = await namesOf(refsIn(openings.keys()), chart);
  const [openingStockPaise = 0] = await stockValues([records.startsOn || BEGINNING]);
  const { businessName, address, gstin } = await getSettings();
  return {
    business: { name: businessName, address, gstin },
    startsOn: records.startsOn,
    methodLedgers: records.methodLedgers,
    groups: chart.groups,
    ledgers: [...chart.ledgers.values()],
    openings: [...openings]
      .map(([key, amountPaise]) => {
        const account = accountFromKey(key)!;
        return { ...account, name: nameIn(names, account).name, amountPaise };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
    openingStockPaise,
    openingDifferencePaise: sumOf([...openings.values()], (v) => v) + openingStockPaise,
  };
}
