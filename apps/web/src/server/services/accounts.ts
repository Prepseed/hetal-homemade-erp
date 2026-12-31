/**
 * The books' own records: the chart of accounts, the day the books start, opening balances and vouchers. Everything
 * else in the books is worked out from sales, payments and purchases (see accountsReports.ts). The everyday actions
 * that post vouchers for people are in accountsEntries.ts.
 *
 * Groups and ledgers the system posts to are made the first time the books are opened, and found again by their code, so
 * they can be renamed.
 */
import {
  MONEY_METHODS,
  PAYMENT_METHOD_LABELS,
  VOUCHER_TYPE_LABELS,
  VOUCHER_SOURCE_LABELS,
  WALK_IN_PHONE,
  accountKey,
  financialYearOf,
  formatDay,
  formatMoney,
  todayIso,
  type AccountGroup,
  type AccountKind,
  type AccountNature,
  type AccountOption,
  type AccountRef,
  type FieldChange,
  type Ledger,
  type MoneyMethod,
  type Voucher,
  type VoucherSource,
  type VoucherType,
  type accountGroupSchema,
  type booksSchema,
  type ledgerSchema,
  type openingsSchema,
  type voucherSchema,
} from "@hetal/core";
import { and, asc, between, desc, eq, inArray, isNotNull, isNull, lt, min, or } from "drizzle-orm";
import type { z } from "zod";
import { db, type Executor, type Tx } from "../db/client";
import { accountGroups, books, customers, invoices, ledgers, openingBalances, payments, purchases, repeatExpenses, suppliers, voucherLines, vouchers } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, type By } from "./audit";
import { searchCustomers } from "./customers";
import { photoUrl } from "./files";
import { indiaDay } from "./reports";
import { isRealDate, isUniqueViolation, nextNumber } from "./util";

/* ---------------------------------------------------------------- the chart of accounts */

const GROUPS: [code: string, name: string, nature: AccountNature, parent: string | null][] = [
  ["capital", "Capital", "liability", null],
  ["loans", "Loans", "liability", null],
  ["current_liabilities", "Current liabilities", "liability", null],
  ["creditors", "Sundry creditors", "liability", "current_liabilities"],
  ["duties", "Duties and taxes", "liability", "current_liabilities"],
  ["fixed_assets", "Fixed assets", "asset", null],
  ["current_assets", "Current assets", "asset", null],
  ["cash_in_hand", "Cash in hand", "asset", "current_assets"],
  ["bank_accounts", "Bank accounts", "asset", "current_assets"],
  ["debtors", "Sundry debtors", "asset", "current_assets"],
  ["tax_credits", "Tax credits", "asset", "current_assets"],
  ["sales", "Sales", "income", null],
  ["other_income", "Other income", "income", null],
  ["purchases", "Purchases", "expense", null],
  ["direct_expenses", "Direct expenses", "expense", null],
  ["indirect_expenses", "Indirect expenses", "expense", null],
];

/** `automatic`: entries are worked out into it from the records. */
const LEDGERS: [code: string, name: string, group: string, automatic?: boolean][] = [
  ["cash", "Cash", "cash_in_hand", true],
  ["delivery_cash", "Cash with delivery staff", "cash_in_hand", true],
  ["bank", "Bank account", "bank_accounts", true],
  ["swiggy", "Swiggy receivable", "debtors", true],
  ["zomato", "Zomato receivable", "debtors", true],
  ["cash_suppliers", "Suppliers without a name", "creditors", true],
  ["capital", "Capital account", "capital"],
  ["sales", "Sales of goods", "sales", true],
  ["sales_returns", "Sales returns", "sales", true],
  ["purchases", "Purchases of goods", "purchases", true],
  ["purchase_returns", "Purchase returns", "purchases", true],
  ["cgst_out", "CGST on sales", "duties", true],
  ["sgst_out", "SGST on sales", "duties", true],
  ["igst_out", "IGST on sales", "duties", true],
  ["cgst_in", "CGST on purchases", "tax_credits", true],
  ["sgst_in", "SGST on purchases", "tax_credits", true],
  ["igst_in", "IGST on purchases", "tax_credits", true],
  ["tds_receivable", "TDS receivable", "tax_credits"],
  ["tcs_receivable", "TCS receivable", "tax_credits"],
  ["drawings", "Owner's drawings", "capital"],
  ["platform_charges", "Platform charges", "indirect_expenses"],
  ["gst_adjustments", "GST late fee and adjustments", "indirect_expenses"],
  ["swiggy_commission", "Swiggy commission", "indirect_expenses", true],
  ["zomato_commission", "Zomato commission", "indirect_expenses", true],
  ["round_off", "Rounding off", "indirect_expenses", true],
  ["salaries", "Salaries and wages", "indirect_expenses"],
  ["rent", "Rent", "indirect_expenses"],
  ["electricity", "Electricity", "indirect_expenses"],
  ["fuel", "Gas and fuel", "direct_expenses"],
  ["repairs", "Repairs and upkeep", "indirect_expenses"],
  ["bank_charges", "Bank charges", "indirect_expenses"],
  ["other_expenses", "Other expenses", "indirect_expenses"],
];
const AUTOMATIC = new Set(LEDGERS.filter((l) => l[3]).map((l) => l[0]));

export interface LedgerRow extends Ledger {
  code: string | null;
  /** The code of the system group it is in, itself or further up: where it shows in the statements. */
  section: string;
}

export interface Chart {
  groups: AccountGroup[];
  ledgers: Map<string, LedgerRow>;
  /** A system ledger, which always exists. */
  system(code: string): LedgerRow;
}

/** Makes whatever of the system's groups and ledgers is missing. Safe to run at the same moment twice. */
async function seed(executor: Executor): Promise<void> {
  const have = async () => new Map((await executor.select({ id: accountGroups.id, code: accountGroups.code }).from(accountGroups)).flatMap((g) => (g.code ? [[g.code, g.id] as const] : [])));
  let groups = await have();
  if (GROUPS.some(([code]) => !groups.has(code))) {
    // Parents are listed before what sits inside them.
    for (const [code, name, nature, parent] of GROUPS) {
      if (groups.has(code)) continue;
      await executor
        .insert(accountGroups)
        .values({ code, name, nature, parentId: parent ? groups.get(parent)! : null })
        .onConflictDoNothing();
      groups = await have();
    }
  }
  const made = new Set((await executor.select({ code: ledgers.code }).from(ledgers)).map((l) => l.code));
  const missing = LEDGERS.filter(([code]) => !made.has(code));
  if (missing.length)
    await executor
      .insert(ledgers)
      .values(missing.map(([code, name, group]) => ({ code, name, groupId: groups.get(group)! })))
      .onConflictDoNothing();
}

export async function readChart(executor: Executor = db()): Promise<Chart> {
  await seed(executor);
  const groupRows = await executor.select().from(accountGroups).orderBy(asc(accountGroups.createdAt));
  const groupById = new Map(groupRows.map((g) => [g.id, g]));
  const order = new Map(GROUPS.map(([code], i) => [code, i]));
  const sectionOf = (groupId: string): string => {
    for (let g = groupById.get(groupId); g; g = g.parentId ? groupById.get(g.parentId) : undefined) if (g.code) return g.code;
    return "";
  };

  const rows = (await executor.select().from(ledgers)).map((l): LedgerRow => {
    const group = groupById.get(l.groupId)!;
    const section = sectionOf(l.groupId);
    return {
      id: l.id,
      code: l.code,
      name: l.name,
      groupId: l.groupId,
      group: group.name,
      nature: group.nature,
      section,
      money: section === "cash_in_hand" ? "cash" : section === "bank_accounts" ? "bank" : null,
      isActive: l.isActive,
      system: l.code !== null,
      automatic: l.code !== null && AUTOMATIC.has(l.code),
    };
  });
  rows.sort((a, b) => (order.get(a.section) ?? 99) - (order.get(b.section) ?? 99) || a.name.localeCompare(b.name));

  const byCode = new Map(rows.flatMap((l) => (l.code ? [[l.code, l] as const] : [])));
  return {
    groups: groupRows
      .map((g) => ({ id: g.id, name: g.name, nature: g.nature, parentId: g.parentId, system: g.code !== null }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    ledgers: new Map(rows.map((l) => [l.id, l])),
    system: (code) => byCode.get(code)!,
  };
}

/* ---------------------------------------------------------------- when the books start, and where money goes */

export interface BooksRecord {
  startsOn: string;
  methodLedgers: Record<MoneyMethod, string>;
}

/**
 * Where the books start when nobody has said: 1 April of this financial year, or of an earlier one if something is
 * already on record there, so nothing is left out. Chosen once and kept, so it does not move every April.
 */
async function defaultStart(executor: Executor): Promise<string> {
  const [[paid], [bought], [billed], [entered]] = await Promise.all([
    executor.select({ at: min(payments.createdAt) }).from(payments),
    executor.select({ date: min(purchases.orderDate) }).from(purchases),
    executor.select({ at: min(invoices.createdAt) }).from(invoices),
    executor.select({ date: min(vouchers.date) }).from(vouchers),
  ]);
  const dates = [todayIso(), bought?.date, entered?.date, paid?.at ? indiaDay(paid.at) : null, billed?.at ? indiaDay(billed.at) : null];
  const earliest = dates.filter((d): d is string => Boolean(d)).sort()[0]!;
  return `${financialYearOf(earliest)}-04-01`;
}

export async function readBooks(chart: Chart, executor: Executor = db()): Promise<BooksRecord> {
  let [row] = await executor.select().from(books).where(eq(books.id, "books"));
  if (!row?.startsOn) {
    const startsOn = await defaultStart(executor);
    await executor.insert(books).values({ id: "books", startsOn }).onConflictDoNothing();
    await executor.update(books).set({ startsOn }).where(and(eq(books.id, "books"), isNull(books.startsOn)));
    [row] = await executor.select().from(books).where(eq(books.id, "books"));
  }
  const chosen = row?.methodLedgers ?? {};
  return {
    startsOn: row!.startsOn!,
    methodLedgers: Object.fromEntries(
      MONEY_METHODS.map((method) => {
        const picked = chart.ledgers.get(chosen[method] ?? "");
        return [method, picked?.money ? picked.id : chart.system(method === "cash" ? "cash" : "bank").id];
      }),
    ) as Record<MoneyMethod, string>,
  };
}

export async function saveBooks(input: z.output<typeof booksSchema>, by: By): Promise<void> {
  await db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const before = await readBooks(chart, tx);
    if (input.startsOn) {
      if (!isRealDate(input.startsOn)) throw invalid("Choose a real date", { startsOn: "Choose a real date" });
      if (input.startsOn > todayIso()) throw invalid("The books cannot start after today", { startsOn: "Not after today" });
      const [earlier] = await tx
        .select({ voucherNo: vouchers.voucherNo })
        .from(vouchers)
        .where(and(isNull(vouchers.cancelledAt), lt(vouchers.date, input.startsOn)))
        .limit(1);
      if (earlier) throw invalid(`Voucher ${earlier.voucherNo} is dated before that. Cancel it first, or start the books earlier.`, { startsOn: "There are vouchers before this date" });
    }
    const methods = { ...before.methodLedgers, ...input.methodLedgers } as Record<MoneyMethod, string>;
    for (const method of MONEY_METHODS) {
      if (!chart.ledgers.get(methods[method])?.money) throw invalid(`Choose a cash or bank ledger for ${PAYMENT_METHOD_LABELS[method]}`, { [`methodLedgers.${method}`]: "Choose a cash or bank ledger" });
    }
    const set = { startsOn: input.startsOn || null, methodLedgers: methods };
    await tx
      .insert(books)
      .values({ id: "books", ...set })
      .onConflictDoUpdate({ target: books.id, set });

    const nameOf = (id: string) => chart.ledgers.get(id)?.name ?? "";
    const changes: FieldChange[] = [];
    if (before.startsOn !== input.startsOn) changes.push({ field: "Books start", from: before.startsOn ? formatDay(before.startsOn) : "", to: input.startsOn ? formatDay(input.startsOn) : "" });
    for (const method of MONEY_METHODS) {
      if (before.methodLedgers[method] !== methods[method]) changes.push({ field: `${PAYMENT_METHOD_LABELS[method]} goes to`, from: nameOf(before.methodLedgers[method]), to: nameOf(methods[method]) });
    }
    if (changes.length) await audit(tx, by, { module: "books", label: "Accounts set-up", action: "Changed", changes });
  });
  changed("accounts");
}

/* ---------------------------------------------------------------- names */

export interface Named {
  name: string;
  detail: string;
}

const chunks = <T>(list: readonly T[], size = 500): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const customerName = (c: { name: string; companyName: string | null; kind: string; phone: string }): Named => ({
  name: (c.kind === "business" && c.companyName) || c.name,
  detail: c.phone === WALK_IN_PHONE ? "Customer" : `Customer · ${c.phone}`,
});

/** What each account is called, by `accountKey`. */
export async function namesOf(refs: readonly AccountRef[], chart: Chart, executor: Executor = db()): Promise<Map<string, Named>> {
  const out = new Map<string, Named>();
  for (const l of chart.ledgers.values()) out.set(accountKey({ kind: "ledger", id: l.id }), { name: l.name, detail: l.group });
  const ids = (kind: AccountKind) => [...new Set(refs.filter((r) => r.kind === kind).map((r) => r.id))];
  for (const some of chunks(ids("customer"))) {
    const rows = await executor
      .select({ id: customers.id, name: customers.name, companyName: customers.companyName, kind: customers.kind, phone: customers.phone })
      .from(customers)
      .where(inArray(customers.id, some));
    for (const c of rows) out.set(accountKey({ kind: "customer", id: c.id }), customerName(c));
  }
  for (const some of chunks(ids("supplier"))) {
    const rows = await executor.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, some));
    for (const s of rows) out.set(accountKey({ kind: "supplier", id: s.id }), { name: s.name, detail: "Supplier" });
  }
  return out;
}

export const nameIn = (names: Map<string, Named>, ref: AccountRef): Named => names.get(accountKey(ref)) ?? { name: "Removed account", detail: "" };

const ledgerOption = (l: LedgerRow): AccountOption => ({ kind: "ledger", id: l.id, name: l.name, detail: l.group, money: l.money });

/**
 * Accounts to choose from. With nothing typed: the ledgers. With letters or digits: ledgers, then suppliers and
 * customers that match. `money` keeps to the cash and bank ledgers.
 */
export async function searchAccounts(term: string, money: boolean): Promise<AccountOption[]> {
  const chart = await readChart();
  const needle = term.trim().toLowerCase();
  const own = [...chart.ledgers.values()].filter((l) => l.isActive && (!money || l.money) && (!needle || l.name.toLowerCase().includes(needle) || l.group.toLowerCase().includes(needle)));
  if (money || !needle) return own.map(ledgerOption);

  const [firms, buyers] = await Promise.all([db().select({ id: suppliers.id, name: suppliers.name }).from(suppliers), searchCustomers(term.trim())]);
  return [
    ...own.map(ledgerOption),
    ...firms
      .filter((s) => s.name.toLowerCase().includes(needle))
      .slice(0, 20)
      .map((s): AccountOption => ({ kind: "supplier", id: s.id, name: s.name, detail: "Supplier", money: null })),
    ...buyers.slice(0, 30).map((c): AccountOption => ({ kind: "customer", id: c.id, ...customerName({ name: c.name, companyName: c.companyName ?? null, kind: c.kind ?? "person", phone: c.phone }), money: null })),
  ];
}

/** Every account named by `refs` is really there. */
async function mustExist(refs: readonly AccountRef[], chart: Chart, tx: Tx): Promise<Map<string, Named>> {
  const names = await namesOf(refs, chart, tx);
  if (refs.some((r) => !names.has(accountKey(r)))) throw invalid("One of the accounts no longer exists. Choose it again.", { lines: "Choose the account again" });
  return names;
}

/* ---------------------------------------------------------------- ledgers and groups */

const taken = (err: unknown, what: string): never => {
  if (isUniqueViolation(err)) throw invalid(`There is already a ${what} of that name`, { name: "That name is taken" });
  throw err;
};

export async function createGroup(input: z.output<typeof accountGroupSchema>, by: By): Promise<{ id: string }> {
  const id = await db()
    .transaction(async (tx) => {
      const chart = await readChart(tx);
      const parent = chart.groups.find((g) => g.id === input.parentId);
      if (!parent) throw invalid("Choose the group it belongs under", { parentId: "Choose a group" });
      const [row] = await tx.insert(accountGroups).values({ name: input.name, nature: parent.nature, parentId: parent.id }).returning({ id: accountGroups.id });
      await audit(tx, by, { module: "books", recordId: row!.id, label: input.name, action: "Group created", changes: [{ field: "Under", from: "", to: parent.name }] });
      return row!.id;
    })
    .catch((err: unknown) => taken(err, "group"));
  changed("accounts");
  return { id };
}

export async function saveLedger(ledgerId: string | null, input: z.output<typeof ledgerSchema>, by: By): Promise<{ id: string }> {
  const id = await db()
    .transaction(async (tx) => {
      const chart = await readChart(tx);
      const group = chart.groups.find((g) => g.id === input.groupId);
      if (!group) throw invalid("Choose the group", { groupId: "Choose a group" });
      const before = ledgerId ? chart.ledgers.get(ledgerId) : null;
      if (ledgerId && !before) throw notFound("That ledger");
      if (before?.system && before.groupId !== input.groupId) throw invalid("This ledger is used by the system: its group cannot be changed", { groupId: "Cannot be changed" });
      if (before?.system && !input.isActive) throw invalid("This ledger is used by the system: it cannot be switched off", { isActive: "Cannot be switched off" });

      const set = { name: input.name, groupId: input.groupId, isActive: input.isActive };
      const [row] = before ? await tx.update(ledgers).set(set).where(eq(ledgers.id, before.id)).returning({ id: ledgers.id }) : await tx.insert(ledgers).values(set).returning({ id: ledgers.id });
      const changes: FieldChange[] = [];
      if (before?.name !== input.name) changes.push({ field: "Name", from: before?.name ?? "", to: input.name });
      if (before?.groupId !== input.groupId) changes.push({ field: "Group", from: before?.group ?? "", to: group.name });
      if (before && before.isActive !== input.isActive) changes.push({ field: "In use", from: before.isActive ? "Yes" : "No", to: input.isActive ? "Yes" : "No" });
      if (changes.length) await audit(tx, by, { module: "books", recordId: row!.id, label: input.name, action: before ? "Ledger changed" : "Ledger created", changes });
      return row!.id;
    })
    .catch((err: unknown) => taken(err, "ledger"));
  changed("accounts");
  return { id };
}

/** Only a ledger of one's own with nothing on it. Anything else is switched off instead. */
export async function deleteLedger(ledgerId: string, by: By): Promise<{ id: string }> {
  await db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const ledger = chart.ledgers.get(ledgerId);
    if (!ledger) throw notFound("That ledger");
    if (ledger.system) throw conflict("This ledger is used by the system and cannot be removed");
    const [used] = await tx.select({ id: voucherLines.id }).from(voucherLines).where(eq(voucherLines.partyId, ledgerId)).limit(1);
    const [repeating] = await tx
      .select({ id: repeatExpenses.id })
      .from(repeatExpenses)
      .where(or(eq(repeatExpenses.ledgerId, ledgerId), eq(repeatExpenses.fromLedgerId, ledgerId)))
      .limit(1);
    const [opened] = await tx.select({ id: openingBalances.id }).from(openingBalances).where(eq(openingBalances.partyId, ledgerId)).limit(1);
    const methods = Object.values((await readBooks(chart, tx)).methodLedgers);
    if (used || opened || repeating || methods.includes(ledgerId)) throw conflict("This ledger has been used. Switch it off instead.");
    await tx.delete(ledgers).where(eq(ledgers.id, ledgerId));
    await audit(tx, by, { module: "books", recordId: ledgerId, label: ledger.name, action: "Ledger removed" });
  });
  changed("accounts");
  return { id: ledgerId };
}

/* ---------------------------------------------------------------- opening balances */

const sided = (paise: number) => (paise ? `${formatMoney(Math.abs(paise))} ${paise > 0 ? "Dr" : "Cr"}` : "");

export async function saveOpenings(input: z.output<typeof openingsSchema>, by: By): Promise<{ count: number }> {
  await db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const names = await mustExist(input.openings, chart, tx);
    const existing = new Map((await tx.select().from(openingBalances)).map((o) => [accountKey({ kind: o.kind, id: o.partyId }), o]));
    const changes: FieldChange[] = [];
    for (const o of input.openings) {
      const before = existing.get(accountKey(o));
      if ((before?.amountPaise ?? 0) === o.amountPaise) continue;
      if (!o.amountPaise) await tx.delete(openingBalances).where(eq(openingBalances.id, before!.id));
      else
        await tx
          .insert(openingBalances)
          .values({ kind: o.kind, partyId: o.id, amountPaise: o.amountPaise })
          .onConflictDoUpdate({ target: [openingBalances.kind, openingBalances.partyId], set: { amountPaise: o.amountPaise } });
      changes.push({ field: nameIn(names, o).name, from: sided(before?.amountPaise ?? 0), to: sided(o.amountPaise) });
    }
    if (changes.length) await audit(tx, by, { module: "books", label: "Opening balances", action: "Changed", changes });
  });
  changed("accounts");
  return { count: input.openings.length };
}

/* ---------------------------------------------------------------- vouchers */

const PREFIX: Record<VoucherType, string> = { receipt: "RV", payment: "PV", contra: "CV", journal: "JV" };

async function read(rows: (typeof vouchers.$inferSelect)[], executor: Executor = db()): Promise<Voucher[]> {
  if (!rows.length) return [];
  const lines: (typeof voucherLines.$inferSelect)[] = [];
  for (const some of chunks(rows.map((r) => r.id))) lines.push(...(await executor.select().from(voucherLines).where(inArray(voucherLines.voucherId, some)).orderBy(asc(voucherLines.position))));
  const chart = await readChart(executor);
  const names = await namesOf(
    lines.map((l) => ({ kind: l.kind, id: l.partyId })),
    chart,
    executor,
  );
  const byVoucher = new Map<string, Voucher["lines"]>();
  for (const l of lines) {
    const account = { kind: l.kind, id: l.partyId };
    const list = byVoucher.get(l.voucherId) ?? [];
    list.push({ account, name: nameIn(names, account).name, amountPaise: l.amountPaise });
    byVoucher.set(l.voucherId, list);
  }
  const bills = new Map(await Promise.all(rows.filter((r) => r.bill).map(async (r) => [r.id, { name: r.bill!.name, url: (await photoUrl(r.bill!.key)) ?? "" }] as const)));
  return rows.map((r) => ({
    id: r.id,
    voucherNo: r.voucherNo,
    type: r.type,
    date: r.date,
    reference: r.reference,
    narration: r.narration,
    totalPaise: r.totalPaise,
    lines: byVoucher.get(r.id) ?? [],
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelledBy: r.cancelledBy ?? "",
    cancelReason: r.cancelReason ?? "",
    source: r.source,
    bill: bills.get(r.id) ?? null,
  }));
}

export async function listVouchers(from: string, to: string): Promise<Voucher[]> {
  return read(await db().select().from(vouchers).where(between(vouchers.date, from, to)).orderBy(desc(vouchers.date), desc(vouchers.createdAt)));
}

export async function getVoucher(id: string): Promise<Voucher> {
  const [voucher] = await read(await db().select().from(vouchers).where(eq(vouchers.id, id)));
  if (!voucher) throw notFound("That voucher");
  return voucher;
}

export interface Posted {
  type: VoucherType;
  date: string;
  narration: string;
  reference?: string;
  lines: { kind: AccountKind; id: string; amountPaise: number }[];
  source?: VoucherSource;
  period?: string;
  repeatId?: string;
  bill?: { key: string; name: string; contentType: string; size: number } | null;
}

/** Writes one voucher, whoever asked for it: it must balance, move money the way its kind does, and fall in the books. */
export async function postVoucher(tx: Tx, chart: Chart, voucher: Posted, by: By): Promise<string> {
  const { startsOn } = await readBooks(chart, tx);
  const { date, type } = voucher;
  if (!isRealDate(date)) throw invalid("Choose a real date", { date: "Choose a real date" });
  if (date > todayIso()) throw invalid("It cannot be dated after today", { date: "Not after today" });
  if (date < startsOn) throw invalid(`The books start on ${formatDay(startsOn)}`, { date: "Before the books start" });

  const lines = voucher.lines.filter((l) => l.amountPaise !== 0);
  if (lines.length < 2 || lines.reduce((sum, l) => sum + l.amountPaise, 0) !== 0) throw invalid("The debits and the credits are not equal", { lines: "Check the amounts" });
  const names = await mustExist(lines, chart, tx);
  const money = (l: (typeof lines)[number]) => l.kind === "ledger" && !!chart.ledgers.get(l.id)?.money;
  const off = lines.find((l) => l.kind === "ledger" && !chart.ledgers.get(l.id)!.isActive);
  if (off) throw invalid(`${nameIn(names, off).name} is switched off`, { lines: "Choose a ledger in use" });
  if (type === "receipt" && !lines.some((l) => money(l) && l.amountPaise > 0)) throw invalid("A receipt puts money into a cash or bank ledger: debit one", { lines: "Debit cash or bank" });
  if (type === "payment" && !lines.some((l) => money(l) && l.amountPaise < 0)) throw invalid("A payment takes money out of a cash or bank ledger: credit one", { lines: "Credit cash or bank" });
  if (type === "contra" && !lines.every(money)) throw invalid("A contra moves money between cash and bank ledgers only", { lines: "Cash and bank only" });

  const totalPaise = lines.reduce((sum, l) => sum + Math.max(0, l.amountPaise), 0);
  const voucherNo = `${PREFIX[type]}-${String(await nextNumber(tx, `voucher_${type}`, 1)).padStart(5, "0")}`;
  const reference = voucher.reference ?? "";
  const [row] = await tx
    .insert(vouchers)
    .values({ voucherNo, type, date, reference, narration: voucher.narration, totalPaise, createdBy: by.name, source: voucher.source, period: voucher.period, repeatId: voucher.repeatId, bill: voucher.bill })
    .returning({ id: vouchers.id });
  await tx.insert(voucherLines).values(lines.map((l, position) => ({ voucherId: row!.id, position, kind: l.kind, partyId: l.id, amountPaise: l.amountPaise })));
  await audit(tx, by, {
    module: "books",
    recordId: row!.id,
    label: voucherNo,
    action: `${voucher.source ? VOUCHER_SOURCE_LABELS[voucher.source] : VOUCHER_TYPE_LABELS[type]} entered`,
    changes: [
      { field: "Date", from: "", to: formatDay(date) },
      ...lines.map((l) => ({ field: nameIn(names, l).name, from: "", to: sided(l.amountPaise) })),
      ...(voucher.narration ? [{ field: "Narration", from: "", to: voucher.narration }] : []),
    ],
  });
  return row!.id;
}

export async function createVoucher(input: z.output<typeof voucherSchema>, by: By): Promise<Voucher> {
  const id = await db().transaction(async (tx) => postVoucher(tx, await readChart(tx), input, by));
  changed("accounts");
  return getVoucher(id);
}

/** The latest everyday entries, to look over or cancel. */
export async function recentEntries(limit: number): Promise<Voucher[]> {
  return read(await db().select().from(vouchers).where(isNotNull(vouchers.source)).orderBy(desc(vouchers.createdAt)).limit(limit));
}

export async function cancelVoucher(id: string, reason: string, by: By): Promise<Voucher> {
  await db().transaction(async (tx) => {
    const [row] = await tx.select().from(vouchers).where(eq(vouchers.id, id)).for("update");
    if (!row) throw notFound("That voucher");
    if (row.cancelledAt) throw conflict("This voucher is already cancelled");
    await tx.update(vouchers).set({ cancelledAt: new Date(), cancelledBy: by.name, cancelReason: reason }).where(eq(vouchers.id, id));
    await audit(tx, by, { module: "books", recordId: id, label: row.voucherNo, action: "Cancelled", changes: [{ field: "Reason", from: "", to: reason }] });
  });
  changed("accounts");
  return getVoucher(id);
}
