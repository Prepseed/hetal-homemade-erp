/** The books, read: day book, ledger statements, trial balance, profit and loss, balance sheet and who owes what. */
import { Fragment, useState, type ReactNode } from "react";
import { Printer } from "lucide-react";
import {
  accountKey,
  formatDay,
  formatMoney,
  todayIso,
  type BalanceSheet,
  type BooksSetup,
  type DayBook,
  type DayBookEntry,
  type PartyDueRow,
  type PartyDues,
  type ProfitAndLoss,
  type ReportSection,
  type Statement,
  type StatementRow,
  type TrialBalance,
  type TrialBalanceRow,
} from "@hetal/core";
import { Button, Combobox, Link, Notice, PrintSheet, cn, useShortcuts } from "@hetal/ui";
import { useApp, useQuery, type Query } from "../../context";
import { ExportButton } from "../ExportControls";
import { ReportTable } from "../reports/ReportTable";
import { LoadError, Loading } from "../shared";
import { StatementPaper } from "./Papers";
import { VoucherDetail } from "./Vouchers";
import { AccountPicker, AsOnPicker, PeriodPicker, amount, balance, day, useAsOn, usePeriod, type Chosen } from "./common";

/** What moves in the books besides vouchers: sales, payments, purchases, stock. */
const TOPICS = ["accounts", "orders", "purchases", "stock"] as const;

function Bar({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">{children}</div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

function Loaded<T>({ query, children }: { query: Query<T>; children: (data: T) => ReactNode }) {
  if (!query.data) return query.error ? <LoadError message={query.error} onRetry={query.reload} /> : <Loading />;
  return <>{children(query.data)}</>;
}

/** The record an entry came from: the order, the purchase, or the voucher in a box over this screen. */
function Source({ number, href, voucherId, onVoucher }: { number: string; href: string; voucherId: string | null; onVoucher: (id: string) => void }) {
  const look = "font-medium whitespace-nowrap hover:underline";
  if (voucherId) {
    return (
      <button type="button" className={look} onClick={() => onVoucher(voucherId)}>
        {number}
      </button>
    );
  }
  return (
    <Link href={href} className={look}>
      {number}
    </Link>
  );
}

/* ---------------------------------------------------------------- day book */

export function DayBookReport({ business }: { business: BooksSetup["business"] }) {
  const { client } = useApp();
  const period = usePeriod("daybook", "today");
  const [voucher, setVoucher] = useState<string | null>(null);
  const query = useQuery(() => client.get<DayBook>("/api/accounts/reports/daybook", { from: period.from, to: period.to }), [period.from, period.to], [...TOPICS]);

  return (
    <>
      <Bar actions={<ExportButton kind="daybook" group="Accounts" params={{ from: period.from, to: period.to }} />}>
        <PeriodPicker period={period} />
      </Bar>
      <Loaded query={query}>
        {(book) => (
          <ReportTable<DayBookEntry>
            title="Day book"
            noun="entry"
            rows={book.entries}
            rowKey={(e) => e.key}
            empty="Nothing happened in this period."
            columns={[
              { key: "date", header: "Date", sort: (e) => e.date, cell: (e) => day(e.date) },
              { key: "type", header: "Type", from: "md", sort: (e) => e.label, cell: (e) => <span className="whitespace-nowrap">{e.label}</span> },
              { key: "number", header: "Number", sort: (e) => e.number, cell: (e) => <Source number={e.number} href={e.href} voucherId={e.voucherId} onVoucher={setVoucher} /> },
              {
                key: "lines",
                header: "Entry",
                cell: (e) => (
                  <span className="block min-w-56 max-w-md">
                    {e.lines.map((l, i) => (
                      <span key={i} className="flex justify-between gap-3">
                        <span>
                          <span className="inline-block w-6 text-xs text-slate-500">{l.amountPaise > 0 ? "Dr" : "Cr"}</span>
                          {l.name}
                        </span>
                        <span className="whitespace-nowrap tabular-nums">{formatMoney(Math.abs(l.amountPaise))}</span>
                      </span>
                    ))}
                  </span>
                ),
              },
              { key: "narration", header: "Narration", from: "xl", cell: (e) => <span className="block min-w-32 text-slate-600">{e.narration}</span> },
              { key: "total", header: "Amount", numeric: true, from: "sm", sort: (e) => e.totalPaise, cell: (e) => formatMoney(e.totalPaise), total: formatMoney(book.totalPaise) },
            ]}
          />
        )}
      </Loaded>
      {voucher ? <VoucherDetail id={voucher} business={business} onClose={() => setVoucher(null)} /> : null}
    </>
  );
}

/* ---------------------------------------------------------------- ledger statement, cash book, bank book */

function StatementReport({ account, business, chooser }: { account: Chosen | null; business: BooksSetup["business"]; chooser: ReactNode }) {
  const { client } = useApp();
  const period = usePeriod("statement", "year");
  const [voucher, setVoucher] = useState<string | null>(null);
  const [printing, setPrinting] = useState<Statement | null>(null);
  const key = account ? accountKey(account) : "";
  const params = { account: key, from: period.from, to: period.to };
  const query = useQuery(() => (key ? client.get<Statement>("/api/accounts/reports/statement", params) : Promise.resolve(null)), [key, period.from, period.to], [...TOPICS]);

  useShortcuts([{ keys: "ctrl+p", label: "Print statement", group: "Accounts", bar: true, disabled: !query.data, run: () => setPrinting(query.data ?? null) }]);

  return (
    <>
      <Bar
        actions={
          <>
            <Button variant="secondary" disabled={!query.data} onClick={() => setPrinting(query.data ?? null)}>
              <Printer size={16} /> Print
            </Button>
            <ExportButton kind="statement" group="Accounts" params={params} disabled={!key} />
          </>
        }
      >
        {chooser}
        <PeriodPicker period={period} />
      </Bar>
      {!key ? (
        <p className="panel px-4 py-6 text-center text-sm text-slate-600">Choose a ledger, a customer or a supplier to see its account.</p>
      ) : (
        <Loaded query={query}>
          {(found) =>
            found ? (
              <>
                <dl className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
                  {(
                    [
                      ["Opening balance", balance(found.openingPaise)],
                      ["Debit", formatMoney(found.debitPaise)],
                      ["Credit", formatMoney(found.creditPaise)],
                      ["Closing balance", balance(found.closingPaise)],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="panel px-3 py-2">
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd className="font-semibold tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
                <ReportTable<StatementRow>
                  title={`${found.title}: ${found.name}`}
                  noun="entry"
                  rows={found.rows}
                  rowKey={(r) => r.key}
                  empty="Nothing on this account in this period."
                  columns={[
                    { key: "date", header: "Date", cell: (r) => day(r.date) },
                    {
                      key: "particulars",
                      header: "Particulars",
                      cell: (r) => (
                        <span className="block min-w-40">
                          {r.particulars}
                          <span className="block text-xs text-slate-500">{[r.label, r.narration].filter(Boolean).join(" · ")}</span>
                        </span>
                      ),
                    },
                    { key: "number", header: "Number", from: "sm", cell: (r) => <Source number={r.number} href={r.href} voucherId={r.voucherId} onVoucher={setVoucher} /> },
                    { key: "debit", header: "Debit", numeric: true, cell: (r) => amount(r.debitPaise), total: formatMoney(found.debitPaise) },
                    { key: "credit", header: "Credit", numeric: true, cell: (r) => amount(r.creditPaise), total: formatMoney(found.creditPaise) },
                    { key: "balance", header: "Balance", numeric: true, cell: (r) => balance(r.balancePaise), total: balance(found.closingPaise) },
                  ]}
                />
              </>
            ) : null
          }
        </Loaded>
      )}
      {voucher ? <VoucherDetail id={voucher} business={business} onClose={() => setVoucher(null)} /> : null}
      {printing ? (
        <PrintSheet name={`${printing.title} ${printing.name}`} onDone={() => setPrinting(null)}>
          <StatementPaper statement={printing} business={business} />
        </PrintSheet>
      ) : null}
    </>
  );
}

export function LedgerReport({ business, account, onChoose }: { business: BooksSetup["business"]; account: Chosen | null; onChoose: (account: Chosen) => void }) {
  return <StatementReport business={business} account={account} chooser={<AccountPicker label="Account" className="w-full sm:w-72" autoFocus={!account} value={account} onChange={onChoose} />} />;
}

/** The cash book and the bank book: the statement of a cash or a bank ledger. */
export function MoneyBook({ setup, money }: { setup: BooksSetup; money: "cash" | "bank" }) {
  const own = setup.ledgers.filter((l) => l.money === money);
  const usual = own.find((l) => l.id === setup.methodLedgers[money]) ?? own[0];
  const [chosen, setChosen] = useState(usual?.id ?? "");
  const ledger = own.find((l) => l.id === chosen) ?? usual;
  return (
    <StatementReport
      business={setup.business}
      account={ledger ? { kind: "ledger", id: ledger.id, name: ledger.name, detail: ledger.group } : null}
      chooser={own.length > 1 ? <Combobox aria-label={`Which ${money} ledger`} className="w-full sm:w-64" value={ledger?.id ?? null} options={own.map((l) => ({ value: l.id, label: l.name }))} onChange={setChosen} /> : null}
    />
  );
}

/* ---------------------------------------------------------------- trial balance */

export function TrialBalanceReport({ onOpen }: { onOpen: (account: Chosen) => void }) {
  const { client } = useApp();
  const [on, setOn] = useAsOn();
  const query = useQuery(() => client.get<TrialBalance>("/api/accounts/reports/trial-balance", { on }), [on], [...TOPICS]);
  const open = (r: TrialBalanceRow) => r.account && onOpen({ ...r.account, name: r.name, detail: r.group });

  return (
    <>
      <Bar actions={<ExportButton kind="trialbalance" group="Accounts" params={{ on }} />}>
        <AsOnPicker on={on} onChange={setOn} />
      </Bar>
      <Loaded query={query}>
        {(tb) => (
          <>
            {tb.debitPaise !== tb.creditPaise ? <Notice tone="error">The two sides differ by {formatMoney(Math.abs(tb.debitPaise - tb.creditPaise))}. Please report this.</Notice> : null}
            <p className="mb-2 text-sm text-slate-600">Income and expense are counted from {formatDay(tb.from)}.</p>
            <ReportTable<TrialBalanceRow>
              title="Trial balance"
              noun="line"
              rows={tb.rows}
              rowKey={(r) => r.key}
              onOpen={open}
              empty="Nothing in the books yet."
              columns={[
                {
                  key: "name",
                  header: "Account",
                  sort: (r) => r.name,
                  cell: (r) =>
                    r.account ? (
                      <button type="button" className="text-left font-medium hover:underline" onClick={() => open(r)}>
                        {r.name}
                      </button>
                    ) : (
                      r.name
                    ),
                },
                { key: "group", header: "Group", from: "sm", sort: (r) => r.group, cell: (r) => r.group },
                { key: "debit", header: "Debit", numeric: true, sort: (r) => r.debitPaise, cell: (r) => amount(r.debitPaise), total: formatMoney(tb.debitPaise) },
                { key: "credit", header: "Credit", numeric: true, sort: (r) => r.creditPaise, cell: (r) => amount(r.creditPaise), total: formatMoney(tb.creditPaise) },
              ]}
            />
          </>
        )}
      </Loaded>
    </>
  );
}

/* ---------------------------------------------------------------- profit and loss, balance sheet */

/** A statement down the page: parts, their accounts, and totals. */
function Ruled({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="table-card">
      <table className="table-quiet" aria-label={label}>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Total({ label, paise, strong }: { label: string; paise: number; strong?: boolean }) {
  return (
    <tr className={cn(strong ? "border-t-2 border-border bg-slate-50 font-semibold" : "font-medium")}>
      <td>{label}</td>
      <td />
      <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(paise)}</td>
    </tr>
  );
}

function Part({ part, onOpen, footed = true }: { part: ReportSection; onOpen: (account: Chosen) => void; footed?: boolean }) {
  return (
    <Fragment>
      <tr>
        <th colSpan={3} scope="rowgroup" className="text-left">
          {part.title}
        </th>
      </tr>
      {part.lines.map((l) => (
        <tr key={l.key}>
          <td className="pl-6">
            {l.account ? (
              <button type="button" className="text-left hover:underline" onClick={() => onOpen({ ...l.account!, name: l.name, detail: part.title })}>
                {l.name}
              </button>
            ) : (
              l.name
            )}
          </td>
          <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(l.amountPaise)}</td>
          <td />
        </tr>
      ))}
      {footed ? <Total label={`Total ${part.title.toLowerCase()}`} paise={part.totalPaise} /> : null}
    </Fragment>
  );
}

export function ProfitLossReport({ onOpen }: { onOpen: (account: Chosen) => void }) {
  const { client } = useApp();
  const period = usePeriod("profit", "year");
  const query = useQuery(() => client.get<ProfitAndLoss>("/api/accounts/reports/profit-loss", { from: period.from, to: period.to }), [period.from, period.to], [...TOPICS]);

  return (
    <>
      <Bar actions={<ExportButton kind="profitloss" group="Accounts" params={{ from: period.from, to: period.to }} />}>
        <PeriodPicker period={period} />
      </Bar>
      <Loaded query={query}>
        {(p) => (
          <div className="mx-auto max-w-3xl">
            <Ruled label="Profit and loss">
              <Part part={p.sales} onOpen={onOpen} />
              <Total label="Add closing stock" paise={p.closingStockPaise} />
              <Total label="Less opening stock" paise={p.openingStockPaise} />
              <Part part={p.purchases} onOpen={onOpen} />
              <Part part={p.directExpenses} onOpen={onOpen} />
              <Total strong label={p.grossProfitPaise < 0 ? "Gross loss" : "Gross profit"} paise={p.grossProfitPaise} />
              <Part part={p.otherIncome} onOpen={onOpen} />
              <Part part={p.indirectExpenses} onOpen={onOpen} />
              <Total strong label={p.netProfitPaise < 0 ? "Net loss" : "Net profit"} paise={p.netProfitPaise} />
            </Ruled>
          </div>
        )}
      </Loaded>
    </>
  );
}

export function BalanceSheetReport({ onOpen }: { onOpen: (account: Chosen) => void }) {
  const { client } = useApp();
  const [on, setOn] = useAsOn();
  const query = useQuery(() => client.get<BalanceSheet>("/api/accounts/reports/balance-sheet", { on }), [on], [...TOPICS]);

  return (
    <>
      <Bar actions={<ExportButton kind="balancesheet" group="Accounts" params={{ on }} />}>
        <AsOnPicker on={on} onChange={setOn} />
      </Bar>
      <Loaded query={query}>
        {(b) => (
          <>
            {b.assetsPaise !== b.liabilitiesPaise ? <Notice tone="error">The balance sheet is out by {formatMoney(Math.abs(b.assetsPaise - b.liabilitiesPaise))}. Please report this.</Notice> : null}
            <div className="grid items-start gap-3 lg:grid-cols-2">
              {(
                [
                  ["Liabilities", b.liabilities, b.liabilitiesPaise],
                  ["Assets", b.assets, b.assetsPaise],
                ] as const
              ).map(([title, parts, total]) => (
                <section key={title} aria-label={title}>
                  <h2 className="mb-2 text-base font-semibold">{title}</h2>
                  <Ruled label={title}>
                    {parts.map((part) => (
                      <Part key={part.key} part={part} onOpen={onOpen} />
                    ))}
                    <Total strong label={`Total ${title.toLowerCase()}`} paise={total} />
                  </Ruled>
                </section>
              ))}
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

/* ---------------------------------------------------------------- receivable and payable */

const KIND: Record<PartyDueRow["kind"], string> = { customer: "Customer", supplier: "Supplier", platform: "Platform" };

export function DuesReport({ onOpen }: { onOpen: (account: Chosen) => void }) {
  const { client } = useApp();
  const [on, setOn] = useState(todayIso);
  const query = useQuery(() => client.get<PartyDues>("/api/accounts/reports/parties", { on }), [on], [...TOPICS]);
  const open = (r: PartyDueRow) => onOpen({ ...r.account, name: r.name, detail: r.detail });

  return (
    <>
      <Bar actions={<ExportButton kind="partydues" group="Accounts" params={{ on }} />}>
        <AsOnPicker on={on} onChange={setOn} />
      </Bar>
      <Loaded query={query}>
        {(dues) => (
          <ReportTable<PartyDueRow>
            title="Receivable and payable"
            noun="party"
            rows={dues.rows}
            rowKey={(r) => accountKey(r.account)}
            onOpen={open}
            empty="Nothing is owed either way."
            columns={[
              {
                key: "name",
                header: "Name",
                sort: (r) => r.name,
                cell: (r) => (
                  <button type="button" className="text-left font-medium hover:underline" onClick={() => open(r)}>
                    {r.name}
                    <span className="block text-xs font-normal text-slate-500">{r.detail}</span>
                  </button>
                ),
              },
              { key: "kind", header: "Kind", from: "sm", sort: (r) => r.kind, cell: (r) => KIND[r.kind] },
              { key: "receivable", header: "Receivable", numeric: true, sort: (r) => r.receivablePaise, cell: (r) => amount(r.receivablePaise), total: formatMoney(dues.receivablePaise) },
              { key: "payable", header: "Payable", numeric: true, sort: (r) => r.payablePaise, cell: (r) => amount(r.payablePaise), total: formatMoney(dues.payablePaise) },
            ]}
          />
        )}
      </Loaded>
    </>
  );
}
