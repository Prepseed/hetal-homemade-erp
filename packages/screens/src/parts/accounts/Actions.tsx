/**
 * The everyday actions: each asks only what a person knows (what it was for, how much, from where) and the server writes
 * the entry. No debits or credits here.
 */
import { useState, type ReactNode } from "react";
import {
  FILE_ACCEPT,
  FILE_MAX_BYTES,
  MONEY_COMES_IN,
  MONEY_MOVES,
  MONEY_MOVE_LABELS,
  MOVE_NAMED,
  PLATFORMS,
  PLATFORM_LABELS,
  SUPPLIER_PAYMENT_METHODS,
  SUPPLIER_PAYMENT_METHOD_LABELS,
  addDays,
  fileTypeOf,
  formatMoney,
  monthName,
  taxTotal,
  todayIso,
  type EntryInput,
  type FileUpload,
  type GstDue,
  type MoneyMove,
  type Platform,
  type QuickBooks,
  type RepeatExpense,
  type SupplierPaymentMethod,
} from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Checkbox, Combobox, Field, FileDrop, Input, Modal, Notice, Picker, SegmentedControl } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../../context";
import { FormDialog, moneyText, toPaise, useSave } from "../FormDialog";
import { LoadError, Loading } from "../shared";
import { sendToStorage } from "../upload";

interface Props {
  quick: QuickBooks;
  onClose: () => void;
}

/** One entry, sent once; the dialog closes when it is in the books. */
function useEntry(onClose: () => void) {
  const { client } = useApp();
  const form = useSave();
  const send = (body: EntryInput, done: string) =>
    void form.save(async () => {
      await client.post("/api/accounts/entries", body);
      onClose();
    }, done);
  return { ...form, send };
}

const rupees = (paise: number) => (paise ? (paise / 100).toFixed(paise % 100 ? 2 : 0) : "");

function Money({ id, label, value, onChange, autoFocus, error }: { id: string; label: string; value: string; onChange: (text: string) => void; autoFocus?: boolean; error?: string }) {
  return (
    <Field label={label} htmlFor={id} error={error}>
      <Input id={id} autoFocus={autoFocus} inputMode="decimal" className="text-right tabular-nums" value={value} invalid={Boolean(error)} onChange={(e) => onChange(moneyText(e.target.value))} />
    </Field>
  );
}

/** Cash or which bank account. */
function Where({ quick, label, value, onChange, only, error }: { quick: QuickBooks; label: string; value: string; onChange: (id: string) => void; only?: "bank"; error?: string }) {
  const accounts = quick.money.filter((m) => !only || m.money === only);
  return (
    <Field label={label} error={error}>
      {accounts.length <= 4 ? (
        <SegmentedControl label={label} fullWidth wrap value={value} onChange={onChange} options={accounts.map((m) => ({ value: m.id, label: m.name }))} />
      ) : (
        <Combobox aria-label={label} value={value} onChange={onChange} options={accounts.map((m) => ({ value: m.id, label: m.name }))} />
      )}
    </Field>
  );
}

function On({ quick, value, onChange, min, label = "Date", error }: { quick: QuickBooks; value: string; onChange: (date: string) => void; min?: string; label?: string; error?: string }) {
  return (
    <Field label={label} error={error}>
      <Picker aria-label={label} clearable={false} min={min ?? quick.startsOn} max={quick.today} value={value} onChange={(next) => next && onChange(next)} />
    </Field>
  );
}

/** A name from before, or a new one typed: the account for it is made by itself. */
function Name({ label, names, value, onChange, autoFocus, error }: { label: string; names: string[]; value: string; onChange: (name: string) => void; autoFocus?: boolean; error?: string }) {
  return (
    <Field label={label} error={error} hint={value.trim() && !names.some((n) => n.toLowerCase() === value.trim().toLowerCase()) ? "A new one: it is added to the books" : undefined}>
      <Combobox mode="suggest" aria-label={label} autoFocus={autoFocus} value={value} onChange={onChange} onPick={(option) => onChange(option.label)} options={names.map((n) => ({ value: n, label: n }))} />
    </Field>
  );
}

const Words = ({ id, label, value, onChange, max = 500 }: { id: string; label: string; value: string; onChange: (text: string) => void; max?: number }) => (
  <Field label={label} htmlFor={id}>
    <Input id={id} value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

/* ---------------------------------------------------------------- an expense */

export function ExpenseDialog({ quick, onClose }: Props) {
  const { client } = useApp();
  const form = useEntry(onClose);
  const [head, setHead] = useState("");
  const [amount, setAmount] = useState("");
  const [paidFrom, setPaidFrom] = useRemembered("expense-from", quick.cashId);
  const [date, setDate] = useState(quick.today);
  const [note, setNote] = useState("");
  const [kept, setKept] = useState(false);
  const [bill, setBill] = useState<{ upload: string; name: string } | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const from = quick.money.some((m) => m.id === paidFrom) ? paidFrom : quick.cashId;

  const attach = async (file: File | undefined) => {
    if (!file) return;
    const why = !fileTypeOf(file.name) ? "This kind of file cannot be added" : !file.size || file.size > FILE_MAX_BYTES ? `A file must be under ${FILE_MAX_BYTES / 1024 / 1024} MB` : "";
    setProblem(why);
    if (why) return;
    setSending(0);
    try {
      const target = await client.post<FileUpload>("/api/uploads/file", { name: file.name.slice(-160) });
      await sendToStorage(target, file, setSending);
      setBill({ upload: target.upload, name: file.name });
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setSending(null);
    }
  };

  return (
    <FormDialog
      title="Add an expense"
      submit="Save expense"
      busy={form.busy}
      error={form.error}
      disabled={head.trim().length < 2 || !toPaise(amount) || sending !== null}
      onClose={onClose}
      onSubmit={() => form.send({ entry: "expense", head, kept, amountPaise: toPaise(amount), paidFrom: from, date, note, upload: bill?.upload }, "Expense saved")}
    >
      <Name label="What was it for?" autoFocus names={kept ? quick.heads.asset : quick.heads.expense} value={head} onChange={setHead} error={form.fields.head} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Money id="expense-amount" label="Amount" value={amount} onChange={setAmount} error={form.fields.amountPaise} />
        <On quick={quick} value={date} onChange={setDate} error={form.fields.date} />
      </div>
      <Where quick={quick} label="Paid from" value={from} onChange={setPaidFrom} error={form.fields.paidFrom} />
      <Words id="expense-note" label="Note (optional)" value={note} onChange={setNote} />
      <Checkbox label="This is something the business keeps (a machine, furniture, a vehicle)" checked={kept} onChange={(e) => setKept(e.target.checked)} />
      {bill ? (
        <p className="flex items-center justify-between gap-2 text-sm">
          <span className="truncate">Bill: {bill.name}</span>
          <button type="button" className="font-semibold underline" onClick={() => setBill(null)}>
            Remove
          </button>
        </p>
      ) : sending === null ? (
        <FileDrop accept={FILE_ACCEPT} label="Bill or receipt (optional): drag it here, or press to choose" onFiles={(files) => void attach(files[0])} />
      ) : (
        <p role="status" className="text-sm text-slate-600">
          Uploading… {sending}%
        </p>
      )}
      {problem ? <Notice tone="error">{problem}</Notice> : null}
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- cash and the bank */

export function DepositDialog({ quick, onClose }: Props) {
  const form = useEntry(onClose);
  const [direction, setDirection] = useState<"to_bank" | "from_bank">("to_bank");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(quick.today);
  const [bank, setBank] = useState(quick.bankId);
  const banks = quick.money.filter((m) => m.money === "bank");
  const inHand = quick.money.find((m) => m.id === quick.cashId)?.balancePaise ?? 0;
  return (
    <FormDialog
      title="Cash and bank"
      submit="Save"
      busy={form.busy}
      error={form.error}
      disabled={!toPaise(amount)}
      onClose={onClose}
      onSubmit={() => form.send({ entry: "deposit", direction, amountPaise: toPaise(amount), date, bank }, direction === "to_bank" ? "Deposit saved" : "Withdrawal saved")}
    >
      <SegmentedControl
        label="Which way"
        fullWidth
        value={direction}
        onChange={setDirection}
        options={[
          { value: "to_bank", label: "Cash taken to the bank" },
          { value: "from_bank", label: "Cash taken from the bank" },
        ]}
      />
      <Money id="deposit-amount" autoFocus label="Amount" value={amount} onChange={setAmount} error={form.fields.amountPaise} />
      {direction === "to_bank" && toPaise(amount) > inHand ? <Notice tone="warning">The books show only {formatMoney(inHand)} of cash in hand.</Notice> : <p className="text-xs text-slate-500">Cash in hand: {formatMoney(inHand)}</p>}
      {banks.length > 1 ? <Where quick={quick} label="Bank account" only="bank" value={bank} onChange={setBank} error={form.fields.bank} /> : null}
      <On quick={quick} value={date} onChange={setDate} error={form.fields.date} />
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- the owner, loans, other income */

export function MoneyDialog({ quick, onClose }: Props) {
  const form = useEntry(onClose);
  const [move, setMove] = useState<MoneyMove>("owner_in");
  const [head, setHead] = useState("");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState(quick.bankId);
  const [date, setDate] = useState(quick.today);
  const [note, setNote] = useState("");
  const named = MOVE_NAMED[move];
  const out = !MONEY_COMES_IN.includes(move);
  return (
    <FormDialog
      title="Money in or out"
      submit="Save"
      busy={form.busy}
      error={form.error}
      disabled={!toPaise(amount) || (Boolean(named) && head.trim().length < 2)}
      onClose={onClose}
      onSubmit={() => form.send({ entry: "money", move, head: named ? head : "", amountPaise: toPaise(amount), account, date, note }, "Saved")}
    >
      <Field label="What happened?">
        <Combobox aria-label="What happened" autoFocus value={move} onChange={(next) => setMove(next as MoneyMove)} options={MONEY_MOVES.map((m) => ({ value: m, label: MONEY_MOVE_LABELS[m] }))} />
      </Field>
      {named ? <Name label={named === "income" ? "What was it? (bank interest, scrap sold)" : named === "loan" ? "Whose loan?" : "Who to? (a person, or what the deposit is for)"} names={quick.heads[named]} value={head} onChange={setHead} error={form.fields.head} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Money id="money-amount" label="Amount" value={amount} onChange={setAmount} error={form.fields.amountPaise} />
        <On quick={quick} value={date} onChange={setDate} error={form.fields.date} />
      </div>
      <Where quick={quick} label={out ? "Paid from" : "Received into"} value={account} onChange={setAccount} error={form.fields.account} />
      <Words id="money-note" label="Note (optional)" value={note} onChange={setNote} />
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- a platform's payout */

function Payout({ quick, initial, onClose }: Props & { initial?: Platform }) {
  const form = useEntry(onClose);
  const owedBy = (p: Platform) => quick.platforms.find((o) => o.platform === p)?.owedPaise ?? 0;
  const [platform, setPlatform] = useState<Platform>(initial ?? PLATFORMS.find((p) => owedBy(p) > 0) ?? PLATFORMS[0]);
  /** Null until typed: it starts as everything the platform owes. */
  const [typed, setTyped] = useState<string | null>(null);
  const [tds, setTds] = useState("");
  const [tcs, setTcs] = useState("");
  const [other, setOther] = useState("");
  const [into, setInto] = useState(quick.bankId);
  const [date, setDate] = useState(quick.today);
  const [reference, setReference] = useState("");
  const owed = owedBy(platform);
  const deducted = toPaise(tds) + toPaise(tcs) + toPaise(other);
  const received = typed ?? rupees(Math.max(0, owed - deducted));
  const total = toPaise(received) + deducted;
  const name = PLATFORM_LABELS[platform];
  return (
    <FormDialog
      title="Platform payout"
      submit="Save payout"
      busy={form.busy}
      error={form.error}
      disabled={!total || owed <= 0}
      onClose={onClose}
      onSubmit={() => form.send({ entry: "payout", platform, date, into, receivedPaise: toPaise(received), tdsPaise: toPaise(tds), tcsPaise: toPaise(tcs), otherPaise: toPaise(other), reference }, `${name} payout saved`)}
    >
      <SegmentedControl
        label="Platform"
        fullWidth
        value={platform}
        onChange={(next) => {
          setPlatform(next);
          setTyped(null);
        }}
        options={PLATFORMS.map((p) => ({ value: p, label: PLATFORM_LABELS[p] }))}
      />
      <p className="text-sm font-medium">{owed > 0 ? `${name} owes ${formatMoney(owed)}` : `${name} owes nothing in the books`}</p>
      <Money id="payout-received" autoFocus label="Reached the bank" value={received} onChange={setTyped} error={form.fields.receivedPaise} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Money id="payout-tds" label="TDS deducted" value={tds} onChange={setTds} />
        <Money id="payout-tcs" label="TCS deducted" value={tcs} onChange={setTcs} />
        <Money id="payout-other" label="Other charges" value={other} onChange={setOther} />
      </div>
      {total && owed > 0 && total !== owed ? (
        <Notice tone={total > owed ? "warning" : "info"}>
          {total < owed ? `${formatMoney(owed - total)} will still be owed after this.` : `${formatMoney(total - owed)} more than the books expect: it is taken off ${name} commission.`}
        </Notice>
      ) : null}
      <Where quick={quick} label="Received into" value={into} onChange={setInto} error={form.fields.into} />
      <div className="grid gap-3 sm:grid-cols-2">
        <On quick={quick} value={date} onChange={setDate} error={form.fields.date} />
        <Words id="payout-reference" label="Settlement or bank reference" max={80} value={reference} onChange={setReference} />
      </div>
    </FormDialog>
  );
}

/** Also opened from the platforms report, so it fetches what it needs itself. */
export function PayoutDialog({ platform, onClose }: { platform?: Platform; onClose: () => void }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<QuickBooks>("/api/accounts/quick"), [], []);
  if (query.data) return <Payout quick={query.data} initial={platform} onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title="Platform payout">
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : <Loading />}
    </Modal>
  );
}

/* ---------------------------------------------------------------- GST */

/** The last twelve months that have ended, newest first, none before the books. */
function endedMonths(today: string, startsOn: string): string[] {
  const out: string[] = [];
  let day = addDays(`${today.slice(0, 7)}-01`, -1);
  while (out.length < 12 && day >= startsOn) {
    out.push(day.slice(0, 7));
    day = addDays(`${day.slice(0, 7)}-01`, -1);
  }
  return out;
}

export function GstDialog({ quick, onClose }: Props) {
  const { client } = useApp();
  const form = useEntry(onClose);
  const [period, setPeriod] = useState(quick.gst.period);
  const other = useQuery(async () => (period === quick.gst.period ? null : client.get<GstDue>("/api/accounts/gst", { period })), [period], []);
  const due = period === quick.gst.period ? quick.gst : other.data?.period === period ? other.data : null;
  const [typed, setTyped] = useState<string | null>(null);
  const [from, setFrom] = useState(quick.bankId);
  const [date, setDate] = useState(quick.today);
  const [reference, setReference] = useState("");
  // The challan is in whole rupees.
  const paid = typed ?? (due ? String(Math.round(due.cashPaise / 100)) : "");
  const adjustment = due ? toPaise(paid) - due.cashPaise : 0;
  const nothing = due ? !taxTotal(due.owed) : false;

  const Row = ({ label, values, strong }: { label: string; values: [number, number, number]; strong?: boolean }) => (
    <tr className={strong ? "font-semibold" : undefined}>
      <th scope="row" className="text-left">
        {label}
      </th>
      {[...values, values[0] + values[1] + values[2]].map((v, i) => (
        <td key={i} className="text-right whitespace-nowrap tabular-nums">
          {formatMoney(v)}
        </td>
      ))}
    </tr>
  );

  return (
    <FormDialog
      title="GST paid to the government"
      submit="Confirm"
      size="lg"
      busy={form.busy}
      error={form.error}
      disabled={!due || due.paid || nothing}
      onClose={onClose}
      onSubmit={() => form.send({ entry: "gst", period, date, from, paidPaise: toPaise(paid), reference }, "GST entered")}
    >
      <Field label="Up to the end of">
        <Combobox
          aria-label="Up to the end of"
          autoFocus
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setTyped(null);
          }}
          options={endedMonths(quick.today, quick.startsOn).map((m) => ({ value: m, label: monthName(m) }))}
        />
      </Field>
      {other.error ? <Notice tone="error">{other.error}</Notice> : null}
      {!due ? (
        other.error ? null : <Loading />
      ) : due.paid ? (
        <Notice tone="info">Already entered. Cancel that entry to enter it again.</Notice>
      ) : nothing ? (
        <Notice tone="info">No GST is due up to this month.</Notice>
      ) : (
        <>
          <div className="table-card overflow-x-auto">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th />
                  <th className="text-right">CGST</th>
                  <th className="text-right">SGST</th>
                  <th className="text-right">IGST</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                <Row label="Charged on sales" values={[due.owed.cgst, due.owed.sgst, due.owed.igst]} />
                <Row label="Input credit used" values={[due.used.cgst, due.used.sgst, due.used.igst]} />
                <Row label="To pay" strong values={[due.cash.cgst, due.cash.sgst, due.cash.igst]} />
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            Credit is shown by the tax it came from. {due.creditLeftPaise ? `${formatMoney(due.creditLeftPaise)} of credit is carried forward.` : ""}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Money id="gst-paid" label="Amount paid" value={paid} onChange={setTyped} error={form.fields.paidPaise} />
            <On quick={quick} label="Paid on" min={addDays(due.upTo, 1)} value={date} onChange={setDate} error={form.fields.date} />
          </div>
          {Math.abs(adjustment) >= 100 ? <Notice tone="warning">{formatMoney(Math.abs(adjustment))} {adjustment > 0 ? "over" : "under"} what the books work out: it is kept as a GST adjustment.</Notice> : null}
          <Where quick={quick} label="Paid from" value={from} onChange={setFrom} error={form.fields.from} />
          <Words id="gst-reference" label="Challan number" max={80} value={reference} onChange={setReference} />
        </>
      )}
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- balances from before the books */

export function DuesDialog({ quick, due, onClose }: Props & { due: QuickBooks["oldDues"][number] }) {
  const form = useEntry(onClose);
  const coming = due.amountPaise > 0;
  const [amount, setAmount] = useState(rupees(Math.abs(due.amountPaise)));
  const [account, setAccount] = useState(quick.bankId);
  const [date, setDate] = useState(quick.today);
  const [reference, setReference] = useState("");
  return (
    <FormDialog
      title={coming ? `Received from ${due.name}` : `Paid to ${due.name}`}
      submit="Save"
      busy={form.busy}
      error={form.error}
      disabled={!toPaise(amount)}
      onClose={onClose}
      onSubmit={() => form.send({ entry: "dues", kind: due.kind, id: due.id, amountPaise: toPaise(amount), account, date, reference }, "Saved")}
    >
      <p className="text-sm text-slate-600">{formatMoney(Math.abs(due.amountPaise))} is open from before the books started.</p>
      <Money id="dues-amount" autoFocus label="Amount" value={amount} onChange={setAmount} error={form.fields.amountPaise} />
      <Where quick={quick} label={coming ? "Received into" : "Paid from"} value={account} onChange={setAccount} error={form.fields.account} />
      <div className="grid gap-3 sm:grid-cols-2">
        <On quick={quick} value={date} onChange={setDate} error={form.fields.date} />
        <Words id="dues-reference" label="Reference (optional)" max={80} value={reference} onChange={setReference} />
      </div>
    </FormDialog>
  );
}

export function SupplierRefundDialog({ quick, credit, onClose }: Props & { credit: QuickBooks["supplierCredits"][number] }) {
  const form = useEntry(onClose);
  const [amount, setAmount] = useState(rupees(credit.amountPaise));
  const [method, setMethod] = useState<SupplierPaymentMethod>("bank");
  const [date, setDate] = useState(quick.today);
  const [reference, setReference] = useState("");
  return (
    <FormDialog
      title={`Money back from ${credit.name}`}
      submit="Received"
      busy={form.busy}
      error={form.error}
      disabled={!toPaise(amount)}
      onClose={onClose}
      onSubmit={() => form.send({ entry: "supplier_refund", supplierId: credit.supplierId, purchaseId: credit.purchaseId, amountPaise: toPaise(amount), method, date, reference }, "Saved")}
    >
      <p className="text-sm text-slate-600">{formatMoney(credit.amountPaise)} is held by them for goods sent back. Left alone, it comes off what is next bought from them.</p>
      <Money id="refund-amount" autoFocus label="Amount received" value={amount} onChange={setAmount} error={form.fields.amountPaise} />
      <SegmentedControl label="How" fullWidth wrap value={method} onChange={setMethod} options={SUPPLIER_PAYMENT_METHODS.map((m) => ({ value: m, label: SUPPLIER_PAYMENT_METHOD_LABELS[m] }))} />
      <div className="grid gap-3 sm:grid-cols-2">
        <On quick={quick} value={date} onChange={setDate} error={form.fields.paidOn} />
        <Words id="refund-reference" label="Reference (optional)" max={80} value={reference} onChange={setReference} />
      </div>
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- repeating expenses */

export function RepeatDialog({ quick, repeat, onClose, footer }: Props & { repeat?: RepeatExpense; footer?: ReactNode }) {
  const { client } = useApp();
  const form = useSave();
  const [head, setHead] = useState(repeat?.head ?? "");
  const [amount, setAmount] = useState(rupees(repeat?.amountPaise ?? 0));
  const [paidFrom, setPaidFrom] = useState(repeat?.paidFromId ?? quick.bankId);
  const [day, setDay] = useState(String(repeat?.day ?? Number(todayIso().slice(8))));
  const [note, setNote] = useState(repeat?.note ?? "");
  const on = Number(day);
  const body = { head, amountPaise: toPaise(amount), paidFrom, day: on, note };
  return (
    <FormDialog
      title={repeat ? "Change a repeating expense" : "Repeating expense"}
      submit="Save"
      busy={form.busy}
      error={form.error}
      disabled={head.trim().length < 2 || !toPaise(amount) || !(on >= 1 && on <= 31)}
      onClose={onClose}
      onSubmit={() =>
        void form.save(async () => {
          await (repeat ? client.patch(`/api/accounts/repeats/${repeat.id}`, body) : client.post("/api/accounts/repeats", body));
          onClose();
        }, "Saved")
      }
    >
      <Name label="What is it for? (rent, salaries, internet)" autoFocus names={quick.heads.expense} value={head} onChange={setHead} error={form.fields.head} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Money id="repeat-amount" label="Amount each month" value={amount} onChange={setAmount} error={form.fields.amountPaise} />
        <Field label="Day of the month" htmlFor="repeat-day" error={form.fields.day} hint="31 means the last day of a shorter month">
          <Input id="repeat-day" inputMode="numeric" maxLength={2} value={day} onChange={(e) => setDay(e.target.value.replace(/\D/g, ""))} />
        </Field>
      </div>
      <Where quick={quick} label="Paid from" value={paidFrom} onChange={setPaidFrom} error={form.fields.paidFrom} />
      <Words id="repeat-note" label="Note (optional)" max={200} value={note} onChange={setNote} />
      <p className="text-xs text-slate-500">It is entered by itself on that day every month, and you are told. If it was not paid, cancel that entry.</p>
      {footer}
    </FormDialog>
  );
}
