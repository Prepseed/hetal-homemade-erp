/** One purchase: what was ordered and what has arrived, the stock it put in, what is paid, and its history. */
import { useEffect, useState } from "react";
import { Copy, IndianRupee, PackageCheck, Pencil, Receipt, Send, Undo2, XCircle, CornerUpLeft } from "lucide-react";
import {
  perUnit,
  SUPPLIER_PAYMENT_METHOD_LABELS,
  formatDateTime,
  formatDay,
  formatMoney,
  formatQty,
  purchaseTax,
  ratePerUnit,
  todayIso,
  type PurchaseAction,
  type PurchaseDetail,
  type PurchaseReturnable,
} from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, Link, StatusBadge, cn, keyLabel, useConfirm, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { AuditList } from "./History";
import { BackButton, Facts, Panel, Section, useGoBack } from "./Insights";
import { BillDialog, PayDialog, ReceiveDialog } from "./PurchaseDialogs";
import { PurchaseReturnDialog } from "./ReturnDialog";
import { PurchaseNotes, useNotePrint } from "./ReturnNotes";
import { KeyHint, PurchaseBadge, isLate } from "./purchaseShared";
import { longDate } from "./period";
import { LoadError, Loading, Page } from "./shared";
import { UndoDialog } from "./UndoDialog";

export function PurchaseDetailPage({ purchaseRef }: { purchaseRef: string }) {
  const { client } = useApp();
  const goBack = useGoBack("/purchases");
  const query = useQuery(() => client.get<PurchaseDetail>(`/api/purchases/${purchaseRef}`), [purchaseRef], ["purchases", "stock"]);
  useShortcuts([{ keys: "esc", label: "Back", group: "This purchase", bar: true, run: goBack }]);

  if (!query.data) {
    return (
      <Page
        wide
        title={
          <span className="flex items-center gap-2">
            <BackButton onClick={goBack} />
            Purchase
          </span>
        }
      >
        {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : <Loading />}
      </Page>
    );
  }
  return <Detail purchase={query.data} error={query.error} onReload={query.reload} onUpdated={query.set} onBack={goBack} />;
}

function Detail({ purchase: p, error, onReload, onUpdated, onBack }: { purchase: PurchaseDetail; error: string | null; onReload: () => void; onUpdated: (next: PurchaseDetail) => void; onBack: () => void }) {
  const { client, nav } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<"receive" | "pay" | "bill" | "undo" | "return" | null>(null);

  const open = p.status === "draft" || p.status === "ordered";
  const canReceive = p.status === "ordered" || p.status === "part_received";
  const setOff = p.setOffPaise ?? 0;
  const returned = p.returnedPaise ?? 0;
  const left = Math.max(0, p.totalPaise - p.paidPaise - returned - setOff);
  // Under a rupee left is the round-off, not something to pay.
  const canPay = p.status !== "draft" && p.status !== "cancelled" && left >= 100;
  const roundedOff = p.status === "received" && p.paidPaise + returned > 0 && left < 100 ? left : 0;
  // Once goods have gone back, a receipt is corrected by a stock count, not undone.
  const canUndo = Boolean(p.lastReceipt?.untouched) && !returned;
  const canCancel = open && p.paidPaise === 0 && !returned;

  const anyReceived = p.status !== "cancelled" && p.lines.some((l) => l.receivedQty > 0);
  const returns = useQuery(async () => (anyReceived ? client.get<PurchaseReturnable>(`/api/purchases/${p.ref}/returns`) : null), [p.ref, anyReceived, returned], ["purchases", "stock"]);
  const canReturn = anyReceived && Boolean(returns.data) && !returns.data!.blocked;
  const note = useNotePrint();

  // The list's "Receive" button arrives with the dialog asked for.
  const asked = new URLSearchParams(nav.search).get("receive") === "1";
  useEffect(() => {
    if (!asked) return;
    if (canReceive) setDialog("receive");
    nav.replace(`/purchases/${p.ref}`);
  }, [asked]);

  const act = async (body: PurchaseAction, success: string) => {
    try {
      onUpdated(await client.post<PurchaseDetail>(`/api/purchases/${p.ref}/actions`, body));
      toast.success(success);
    } catch (err) {
      toast.error(errorMessage(err));
      onReload();
    }
  };

  const edit = () => nav.push(`/purchases/${p.ref}/edit`);
  const receiveDraft = () => nav.push(`/purchases/${p.ref}/edit?receive=1`);
  const receive = () => (p.status === "draft" ? receiveDraft() : setDialog("receive"));
  const place = () => (p.supplierId ? void act({ action: "order" }, "Order placed") : edit());
  const again = () => nav.push(`/purchases?new=1&again=${p.ref}`);
  const cancel = async () => {
    if (!(await confirm({ title: `Cancel ${p.purchaseNo}?`, message: "Nothing goes into stock. It stays in the list as cancelled.", confirmLabel: "Cancel purchase", cancelLabel: "Leave it", tone: "danger" }))) return;
    await act({ action: "cancel" }, "Purchase cancelled");
  };
  const close = async () => {
    const short = p.lines.filter((l) => l.receivedQty < l.qty).map((l) => `${l.name} ${formatQty(l.qty - l.receivedQty, l.unit)}`);
    if (!(await confirm({ title: "Close the order?", message: `Not coming: ${short.join(", ")}. The total becomes what has arrived.`, confirmLabel: "Close order", cancelLabel: "Leave it open" }))) return;
    await act({ action: "close" }, "Order closed");
  };
  const removePayment = async (id: string, amount: number) => {
    if (!(await confirm({ title: "Remove this payment?", message: `${formatMoney(amount)} will count as not paid. Use this only for a payment typed in by mistake.`, confirmLabel: "Remove payment", cancelLabel: "Keep it", tone: "danger" }))) return;
    await act({ action: "unpay", paymentId: id }, "Payment removed");
  };

  useShortcuts([
    { keys: "r", label: p.status === "draft" ? "Bought and received" : "Receive goods", group: "This purchase", bar: true, disabled: !canReceive && p.status !== "draft", run: receive },
    { keys: "o", label: "Place the order", group: "This purchase", bar: true, disabled: p.status !== "draft", run: place },
    { keys: "p", label: "Record a payment", group: "This purchase", bar: true, disabled: !canPay, run: () => setDialog("pay") },
    { keys: "e", label: "Edit", group: "This purchase", bar: true, disabled: !open, run: edit },
    { keys: "b", label: "Bill and notes", group: "This purchase", bar: true, disabled: p.status === "cancelled", run: () => setDialog("bill") },
    { keys: "a", label: "Buy again", group: "This purchase", bar: true, run: again },
    { keys: "t", label: "Send goods back", group: "This purchase", bar: true, disabled: !canReturn, run: () => setDialog("return") },
  ]);

  const stillToCome = p.lines.some((l) => l.receivedQty < l.qty) && p.status !== "cancelled";

  return (
    <Page
      wide
      title={
        <span className="flex flex-wrap items-center gap-2">
          <BackButton onClick={onBack} />
          <span className="min-w-0 break-words">{p.purchaseNo}</span>
          <PurchaseBadge status={p.status} />
          {isLate(p) ? <StatusBadge tone="error">Late</StatusBadge> : null}
          {p.duePaise > 0 ? <StatusBadge tone="warning">Owed {formatMoney(p.duePaise)}</StatusBadge> : null}
        </span>
      }
      description={`${p.supplierName || "Cash buy, no supplier"} · ${longDate(p.orderDate)}`}
      actions={
        <>
          {canReceive || p.status === "draft" ? (
            <Button onClick={receive}>
              <PackageCheck size={16} /> {p.status === "draft" ? "Bought & received" : "Receive"} <KeyHint keys="r" />
            </Button>
          ) : null}
          {p.status === "draft" ? (
            <Button variant="secondary" onClick={place}>
              <Send size={16} /> Place order <KeyHint keys="o" />
            </Button>
          ) : null}
          {canPay ? (
            <Button variant="secondary" onClick={() => setDialog("pay")}>
              <IndianRupee size={16} /> Pay <KeyHint keys="p" />
            </Button>
          ) : null}
          {open ? (
            <Button variant="secondary" onClick={edit}>
              <Pencil size={16} /> Edit <KeyHint keys="e" />
            </Button>
          ) : null}
          {p.status !== "cancelled" ? (
            <Button variant="secondary" onClick={() => setDialog("bill")}>
              <Receipt size={16} /> Bill <KeyHint keys="b" />
            </Button>
          ) : null}
          <Button variant="secondary" onClick={again} title={`A new purchase with the same lines (${keyLabel("a")})`}>
            <Copy size={16} /> Buy again <KeyHint keys="a" />
          </Button>
          {canReturn ? (
            <Button variant="secondary" onClick={() => setDialog("return")}>
              <CornerUpLeft size={16} /> Return <KeyHint keys="t" />
            </Button>
          ) : null}
          {p.status === "part_received" ? (
            <Button variant="ghost" onClick={() => void close()}>
              <XCircle size={16} /> Close short
            </Button>
          ) : null}
          {canUndo ? (
            <Button variant="ghost" onClick={() => setDialog("undo")}>
              <Undo2 size={16} /> Undo receipt
            </Button>
          ) : null}
          {canCancel ? (
            <Button variant="ghost" onClick={() => void cancel()}>
              <XCircle size={16} /> Cancel
            </Button>
          ) : null}
        </>
      }
    >
      {error ? (
        <div className="mb-3">
          <LoadError message={error} onRetry={onReload} />
        </div>
      ) : null}

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel title="Details">
          <Facts
            facts={[
              {
                label: "Supplier",
                value: p.supplierRef ? (
                  <Link href={`/purchases/supplier/${p.supplierRef}`} className="text-brand-700 hover:underline">
                    {p.supplierName}
                  </Link>
                ) : (
                  "Cash buy"
                ),
              },
              { label: "GSTIN", value: p.supplier?.gstin },
              { label: "Phone", value: p.supplier?.phone ? <a href={`tel:${p.supplier.phone}`}>{p.supplier.phone}</a> : "" },
              { label: "Order date", value: formatDay(p.orderDate) },
              { label: "Expected", value: p.expectedDate ? formatDay(p.expectedDate) : "" },
              { label: "Entered by", value: p.createdBy },
              { label: "Supplier's bill", value: p.billNo },
              { label: "Bill date", value: p.billDate ? formatDay(p.billDate) : "" },
              ...(p.notes ? [{ label: "Notes", value: p.notes, wide: true }] : []),
            ]}
          />
        </Panel>
        <Panel title="Amounts">
          <dl className="space-y-1 text-sm">
            <Sum label="Before GST" value={formatMoney(p.amountPaise)} />
            {p.interState ? (
              <Sum label="IGST" value={formatMoney(p.igstPaise)} />
            ) : (
              <>
                <Sum label="CGST" value={formatMoney(p.cgstPaise)} />
                <Sum label="SGST" value={formatMoney(p.sgstPaise)} />
              </>
            )}
            <Sum label="Total" value={formatMoney(p.totalPaise)} strong />
            <Sum label="Paid" value={formatMoney(p.paidPaise)} />
            {returned ? <Sum label="Sent back (debit notes)" value={formatMoney(returned)} /> : null}
            {setOff ? <Sum label="Taken off their credit" value={formatMoney(setOff)} /> : null}
            {roundedOff ? <Sum label="Rounded off" value={formatMoney(roundedOff)} /> : null}
            <Sum label="Owed now" value={formatMoney(p.duePaise)} strong />
            {p.creditPaise ? <Sum label="Paid beyond the goods" value={formatMoney(p.creditPaise)} /> : null}
          </dl>
          {p.creditPaise ? <p className="mt-1.5 text-xs text-slate-500">The supplier holds it as credit, taken off what is owed to them.</p> : null}
          {p.supplierCreditPaise ? (
            <p className="mt-1.5 text-xs text-status-success-fg">
              {p.supplierName} holds {formatMoney(p.supplierCreditPaise)} of yours as credit. It comes off the next goods received from them.
            </p>
          ) : null}
          {stillToCome && p.status !== "draft" ? <p className="mt-1.5 text-xs text-slate-500">Money is owed only for what has arrived.</p> : null}
        </Panel>
      </div>

      <Section title="Items" className="mt-3">
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Item</th>
                <th className="text-right">Ordered</th>
                <th className="text-right">Received</th>
                <th className="text-right">To come</th>
                <th className="text-right">Rate</th>
                <th className="text-right max-md:hidden">GST %</th>
                <th className="text-right max-md:hidden">Before GST</th>
                <th className="text-right">With GST</th>
              </tr>
            </thead>
            <tbody>
              {p.lines.map((l) => {
                const toCome = p.status === "cancelled" ? 0 : Math.max(0, l.qty - l.receivedQty);
                return (
                  <tr key={l.id}>
                    <td className="min-w-36 font-semibold">
                      {l.name}
                      <span className="block text-xs font-normal text-slate-500">{l.kind === "material" ? "Material" : "Finished goods"}</span>
                    </td>
                    <td className="text-right whitespace-nowrap tabular-nums">{formatQty(l.qty, l.unit)}</td>
                    <td className={cn("text-right whitespace-nowrap tabular-nums", !l.receivedQty && "text-slate-400")}>{l.receivedQty ? formatQty(l.receivedQty, l.unit) : "—"}</td>
                    <td className={cn("text-right whitespace-nowrap tabular-nums", toCome ? "font-semibold text-status-warning-fg" : "text-slate-400")}>{toCome ? formatQty(toCome, l.unit) : "—"}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">
                      {formatMoney(l.ratePaise)}
                      <span className="text-xs text-slate-500">/{perUnit(l.unit)}</span>
                    </td>
                    <td className="text-right tabular-nums max-md:hidden">{l.gstRate}</td>
                    <td className="text-right whitespace-nowrap tabular-nums max-md:hidden">{formatMoney(l.amountPaise)}</td>
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(l.amountPaise + purchaseTax(l.amountPaise, l.gstRate))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      {p.receipts.length ? (
        <Section
          title="Stock received"
          description={`Each delivery is a batch at its own cost; the oldest is used first.${p.lastReceipt && !canUndo ? " Some of the last delivery has been used or sold, so it can no longer be undone." : ""}`}
          className="mt-3"
        >
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Item</th>
                  <th className="text-right">Quantity</th>
                  <th className="text-right">Still in stock</th>
                  <th className="text-right">Cost</th>
                  <th className="text-right max-md:hidden">Cost per unit</th>
                  <th>Expires</th>
                </tr>
              </thead>
              <tbody>
                {p.receipts.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{formatDateTime(r.receivedAt)}</td>
                    <td>{r.name}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">{formatQty(r.qty, r.unit)}</td>
                    <td className={cn("text-right whitespace-nowrap tabular-nums", !r.leftQty && "text-slate-400")}>{r.leftQty ? formatQty(r.leftQty, r.unit) : "All used"}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(r.costPaise)}</td>
                    <td className="text-right whitespace-nowrap tabular-nums max-md:hidden">
                      {formatMoney(ratePerUnit(r.costPaise, r.qty, r.unit))}
                      <span className="text-xs text-slate-500">/{perUnit(r.unit)}</span>
                    </td>
                    <td className={cn("whitespace-nowrap", r.expiresOn && r.leftQty && r.expiresOn <= todayIso() && "font-semibold text-status-error-fg")}>{r.expiresOn ? formatDay(r.expiresOn) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      <Section title="Payments" className="mt-3">
        {p.payments.length ? (
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Paid on</th>
                  <th>How</th>
                  <th>Reference</th>
                  <th className="text-right">Amount</th>
                  <th>Recorded by</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {p.payments.map((pay) => (
                  <tr key={pay.id}>
                    <td className="whitespace-nowrap">{formatDay(pay.paidOn)}</td>
                    <td>{SUPPLIER_PAYMENT_METHOD_LABELS[pay.method]}</td>
                    <td className="text-slate-600">{pay.reference || "—"}</td>
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(pay.amountPaise)}</td>
                    <td>{pay.by}</td>
                    <td className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => void removePayment(pay.id, pay.amountPaise)}>
                        Remove
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="panel p-3 text-sm text-slate-500">Nothing paid yet.</p>
        )}
      </Section>

      {returns.data?.notes.length ? (
        <Section title="Debit notes" description="Goods sent back to the supplier, taken off what is owed." className="mt-3">
          <PurchaseNotes notes={returns.data.notes} onPrint={(n) => void note.print("purchases", n.id)} />
        </Section>
      ) : null}

      <Section title="History" className="mt-3">
        <div className="panel p-3">
          <AuditList entries={p.history} />
        </div>
      </Section>

      {dialog === "undo" && p.lastReceipt ? (
        <UndoDialog
          title={`Undo the last receipt of ${p.purchaseNo}`}
          submit="Undo receipt"
          done="Receipt undone"
          onClose={() => setDialog(null)}
          onUndo={async (reason) => onUpdated(await client.post<PurchaseDetail>(`/api/purchases/${p.ref}/actions`, { action: "undo", reason }))}
        >
          <p className="text-sm text-slate-600">
            Taken off stock, to be received again: <b className="text-ink">{p.lastReceipt.items}</b>. {!p.supplierRef && p.paidPaise > 0 ? `This cash buy becomes a draft and the ${formatMoney(p.paidPaise)} paid is removed with it.` : "Payments already made stay."}
          </p>
        </UndoDialog>
      ) : null}
      {dialog === "return" ? (
        <PurchaseReturnDialog
          purchaseRef={p.ref}
          purchaseNo={p.purchaseNo}
          onClose={() => setDialog(null)}
          onDone={(made) => {
            onReload();
            returns.reload();
            void note.print("purchases", made.id);
          }}
        />
      ) : null}
      {note.sheet}
      {dialog === "receive" ? <ReceiveDialog purchase={p} onClose={() => setDialog(null)} onDone={onUpdated} /> : null}
      {dialog === "bill" ? <BillDialog purchase={p} onClose={() => setDialog(null)} onDone={onUpdated} /> : null}
      {dialog === "pay" ? (
        <PayDialog
          title={`Pay for ${p.purchaseNo}`}
          owedPaise={p.duePaise || left}
          note={p.duePaise ? `${formatMoney(p.duePaise)} is owed for what has arrived.` : `Paying ahead: nothing has arrived yet. The order is ${formatMoney(p.totalPaise)}.`}
          onClose={() => setDialog(null)}
          onPay={async (payment) => onUpdated(await client.post<PurchaseDetail>(`/api/purchases/${p.ref}/actions`, { action: "pay", ...payment }))}
        />
      ) : null}
    </Page>
  );
}

function Sum({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "border-t border-border pt-1 font-semibold")}>
      <dt className={strong ? undefined : "text-slate-600"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
