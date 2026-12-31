/**
 * Vouchers, for an accountant: every entry that did not come from a sale or a purchase, and typing one line by line. Day
 * to day nobody needs this (see Everyday.tsx).
 *
 * Built for the keyboard: type an account, Enter, the amount, Enter. The other side fills itself in; Enter on the last
 * amount adds a line while the two sides differ; Ctrl+Enter saves.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { Paperclip, Plus, Printer, X } from "lucide-react";
import { VOUCHER_TYPES, VOUCHER_TYPE_LABELS, formatMoney, todayIso, type BooksSetup, type Voucher, type VoucherType } from "@hetal/core";
import { Button, Field, IconButton, Input, Kbd, Modal, Notice, Picker, PrintSheet, SegmentedControl, StatusBadge, cn, useShortcuts } from "@hetal/ui";
import { useApp, useQuery } from "../../context";
import { FormDialog, moneyText, toPaise, useSave } from "../FormDialog";
import { plural, sumOf } from "../period";
import { ReportTable } from "../reports/ReportTable";
import { LoadError, Loading } from "../shared";
import { VoucherPaper } from "./Papers";
import { AccountPicker, PeriodPicker, amount, day, usePeriod, type Chosen } from "./common";

/* ---------------------------------------------------------------- the list */

const KEYS: Record<VoucherType, string> = { receipt: "r", payment: "p", contra: "c", journal: "j" };

export function Vouchers({ setup }: { setup: BooksSetup }) {
  const { client } = useApp();
  const period = usePeriod("vouchers", "month");
  const [entering, setEntering] = useState<VoucherType | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const query = useQuery(() => client.get<Voucher[]>("/api/accounts/vouchers", { from: period.from, to: period.to }), [period.from, period.to], ["accounts"]);

  useShortcuts(VOUCHER_TYPES.map((type) => ({ keys: KEYS[type], label: `New ${VOUCHER_TYPE_LABELS[type].toLowerCase()}`, group: "Vouchers", run: () => setEntering(type) })));

  const rows = query.data ?? [];
  const live = rows.filter((v) => !v.cancelledAt);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {VOUCHER_TYPES.map((type) => (
            <Button key={type} size="sm" variant={type === "payment" ? "primary" : "secondary"} onClick={() => setEntering(type)}>
              <Plus size={14} /> {VOUCHER_TYPE_LABELS[type]} <Kbd className="max-sm:hidden pointer-coarse:hidden">{KEYS[type].toUpperCase()}</Kbd>
            </Button>
          ))}
        </div>
        <PeriodPicker period={period} />
      </div>
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {!query.data ? (
        query.error ? null : <Loading />
      ) : (
        <ReportTable
          title="Vouchers"
          noun="voucher"
          rows={rows}
          rowKey={(v) => v.id}
          onOpen={(v) => setOpen(v.id)}
          empty="No vouchers in this period."
          columns={[
            {
              key: "no",
              header: "Voucher",
              sort: (v) => v.voucherNo,
              cell: (v) => (
                <button type="button" className="font-semibold whitespace-nowrap hover:underline" onClick={() => setOpen(v.id)}>
                  {v.voucherNo}
                </button>
              ),
            },
            { key: "date", header: "Date", sort: (v) => `${v.date}${v.createdAt}`, cell: (v) => day(v.date) },
            { key: "type", header: "Type", from: "md", sort: (v) => v.type, cell: (v) => VOUCHER_TYPE_LABELS[v.type] },
            {
              key: "lines",
              header: "Accounts",
              cell: (v) => (
                <span className="block min-w-44">
                  {v.lines.map((l, i) => (
                    <span key={i} className="block">
                      <span className="inline-block w-6 text-xs text-slate-500">{l.amountPaise > 0 ? "Dr" : "Cr"}</span>
                      {l.name}
                    </span>
                  ))}
                </span>
              ),
            },
            { key: "narration", header: "Narration", from: "lg", cell: (v) => <span className="block min-w-32 text-slate-600">{[v.narration, v.reference].filter(Boolean).join(" · ")}</span> },
            { key: "by", header: "By", from: "2xl", sort: (v) => v.createdBy, cell: (v) => <span className="whitespace-nowrap">{v.createdBy}</span> },
            {
              key: "amount",
              header: "Amount",
              numeric: true,
              sort: (v) => v.totalPaise,
              cell: (v) => (v.cancelledAt ? <StatusBadge tone="error">Cancelled</StatusBadge> : <span className="font-semibold">{formatMoney(v.totalPaise)}</span>),
              total: formatMoney(sumOf(live, (v) => v.totalPaise)),
            },
          ]}
        />
      )}
      {entering ? (
        <VoucherForm
          setup={setup}
          initial={entering}
          onClose={() => setEntering(null)}
          onSaved={(voucher) => {
            setEntering(null);
            setOpen(voucher.id);
            query.reload();
          }}
        />
      ) : null}
      {open ? <VoucherDetail id={open} business={setup.business} onClose={() => setOpen(null)} onChanged={query.reload} /> : null}
    </>
  );
}

/* ---------------------------------------------------------------- entering one */

interface Line {
  key: number;
  account: Chosen | null;
  /** The column this line is expected in: the other is skipped by Enter and Tab. */
  side: "debit" | "credit";
  debit: string;
  credit: string;
  /** An amount was typed here: it is no longer filled in to balance. */
  typed: boolean;
}

const signed = (line: Line) => toPaise(line.debit) - toPaise(line.credit);
const text = (paise: number) => (paise ? (paise / 100).toFixed(paise % 100 ? 2 : 0) : "");
const sided = (line: Line, paise: number): Line => ({ ...line, side: paise < 0 ? "credit" : paise > 0 ? "debit" : line.side, debit: text(Math.max(0, paise)), credit: text(Math.max(0, -paise)) });

/** Each kind of voucher starts with the lines it usually has, cash or bank already on its side. */
function startingLines(setup: BooksSetup, type: VoucherType): Line[] {
  const chosen = (id: string): Chosen | null => {
    const ledger = setup.ledgers.find((l) => l.id === id);
    return ledger ? { kind: "ledger", id: ledger.id, name: ledger.name, detail: ledger.group } : null;
  };
  const line = (key: number, side: Line["side"], account: Chosen | null = null): Line => ({ key, account, side, debit: "", credit: "", typed: false });
  const cash = chosen(setup.methodLedgers.cash);
  const bank = chosen(setup.methodLedgers.bank);
  if (type === "payment") return [line(1, "debit"), line(2, "credit", cash)];
  if (type === "receipt") return [line(1, "credit"), line(2, "debit", bank)];
  if (type === "contra") return [line(1, "debit", bank), line(2, "credit", cash)];
  return [line(1, "debit"), line(2, "credit")];
}

function VoucherForm({ setup, initial, onClose, onSaved }: { setup: BooksSetup; initial: VoucherType; onClose: () => void; onSaved: (voucher: Voucher) => void }) {
  const { client } = useApp();
  const form = useSave();
  const [type, setType] = useState(initial);
  const [date, setDate] = useState(todayIso);
  const [reference, setReference] = useState("");
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState(() => startingLines(setup, initial));
  /** The line just added takes the cursor. */
  const [added, setAdded] = useState<number | null>(null);
  const keys = useRef(2);

  const difference = sumOf(lines, signed);
  const debits = sumOf(lines, (l) => toPaise(l.debit));
  const used = lines.filter((l) => l.account && signed(l) !== 0);
  const unfinished = lines.some((l) => !l.account !== !signed(l));
  const moneyOnly = type === "contra";

  /** A change of amount, then the one line nobody has typed on takes what is left over. */
  const setAmount = (key: number, column: "debit" | "credit", value: string) =>
    setLines((all) => {
      const next = all.map((l): Line => (l.key === key ? { ...l, side: column, debit: column === "debit" ? moneyText(value) : "", credit: column === "credit" ? moneyText(value) : "", typed: true } : l));
      const open = next.filter((l) => !l.typed);
      if (open.length !== 1) return next;
      const rest = -sumOf(next, (l) => (l.typed ? signed(l) : 0));
      return next.map((l) => (l === open[0] ? sided(l, rest) : l));
    });

  const addLine = () => {
    const key = ++keys.current;
    setLines((all) => [...all, sided({ key, account: null, side: difference > 0 ? "credit" : "debit", debit: "", credit: "", typed: false }, -difference)]);
    setAdded(key);
  };

  const amountKeys = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (index === lines.length - 1 && difference !== 0) {
      event.preventDefault();
      addLine();
    }
  };

  const changeType = (next: VoucherType) => {
    setType(next);
    // Lines with nothing typed on them follow the kind of voucher.
    if (lines.every((l) => !l.typed)) setLines(startingLines(setup, next));
  };

  return (
    <FormDialog
      title="New voucher"
      size="lg"
      submit="Save voucher"
      busy={form.busy}
      error={form.error}
      disabled={difference !== 0 || used.length < 2 || unfinished}
      onClose={onClose}
      onSubmit={() =>
        void form.save(async () => {
          const voucher = await client.post<Voucher>("/api/accounts/vouchers", { type, date, reference, narration, lines: used.map((l) => ({ kind: l.account!.kind, id: l.account!.id, amountPaise: signed(l) })) });
          onSaved(voucher);
        }, "Voucher saved")
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SegmentedControl label="Kind of voucher" size="sm" wrap value={type} onChange={changeType} options={VOUCHER_TYPES.map((t) => ({ value: t, label: VOUCHER_TYPE_LABELS[t] }))} />
        <Field label="Date" className="w-44 max-sm:w-full">
          <Picker aria-label="Date" clearable={false} max={todayIso()} min={setup.startsOn || undefined} value={date} onChange={(next) => next && setDate(next)} />
        </Field>
      </div>

      <div>
        <div className="mb-1 flex gap-2 text-xs font-semibold text-slate-500 max-sm:hidden">
          <span className="flex-1">Account</span>
          <span className="w-32 text-right">Debit</span>
          <span className="w-32 text-right">Credit</span>
          <span className="w-8" />
        </div>
        <ul className="space-y-2">
          {lines.map((line, index) => (
            <li key={line.key} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <AccountPicker
                label={`Account on line ${index + 1}`}
                className="min-w-0 basis-full sm:basis-0 sm:flex-1"
                money={moneyOnly}
                autoFocus={index === 0 && added === null ? true : added === line.key}
                value={line.account}
                onChange={(account) => setLines((all) => all.map((l) => (l.key === line.key ? { ...l, account } : l)))}
              />
              {(["debit", "credit"] as const).map((column) => (
                <Input
                  key={column}
                  aria-label={`${column === "debit" ? "Debit" : "Credit"} on line ${index + 1}`}
                  placeholder={column === "debit" ? "Debit" : "Credit"}
                  inputMode="decimal"
                  className={cn("w-32 text-right tabular-nums max-sm:flex-1", line.side !== column && !line[column] && "bg-slate-50")}
                  tabIndex={type !== "journal" && line.side !== column && !line[column] ? -1 : undefined}
                  value={line[column]}
                  onChange={(e) => setAmount(line.key, column, e.target.value)}
                  onKeyDown={(e) => amountKeys(e, index)}
                />
              ))}
              <IconButton icon={<X size={16} />} label={`Remove line ${index + 1}`} variant="ghost" tabIndex={-1} disabled={lines.length <= 2} onClick={() => setLines((all) => all.filter((l) => l.key !== line.key))} />
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={addLine}>
            <Plus size={14} /> Add line
          </Button>
          <p className={cn("text-sm font-semibold tabular-nums", difference ? "text-status-warning-fg" : "text-slate-600")} role="status">
            {difference ? `${formatMoney(Math.abs(difference))} more ${difference > 0 ? "credit" : "debit"} needed` : `Total ${formatMoney(debits)}`}
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <Field label="Narration" htmlFor="voucher-narration">
          <Input id="voucher-narration" value={narration} maxLength={500} onChange={(e) => setNarration(e.target.value)} />
        </Field>
        <Field label="Cheque or bank reference" htmlFor="voucher-reference">
          <Input id="voucher-reference" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- one voucher */

export function VoucherDetail({ id, business, onClose, onChanged }: { id: string; business: BooksSetup["business"]; onClose: () => void; onChanged?: () => void }) {
  const { client, platform } = useApp();
  const query = useQuery(() => client.get<Voucher>(`/api/accounts/vouchers/${id}`), [id], ["accounts"]);
  const [printing, setPrinting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const v = query.data;

  return (
    <>
      <Modal
        open
        onClose={onClose}
        size="lg"
        title={v ? `${VOUCHER_TYPE_LABELS[v.type]} ${v.voucherNo}` : "Voucher"}
        footer={
          <>
            {v && !v.cancelledAt ? (
              <Button variant="ghost" className="sm:mr-auto" onClick={() => setCancelling(true)}>
                Cancel this voucher
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Button disabled={!v} onClick={() => setPrinting(true)}>
              <Printer size={16} /> Print
            </Button>
          </>
        }
      >
        {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
        {!v ? (
          query.error ? null : <Loading />
        ) : (
          <div className="space-y-3 text-sm">
            {v.cancelledAt ? (
              <Notice tone="error">
                Cancelled by {v.cancelledBy}: {v.cancelReason}
              </Notice>
            ) : null}
            <p className="text-slate-600">
              {day(v.date)} · entered by {v.createdBy} · {plural(v.lines.length, "line")}
            </p>
            <div className="table-card">
              <table className="table-quiet">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="text-right">Debit</th>
                    <th className="text-right">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {v.lines.map((l, i) => (
                    <tr key={i}>
                      <td>{l.name}</td>
                      <td className="text-right whitespace-nowrap tabular-nums">{amount(Math.max(0, l.amountPaise))}</td>
                      <td className="text-right whitespace-nowrap tabular-nums">{amount(Math.max(0, -l.amountPaise))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {v.narration ? <p>{v.narration}</p> : null}
            {v.bill && !v.bill.url ? <p className="text-slate-600">Bill: {v.bill.name}</p> : null}
            {v.bill?.url ? (
              platform.download ? (
                <Button size="sm" variant="secondary" onClick={() => platform.download!(v.bill!.url)}>
                  <Paperclip size={14} /> {v.bill.name}
                </Button>
              ) : (
                <a href={v.bill.url} download target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold underline">
                  <Paperclip size={14} /> {v.bill.name}
                </a>
              )
            ) : null}
            {v.reference ? <p className="text-slate-600">Reference: {v.reference}</p> : null}
          </div>
        )}
      </Modal>
      {cancelling && v ? (
        <CancelVoucher
          voucher={v}
          onClose={() => setCancelling(false)}
          onDone={(next) => {
            setCancelling(false);
            query.set(next);
            onChanged?.();
          }}
        />
      ) : null}
      {printing && v ? (
        <PrintSheet name={`Voucher ${v.voucherNo}`} onDone={() => setPrinting(false)}>
          <VoucherPaper voucher={v} business={business} />
        </PrintSheet>
      ) : null}
    </>
  );
}

function CancelVoucher({ voucher, onClose, onDone }: { voucher: Voucher; onClose: () => void; onDone: (voucher: Voucher) => void }) {
  const { client } = useApp();
  const form = useSave();
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={`Cancel ${voucher.voucherNo}`}
      submit="Cancel voucher"
      danger
      busy={form.busy}
      error={form.error}
      disabled={reason.trim().length < 3}
      onClose={onClose}
      onSubmit={() => void form.save(async () => onDone(await client.post<Voucher>(`/api/accounts/vouchers/${voucher.id}`, { reason })), "Voucher cancelled")}
    >
      <p className="text-sm text-slate-600">It stays on record, and leaves the books.</p>
      <Field label="Why" htmlFor="voucher-cancel" required error={form.fields.reason}>
        <Input id="voucher-cancel" autoFocus value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
