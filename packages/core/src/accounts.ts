/**
 * The books of account. Sales, receipts, credit notes, purchases and supplier payments are never typed again: their
 * ledger entries are worked out from the records themselves each time a report is read. Only what has no other source
 * is kept: the ledgers, the vouchers, and the balances the books started with.
 *
 * Nobody has to know debit from credit: an expense, a cash deposit, a platform's payout, GST paid and the rest are said
 * in those words (`entrySchema`) and posted as vouchers by the server. Vouchers typed line by line are for an accountant.
 *
 * Every amount with a sign is a debit when positive and a credit when negative.
 */
import { z } from "zod";
import { PLATFORMS, SHOP_PAYMENT_METHODS, type Platform } from "./constants";
import { SUPPLIER_PAYMENT_METHODS } from "./purchasing";
import { isoDate } from "./schemas";

export const ACCOUNT_NATURES = ["asset", "liability", "income", "expense"] as const;
export type AccountNature = (typeof ACCOUNT_NATURES)[number];

export const VOUCHER_TYPES = ["receipt", "payment", "contra", "journal"] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];
export const VOUCHER_TYPE_LABELS: Record<VoucherType, string> = { receipt: "Receipt", payment: "Payment", contra: "Contra", journal: "Journal" };

/** A voucher line, an opening balance and a statement are each against one of these. */
export const ACCOUNT_KINDS = ["ledger", "customer", "supplier"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export interface AccountRef {
  kind: AccountKind;
  id: string;
}

export const accountKey = (a: AccountRef): string => `${a.kind}:${a.id}`;
export function accountFromKey(key: string): AccountRef | null {
  const [kind, id] = key.split(":");
  return id && (ACCOUNT_KINDS as readonly string[]).includes(kind!) ? { kind: kind as AccountKind, id } : null;
}

/** An account to choose: on a voucher line, a statement or an opening balance. */
export interface AccountOption extends AccountRef {
  name: string;
  /** The group of a ledger, else "Customer" or "Supplier" with something to tell them apart. */
  detail: string;
  /** Set for the ledgers money is kept in. */
  money: "cash" | "bank" | null;
}

export interface AccountGroup {
  id: string;
  name: string;
  nature: AccountNature;
  parentId: string | null;
  /** Made by the system: cannot be removed. */
  system: boolean;
}

export interface Ledger {
  id: string;
  name: string;
  groupId: string;
  group: string;
  nature: AccountNature;
  money: "cash" | "bank" | null;
  isActive: boolean;
  system: boolean;
  /** Entries are worked out into it from sales, purchases and payments. */
  automatic: boolean;
}

export interface OpeningBalance extends AccountRef {
  name: string;
  amountPaise: number;
}

/** The ways of paying that can be pointed at a ledger of the owner's choosing. A platform's money is always owed by it. */
export const MONEY_METHODS = SHOP_PAYMENT_METHODS;
export type MoneyMethod = (typeof MONEY_METHODS)[number];

/** `GET /api/accounts` (permission `accounts`). */
export interface BooksSetup {
  /** For the head of a printed voucher or statement. */
  business: { name: string; address: string; gstin: string };
  /** The first day of the books; "" until one is chosen, when everything on record is counted. */
  startsOn: string;
  methodLedgers: Record<MoneyMethod, string>;
  groups: AccountGroup[];
  ledgers: Ledger[];
  openings: OpeningBalance[];
  /** Stock on hand when the books started, from the stock records. */
  openingStockPaise: number;
  /** What the opening balances and opening stock are out by: nil when the books were opened complete. */
  openingDifferencePaise: number;
}

export interface VoucherLine {
  account: AccountRef;
  name: string;
  amountPaise: number;
}

export interface Voucher {
  id: string;
  voucherNo: string;
  type: VoucherType;
  date: string;
  /** Cheque number, bank reference, settlement id. */
  reference: string;
  narration: string;
  totalPaise: number;
  lines: VoucherLine[];
  createdBy: string;
  createdAt: string;
  cancelledAt: string | null;
  cancelledBy: string;
  cancelReason: string;
  /** Which everyday action posted it; null when it was typed line by line. */
  source: VoucherSource | null;
  /** The bill or receipt kept with it, as a signed link good for an hour. */
  bill: { name: string; url: string } | null;
}

export const VOUCHER_SOURCES = ["expense", "repeat", "money", "deposit", "payout", "gst", "dues"] as const;
export type VoucherSource = (typeof VOUCHER_SOURCES)[number];
export const VOUCHER_SOURCE_LABELS: Record<VoucherSource, string> = {
  expense: "Expense",
  repeat: "Repeating expense",
  money: "Money in or out",
  deposit: "Cash and bank",
  payout: "Platform payout",
  gst: "GST paid",
  dues: "Old balance",
};

export const ENTRY_TYPES = ["sale", "credit_note", "receipt", "refund", "hand_in", "commission", "purchase", "debit_note", "supplier_payment", "voucher"] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];
export const ENTRY_TYPE_LABELS: Record<EntryType, string> = {
  sale: "Sales",
  credit_note: "Credit note",
  receipt: "Money received",
  refund: "Money given back",
  hand_in: "Cash handed in",
  commission: "Platform commission",
  purchase: "Purchase",
  debit_note: "Debit note",
  supplier_payment: "Paid to supplier",
  voucher: "Voucher",
};

export interface DayBookEntry {
  key: string;
  date: string;
  type: EntryType;
  /** "Sales", "Journal" and the like. */
  label: string;
  number: string;
  narration: string;
  /** The screen of the record the entry comes from; "" for a voucher. */
  href: string;
  voucherId: string | null;
  totalPaise: number;
  lines: VoucherLine[];
}

export interface DayBook {
  from: string;
  to: string;
  entries: DayBookEntry[];
  totalPaise: number;
}

export interface StatementRow {
  key: string;
  date: string;
  label: string;
  number: string;
  /** The other side of the entry. */
  particulars: string;
  narration: string;
  href: string;
  voucherId: string | null;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number;
}

export interface Statement {
  account: AccountRef;
  title: "Cash book" | "Bank book" | "Ledger statement";
  name: string;
  detail: string;
  from: string;
  to: string;
  openingPaise: number;
  rows: StatementRow[];
  debitPaise: number;
  creditPaise: number;
  closingPaise: number;
}

export interface TrialBalanceRow {
  key: string;
  name: string;
  group: string;
  account: AccountRef | null;
  debitPaise: number;
  creditPaise: number;
}

export interface TrialBalance {
  on: string;
  /** Income and expense are counted from here: the start of the financial year, or of the books if later. */
  from: string;
  rows: TrialBalanceRow[];
  debitPaise: number;
  creditPaise: number;
}

export interface ReportLine {
  key: string;
  name: string;
  amountPaise: number;
  account: AccountRef | null;
}

export interface ReportSection {
  key: string;
  title: string;
  lines: ReportLine[];
  totalPaise: number;
}

export interface ProfitAndLoss {
  from: string;
  to: string;
  openingStockPaise: number;
  closingStockPaise: number;
  sales: ReportSection;
  purchases: ReportSection;
  directExpenses: ReportSection;
  grossProfitPaise: number;
  otherIncome: ReportSection;
  indirectExpenses: ReportSection;
  netProfitPaise: number;
}

export interface BalanceSheet {
  on: string;
  from: string;
  assets: ReportSection[];
  liabilities: ReportSection[];
  assetsPaise: number;
  liabilitiesPaise: number;
}

export interface PartyDueRow {
  account: AccountRef;
  name: string;
  detail: string;
  kind: "customer" | "platform" | "supplier";
  receivablePaise: number;
  payablePaise: number;
}

export interface PartyDues {
  on: string;
  rows: PartyDueRow[];
  receivablePaise: number;
  payablePaise: number;
}

export const ACCOUNT_REPORTS = ["daybook", "statement", "trial-balance", "profit-loss", "balance-sheet", "parties"] as const;
export type AccountReport = (typeof ACCOUNT_REPORTS)[number];

/* ---------------------------------------------------------------- request bodies */

/** A hundred crore rupees: beyond it a figure is a typing mistake. */
const MOST = 100_000_000_000;
const signed = z.number().int().min(-MOST, "That amount is too large").max(MOST, "That amount is too large");
const account = { kind: z.enum(ACCOUNT_KINDS), id: z.uuid() };
const words = (max: number) => z.string().trim().max(max).default("");

export const voucherSchema = z
  .object({
    type: z.enum(VOUCHER_TYPES),
    date: isoDate,
    reference: words(80),
    narration: words(500),
    lines: z
      .array(z.object({ ...account, amountPaise: signed.refine((v) => v !== 0, "Enter the amount") }))
      .min(2, "A voucher needs a debit and a credit")
      .max(100),
  })
  .refine((v) => v.lines.reduce((sum, l) => sum + l.amountPaise, 0) === 0, { message: "The debits and the credits are not equal", path: ["lines"] });

export const voucherCancelSchema = z.object({ reason: z.string().trim().min(3, "Say why it is cancelled").max(300) });

export const ledgerSchema = z.object({
  name: z.string().trim().min(2, "Enter the name").max(80),
  groupId: z.uuid("Choose the group"),
  isActive: z.boolean().default(true),
});

export const accountGroupSchema = z.object({
  name: z.string().trim().min(2, "Enter the name").max(80),
  /** The group it sits inside, which decides whether it is an asset, a liability, income or expense. */
  parentId: z.uuid("Choose the group it belongs under"),
});

export const booksSchema = z.object({
  startsOn: z.union([z.literal(""), isoDate]),
  methodLedgers: z.partialRecord(z.enum(MONEY_METHODS), z.uuid()),
});

export const openingsSchema = z.object({
  /** Nil takes the balance off. */
  openings: z.array(z.object({ ...account, amountPaise: signed })).min(1).max(1000),
});

/* ---------------------------------------------------------------- GST paid to the government */

export interface TaxHeads {
  cgst: number;
  sgst: number;
  igst: number;
}

export const taxTotal = (t: TaxHeads): number => t.cgst + t.sgst + t.igst;

/** "November 2026" for "2026-11". */
export const monthName = (period: string): string => new Date(`${period}-01T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Input credit set against what is owed, in the order the GST law allows: IGST credit first (on IGST, then CGST, then
 * SGST); CGST credit on CGST then IGST; SGST credit on SGST then IGST. CGST and SGST credit never cross. What is left
 * owing is paid in money, and what is left of the credit is carried forward.
 */
export function gstSetOff(owed: TaxHeads, credit: TaxHeads): { used: TaxHeads; cash: TaxHeads } {
  const cash = { ...owed };
  const left = { ...credit };
  const used: TaxHeads = { cgst: 0, sgst: 0, igst: 0 };
  const order: [from: keyof TaxHeads, against: keyof TaxHeads][] = [["igst", "igst"], ["igst", "cgst"], ["igst", "sgst"], ["cgst", "cgst"], ["cgst", "igst"], ["sgst", "sgst"], ["sgst", "igst"]];
  for (const [from, against] of order) {
    const take = Math.min(left[from], cash[against]);
    left[from] -= take;
    cash[against] -= take;
    used[from] += take;
  }
  return { used, cash };
}

/** What is to be paid for everything up to the end of a month, earlier months not yet paid included. */
export interface GstDue {
  /** "2026-11". */
  period: string;
  upTo: string;
  /** A payment has been entered for this month or a later one. */
  paid: boolean;
  owed: TaxHeads;
  credit: TaxHeads;
  used: TaxHeads;
  cash: TaxHeads;
  cashPaise: number;
  creditLeftPaise: number;
}

/* ---------------------------------------------------------------- the everyday screen */

/** `GET /api/accounts/quick` (permission `accounts`): what the everyday actions are filled in from. */
export interface QuickBooks {
  today: string;
  startsOn: string;
  /** Cash and bank, with what is in each. */
  money: { id: string; name: string; money: "cash" | "bank"; balancePaise: number }[];
  cashId: string;
  bankId: string;
  /** Names already in use, to choose from. A new name makes its own account. */
  heads: { expense: string[]; asset: string[]; income: string[]; loan: string[]; advance: string[] };
  platforms: { platform: Platform; owedPaise: number }[];
  /** The last full month. */
  gst: GstDue;
  /** What is still open of the balances the books started with. Positive: they owe the shop. */
  oldDues: { kind: "customer" | "supplier"; id: string; name: string; amountPaise: number }[];
  /** Money a supplier holds after goods were sent back. */
  supplierCredits: { supplierId: string | null; purchaseId: string | null; name: string; amountPaise: number }[];
  /** Cancelled orders whose money has not been given back. */
  customerRefunds: { orderRef: string; orderNo: string; name: string; amountPaise: number }[];
  repeats: RepeatExpense[];
  /** The latest everyday entries, newest first, to look over or cancel. */
  recent: Voucher[];
}

export interface RepeatExpense {
  id: string;
  head: string;
  amountPaise: number;
  paidFromId: string;
  paidFrom: string;
  /** Day of the month; a shorter month books it on its last day. */
  day: number;
  nextDate: string;
  note: string;
  isActive: boolean;
}

/* ---------------------------------------------------------------- everyday request bodies */

const amount = z.number().int().positive("Enter the amount").max(MOST, "That amount is too large");
const part = z.number().int().min(0).max(MOST, "That amount is too large").default(0);
const moneyAccount = z.uuid("Choose cash or a bank account");
const headName = z.string().trim().min(2, "Say what it was for").max(80);

export const MONEY_MOVES = ["owner_in", "owner_out", "loan_in", "loan_out", "advance_out", "advance_in", "income"] as const;
export type MoneyMove = (typeof MONEY_MOVES)[number];
export const MONEY_MOVE_LABELS: Record<MoneyMove, string> = {
  owner_in: "Owner put money in",
  owner_out: "Owner took money out",
  loan_in: "Loan received",
  loan_out: "Loan repaid",
  advance_out: "Advance or deposit given",
  advance_in: "Advance or deposit returned",
  income: "Other money received",
};
/** The moves that bring money in. */
export const MONEY_COMES_IN: readonly MoneyMove[] = ["owner_in", "loan_in", "advance_in", "income"];
/** The account a move is kept under by name: whose loan or advance, or what the money was. */
export const MOVE_NAMED: Partial<Record<MoneyMove, "loan" | "advance" | "income">> = { loan_in: "loan", loan_out: "loan", advance_out: "advance", advance_in: "advance", income: "income" };

export const entrySchema = z.discriminatedUnion("entry", [
  z.object({
    entry: z.literal("expense"),
    head: headName,
    /** Something the business keeps, like a machine or furniture, rather than an expense of the month. */
    kept: z.boolean().default(false),
    amountPaise: amount,
    paidFrom: moneyAccount,
    date: isoDate,
    note: words(500),
    /** The sealed note of an uploaded bill. */
    upload: z.string().min(1).max(2000).optional(),
  }),
  z
    .object({ entry: z.literal("money"), move: z.enum(MONEY_MOVES), amountPaise: amount, account: moneyAccount, date: isoDate, head: words(80), note: words(500) })
    .refine((v) => !MOVE_NAMED[v.move] || v.head.length >= 2, { message: "Say who or what it was", path: ["head"] }),
  z.object({ entry: z.literal("deposit"), direction: z.enum(["to_bank", "from_bank"]).default("to_bank"), amountPaise: amount, date: isoDate, bank: z.uuid().optional() }),
  z
    .object({ entry: z.literal("payout"), platform: z.enum(PLATFORMS), date: isoDate, into: moneyAccount, receivedPaise: part, tdsPaise: part, tcsPaise: part, otherPaise: part, reference: words(80) })
    .refine((v) => v.receivedPaise + v.tdsPaise + v.tcsPaise + v.otherPaise > 0, { message: "Enter what reached the bank", path: ["receivedPaise"] }),
  z.object({ entry: z.literal("gst"), period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose the month"), date: isoDate, from: moneyAccount, paidPaise: part, reference: words(80) }),
  z.object({ entry: z.literal("dues"), kind: z.enum(["customer", "supplier"]), id: z.uuid(), amountPaise: amount, account: moneyAccount, date: isoDate, reference: words(80) }),
  z.object({ entry: z.literal("supplier_refund"), supplierId: z.uuid().nullable(), purchaseId: z.uuid().nullable(), amountPaise: amount, method: z.enum(SUPPLIER_PAYMENT_METHODS), date: isoDate, reference: words(80) }),
]);
export type EntryInput = z.input<typeof entrySchema>;

export const repeatSchema = z.object({
  head: headName,
  amountPaise: amount,
  paidFrom: moneyAccount,
  day: z.number().int().min(1, "Choose a day from 1 to 31").max(31, "Choose a day from 1 to 31"),
  note: words(200),
});
