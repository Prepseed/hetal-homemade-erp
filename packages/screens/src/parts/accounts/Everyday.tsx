/**
 * The books for someone who does not keep books: a button for each thing that happens, what is waiting to be done, the
 * expenses that book themselves and what was entered lately.
 */
import { useState, type ReactNode } from "react";
import { Paperclip, Plus, Square } from "lucide-react";
import { PAYMENT_METHOD_LABELS, PLATFORM_LABELS, SHOP_PAYMENT_METHODS, VOUCHER_SOURCE_LABELS, formatDay, formatMoney, monthName, taxTotal, type QuickBooks, type RepeatExpense, type ShopPaymentMethod } from "@hetal/core";
import { Button, IconButton, Input, Field, Kbd, SegmentedControl, StatTile, StatusBadge, useConfirm, useShortcuts, useToast } from "@hetal/ui";
import { errorMessage } from "@hetal/core/client";
import { useApp, useQuery } from "../../context";
import { FormDialog, moneyText, toPaise, useSave } from "../FormDialog";
import { ReportTable } from "../reports/ReportTable";
import { LoadError, Loading } from "../shared";
import { DepositDialog, DuesDialog, ExpenseDialog, GstDialog, MoneyDialog, PayoutDialog, RepeatDialog, SupplierRefundDialog } from "./Actions";
import { VoucherDetail } from "./Vouchers";
import { day } from "./common";

type Open =
  | { kind: "expense" | "deposit" | "money" | "gst" | "repeat" }
  | { kind: "payout"; platform?: QuickBooks["platforms"][number]["platform"] }
  | { kind: "change"; repeat: RepeatExpense }
  | { kind: "dues"; due: QuickBooks["oldDues"][number] }
  | { kind: "supplier"; credit: QuickBooks["supplierCredits"][number] }
  | { kind: "customer"; refund: QuickBooks["customerRefunds"][number] }
  | { kind: "voucher"; id: string };

const ACTIONS = [
  { key: "e", kind: "expense", label: "Add expense" },
  { key: "b", kind: "deposit", label: "Cash to bank" },
  { key: "p", kind: "payout", label: "Platform payout" },
  { key: "g", kind: "gst", label: "GST paid" },
  { key: "m", kind: "money", label: "Money in or out" },
  { key: "r", kind: "repeat", label: "Repeating expense" },
] as const;

export function Everyday({ business }: { business: { name: string; address: string; gstin: string } }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<QuickBooks>("/api/accounts/quick"), [], ["accounts", "orders", "purchases", "stock"]);
  const [open, setOpen] = useState<Open | null>(null);
  const confirm = useConfirm();
  const toast = useToast();

  useShortcuts(ACTIONS.map((a) => ({ keys: a.key, label: a.label, group: "Accounts", disabled: !query.data, run: () => setOpen({ kind: a.kind }) })));

  const quick = query.data;
  if (query.error && !quick) return <LoadError message={query.error} onRetry={query.reload} />;
  if (!quick) return <Loading />;

  const close = () => {
    setOpen(null);
    query.reload();
  };

  const stop = async (repeat: RepeatExpense) => {
    if (!(await confirm({ title: `Stop ${repeat.head}?`, message: "It will not be entered again. What has been entered stays.", confirmLabel: "Stop", tone: "danger" }))) return;
    try {
      await client.delete(`/api/accounts/repeats/${repeat.id}`);
      query.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const todo: { key: string; title: string; detail: string; action: string; run: () => void }[] = [];
  if (!quick.gst.paid && taxTotal(quick.gst.owed) > 0) {
    todo.push({
      key: "gst",
      title: `GST up to ${monthName(quick.gst.period)}`,
      detail: quick.gst.cashPaise
        ? `${formatMoney(quick.gst.cashPaise)} to pay, after ${formatMoney(taxTotal(quick.gst.used))} of input credit`
        : `Nothing to pay: ${formatMoney(taxTotal(quick.gst.used))} of input credit covers it`,
      action: quick.gst.cashPaise ? "Enter payment" : "Close the month",
      run: () => setOpen({ kind: "gst" }),
    });
  }
  for (const p of quick.platforms.filter((p) => p.owedPaise > 0)) {
    todo.push({ key: p.platform, title: `${PLATFORM_LABELS[p.platform]} owes ${formatMoney(p.owedPaise)}`, detail: "Enter it when the payout reaches the bank", action: "Record payout", run: () => setOpen({ kind: "payout", platform: p.platform }) });
  }
  for (const due of quick.oldDues) {
    const coming = due.amountPaise > 0;
    todo.push({ key: `due:${due.id}`, title: `${due.name}: ${formatMoney(Math.abs(due.amountPaise))} ${coming ? "to receive" : "to pay"}`, detail: "Open from before the books started", action: coming ? "Received" : "Paid", run: () => setOpen({ kind: "dues", due }) });
  }
  for (const refund of quick.customerRefunds) {
    todo.push({ key: `order:${refund.orderRef}`, title: `${formatMoney(refund.amountPaise)} to give back to ${refund.name}`, detail: `${refund.orderNo} was cancelled`, action: "Given back", run: () => setOpen({ kind: "customer", refund }) });
  }
  for (const credit of quick.supplierCredits) {
    todo.push({ key: `credit:${credit.supplierId ?? credit.purchaseId}`, title: `${credit.name} holds ${formatMoney(credit.amountPaise)}`, detail: "For goods sent back", action: "Money received", run: () => setOpen({ kind: "supplier", credit }) });
  }

  const tiles: { key: string; label: string; value: string }[] = [
    ...quick.money.map((m) => ({ key: m.id, label: m.name, value: formatMoney(m.balancePaise) })),
    ...quick.platforms.filter((p) => p.owedPaise !== 0).map((p) => ({ key: p.platform, label: `${PLATFORM_LABELS[p.platform]} owes`, value: formatMoney(p.owedPaise) })),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {ACTIONS.map((a, i) => (
          <Button key={a.kind} variant={i === 0 ? "primary" : "secondary"} onClick={() => setOpen({ kind: a.kind })}>
            <Plus size={14} /> {a.label} <Kbd className="max-sm:hidden pointer-coarse:hidden">{a.key.toUpperCase()}</Kbd>
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((t) => (
          <StatTile key={t.key} label={t.label} value={t.value} />
        ))}
      </div>

      {todo.length ? (
        <section aria-label="Waiting for you" className="panel p-4">
          <h2 className="mb-1 text-base font-semibold">Waiting for you</h2>
          <ul className="divide-y divide-border">
            {todo.map((t) => (
              <li key={t.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{t.title}</span>
                  <span className="block text-xs text-slate-500">{t.detail}</span>
                </span>
                <Button size="sm" variant="secondary" onClick={t.run}>
                  {t.action}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ReportTable
        title="Repeating expenses"
        noun="repeating expense"
        rows={quick.repeats}
        rowKey={(r) => r.id}
        onOpen={(repeat) => setOpen({ kind: "change", repeat })}
        empty="Nothing repeats yet. Set up rent, salaries or internet once and they are entered by themselves."
        columns={[
          { key: "head", header: "For", cell: (r) => <span className="font-medium">{r.head}</span> },
          { key: "next", header: "Next on", cell: (r) => day(r.nextDate) },
          { key: "from", header: "Paid from", from: "md", cell: (r) => r.paidFrom },
          { key: "note", header: "Note", from: "lg", cell: (r) => <span className="text-slate-600">{r.note}</span> },
          { key: "amount", header: "Each month", numeric: true, cell: (r) => formatMoney(r.amountPaise) },
          { key: "stop", header: "", cell: (r) => <IconButton label={`Stop ${r.head}`} icon={<Square size={14} />} onClick={(e) => (e.stopPropagation(), void stop(r))} /> },
        ]}
      />

      <ReportTable
        title="Entered lately"
        noun="entry"
        rows={quick.recent}
        rowKey={(v) => v.id}
        onOpen={(v) => setOpen({ kind: "voucher", id: v.id })}
        empty="Nothing entered yet."
        columns={[
          { key: "date", header: "Date", cell: (v) => day(v.date) },
          { key: "what", header: "What", from: "sm", cell: (v) => (v.source ? VOUCHER_SOURCE_LABELS[v.source] : "") },
          {
            key: "narration",
            header: "Details",
            cell: (v) => (
              <button type="button" className="block min-w-32 text-left font-medium hover:underline" onClick={() => setOpen({ kind: "voucher", id: v.id })}>
                {v.narration} {v.bill ? <Paperclip size={12} className="inline" aria-label="Has a bill" /> : null}
                <span className="block text-xs font-normal text-slate-500">{v.lines.map((l) => l.name).join(", ")}</span>
              </button>
            ),
          },
          { key: "amount", header: "Amount", numeric: true, cell: (v) => (v.cancelledAt ? <StatusBadge tone="error">Cancelled</StatusBadge> : <span className="font-semibold">{formatMoney(v.totalPaise)}</span>) },
        ]}
      />

      {open?.kind === "expense" ? <ExpenseDialog quick={quick} onClose={close} /> : null}
      {open?.kind === "deposit" ? <DepositDialog quick={quick} onClose={close} /> : null}
      {open?.kind === "money" ? <MoneyDialog quick={quick} onClose={close} /> : null}
      {open?.kind === "gst" ? <GstDialog quick={quick} onClose={close} /> : null}
      {open?.kind === "payout" ? <PayoutDialog platform={open.platform} onClose={close} /> : null}
      {open?.kind === "repeat" ? <RepeatDialog quick={quick} onClose={close} /> : null}
      {open?.kind === "change" ? <RepeatDialog quick={quick} repeat={open.repeat} onClose={close} /> : null}
      {open?.kind === "dues" ? <DuesDialog quick={quick} due={open.due} onClose={close} /> : null}
      {open?.kind === "supplier" ? <SupplierRefundDialog quick={quick} credit={open.credit} onClose={close} /> : null}
      {open?.kind === "customer" ? <CustomerRefund refund={open.refund} onClose={close} /> : null}
      {open?.kind === "voucher" ? <VoucherDetail id={open.id} business={business} onClose={close} onChanged={query.reload} /> : null}
    </div>
  );
}

/** Money on a cancelled order goes back through the order, so the order and the books both say so. */
function CustomerRefund({ refund, onClose }: { refund: QuickBooks["customerRefunds"][number]; onClose: () => void }): ReactNode {
  const { client } = useApp();
  const form = useSave();
  const [amount, setAmount] = useState((refund.amountPaise / 100).toFixed(refund.amountPaise % 100 ? 2 : 0));
  const [method, setMethod] = useState<ShopPaymentMethod>("cash");
  const [reference, setReference] = useState("");
  return (
    <FormDialog
      title={`Give money back: ${refund.orderNo}`}
      submit="Given back"
      busy={form.busy}
      error={form.error}
      disabled={!toPaise(amount)}
      onClose={onClose}
      onSubmit={() =>
        void form.save(async () => {
          await client.post(`/api/orders/${refund.orderRef}/actions`, { action: "refund", method, amountPaise: toPaise(amount), reference });
          onClose();
        }, "Money given back")
      }
    >
      <p className="text-sm text-slate-600">
        {formatMoney(refund.amountPaise)} from {refund.name} is still held.
      </p>
      <Field label="Amount" htmlFor="give-back" error={form.fields.amountPaise}>
        <Input id="give-back" autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(moneyText(e.target.value))} />
      </Field>
      <SegmentedControl label="How" fullWidth wrap value={method} onChange={setMethod} options={SHOP_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
      <Field label="Reference (optional)" htmlFor="give-back-reference">
        <Input id="give-back-reference" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
