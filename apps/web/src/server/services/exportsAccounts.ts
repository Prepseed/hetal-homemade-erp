/** Workbooks of the books of account: day book, ledger statement, trial balance, profit and loss, balance sheet, dues. */
import { formatDay, type DayBookEntry, type PartyDueRow, type ReportSection, type StatementRow, type TrialBalanceRow, type VoucherLine } from "@hetal/core";
import { accountAsked, balanceSheet, booksDay, booksRange, dayBook, partyDues, profitAndLoss, statement, trialBalance } from "./accountsReports";
import { generated, limited, tableSheet, type Built, type Column, type Doc } from "./exportSheet";

const period = (from: string, to: string) => `${formatDay(from)} to ${formatDay(to)}`;

export async function dayBookBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { from, to } = booksRange(query);
  const { entries } = await dayBook(from, to);
  const rows = limited(entries.flatMap((entry) => entry.lines.map((line) => ({ entry, line }))));
  tableSheet<{ entry: DayBookEntry; line: VoucherLine }>(
    book,
    "Day book",
    [business, `Day book · ${period(from, to)}`, generated()],
    [
      { header: "Date", width: 13, kind: "date", value: (r) => r.entry.date },
      { header: "Type", width: 20, value: (r) => r.entry.label },
      { header: "Number", width: 18, value: (r) => r.entry.number },
      { header: "Account", width: 32, value: (r) => r.line.name },
      { header: "Debit", width: 16, kind: "money", value: (r) => (r.line.amountPaise > 0 ? r.line.amountPaise : null), sum: true },
      { header: "Credit", width: 16, kind: "money", value: (r) => (r.line.amountPaise < 0 ? -r.line.amountPaise : null), sum: true },
      { header: "Narration", width: 40, value: (r) => r.entry.narration },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );
  return { suffix: `${from}_to_${to}`, rows: rows.length };
}

/** A ledger, a customer or a supplier. For a cash or bank ledger this is the cash book or the bank book. */
export async function statementBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const { from, to } = booksRange(query);
  const found = await statement(accountAsked(query), from, to);
  const rows = limited(found.rows);
  type Line = Pick<StatementRow, "date" | "label" | "number" | "particulars" | "narration" | "balancePaise"> & { debit: number | null; credit: number | null };
  const opening: Line = { date: found.from, label: "", number: "", particulars: "Opening balance", narration: "", debit: null, credit: null, balancePaise: found.openingPaise };
  tableSheet<Line>(
    book,
    found.title,
    [business, `${found.title}: ${found.name} · ${period(found.from, found.to)}`, `${found.detail}. ${generated()}`],
    [
      { header: "Date", width: 13, kind: "date", value: (r) => r.date },
      { header: "Type", width: 20, value: (r) => r.label },
      { header: "Number", width: 18, value: (r) => r.number },
      { header: "Particulars", width: 34, value: (r) => r.particulars },
      { header: "Narration", width: 36, value: (r) => r.narration },
      { header: "Debit", width: 16, kind: "money", value: (r) => r.debit, sum: true },
      { header: "Credit", width: 16, kind: "money", value: (r) => r.credit, sum: true },
      { header: "Balance", width: 17, kind: "money", value: (r) => Math.abs(r.balancePaise) },
      { header: "Dr/Cr", width: 7, value: (r) => (r.balancePaise > 0 ? "Dr" : r.balancePaise < 0 ? "Cr" : "") },
    ],
    [opening, ...rows.map((r): Line => ({ ...r, debit: r.debitPaise || null, credit: r.creditPaise || null }))],
    { totals: [{ label: "Total" }] },
  );
  return { suffix: `${found.name.replace(/[^\p{L}\p{N}]+/gu, "-")}-${found.from}_to_${to}`, rows: rows.length };
}

export async function trialBalanceBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const on = booksDay(query);
  const found = await trialBalance(on);
  const rows = limited(found.rows);
  tableSheet<TrialBalanceRow>(
    book,
    "Trial balance",
    [business, `Trial balance as on ${formatDay(on)}`, `Income and expense since ${formatDay(found.from)}. ${generated()}`],
    [
      { header: "Account", width: 40, value: (r) => r.name },
      { header: "Group", width: 24, value: (r) => r.group },
      { header: "Debit", width: 18, kind: "money", value: (r) => r.debitPaise || null, sum: true },
      { header: "Credit", width: 18, kind: "money", value: (r) => r.creditPaise || null, sum: true },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );
  return { suffix: on, rows: rows.length };
}

/** A statement laid out down the page: each part, its accounts, and what they come to. */
interface Ruled {
  particulars: string;
  amountPaise: number | null;
  totalPaise: number | null;
  strong?: boolean;
}

const heading = (particulars: string): Ruled => ({ particulars, amountPaise: null, totalPaise: null, strong: true });
const total = (particulars: string, totalPaise: number): Ruled => ({ particulars, amountPaise: null, totalPaise, strong: true });
const part = (s: ReportSection): Ruled[] => [heading(s.title), ...s.lines.map((l) => ({ particulars: `    ${l.name}`, amountPaise: l.amountPaise, totalPaise: null })), total(`Total ${s.title.toLowerCase()}`, s.totalPaise)];

function ruledSheet(doc: Doc, name: string, lines: string[], rows: Ruled[]): void {
  const columns: Column<Ruled>[] = [
    { header: "Particulars", width: 46, value: (r) => r.particulars },
    { header: "Amount", width: 18, kind: "money", value: (r) => r.amountPaise },
    { header: "Total", width: 18, kind: "money", value: (r) => r.totalPaise },
  ];
  tableSheet<Ruled>(doc.book, name, [doc.business, ...lines], columns, rows, { font: (r) => (r.strong ? { bold: true } : undefined) });
}

export async function profitLossBook(doc: Doc, query: Record<string, string>): Promise<Built> {
  const { from, to } = booksRange(query);
  const p = await profitAndLoss(from, to);
  const rows: Ruled[] = [
    ...part(p.sales),
    total("Add closing stock", p.closingStockPaise),
    total("Less opening stock", p.openingStockPaise),
    ...part(p.purchases),
    ...part(p.directExpenses),
    total(p.grossProfitPaise < 0 ? "Gross loss" : "Gross profit", p.grossProfitPaise),
    ...part(p.otherIncome),
    ...part(p.indirectExpenses),
    total(p.netProfitPaise < 0 ? "Net loss" : "Net profit", p.netProfitPaise),
  ];
  ruledSheet(doc, "Profit and loss", [`Profit and loss · ${period(p.from, to)}`, generated()], rows);
  return { suffix: `${p.from}_to_${to}`, rows: rows.length };
}

export async function balanceSheetBook(doc: Doc, query: Record<string, string>): Promise<Built> {
  const on = booksDay(query);
  const b = await balanceSheet(on);
  const rows: Ruled[] = [heading("LIABILITIES"), ...b.liabilities.flatMap(part), total("Total liabilities", b.liabilitiesPaise), heading(""), heading("ASSETS"), ...b.assets.flatMap(part), total("Total assets", b.assetsPaise)];
  ruledSheet(doc, "Balance sheet", [`Balance sheet as on ${formatDay(on)}`, generated()], rows);
  return { suffix: on, rows: rows.length };
}

const PARTY: Record<PartyDueRow["kind"], string> = { customer: "Customer", supplier: "Supplier", platform: "Platform" };

export async function partyDuesBook({ book, business }: Doc, query: Record<string, string>): Promise<Built> {
  const on = booksDay(query);
  const found = await partyDues(on);
  const rows = limited(found.rows);
  tableSheet<PartyDueRow>(
    book,
    "Receivable and payable",
    [business, `Receivable and payable as on ${formatDay(on)}`, generated()],
    [
      { header: "Name", width: 34, value: (r) => r.name },
      { header: "Kind", width: 12, value: (r) => PARTY[r.kind] },
      { header: "Details", width: 28, value: (r) => r.detail },
      { header: "Receivable", width: 18, kind: "money", value: (r) => r.receivablePaise || null, sum: true },
      { header: "Payable", width: 18, kind: "money", value: (r) => r.payablePaise || null, sum: true },
    ],
    rows,
    { totals: [{ label: "Total" }] },
  );
  return { suffix: on, rows: rows.length };
}
