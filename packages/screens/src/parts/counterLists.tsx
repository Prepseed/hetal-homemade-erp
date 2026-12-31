/**
 * The bills waiting for a customer to decide, and the ones made today (or any earlier day). ↑ ↓ choose a row, Enter opens or prints it,
 * Delete discards or cancels it.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "@hetal/core/client";
import { OLD_BILL_NOTE, PAYMENT_METHODS, PAYMENT_METHOD_LABELS, PLATFORM_LABELS, TIME_ZONE, formatDateTime, formatDay, formatMoney, mayCancelBill, portalWarning, todayIso, type InvoiceDoc, type PosBill, type PosCancelled, type PosDraft } from "@hetal/core";
import { Button, EmptyState, Field, Input, Modal, Notice, Picker, StatusBadge, cn, useToast } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { FormDialog, useSave } from "./FormDialog";
import type { InvoiceFormat } from "./InvoiceDocument";
import { SalesReturnDialog } from "./ReturnDialog";
import { useNotePrint } from "./ReturnNotes";
import { LoadError, Loading } from "./shared";

const returned = (list: { method: keyof typeof PAYMENT_METHOD_LABELS; amountPaise: number }[]) => list.map((p) => `${formatMoney(p.amountPaise)} ${PAYMENT_METHOD_LABELS[p.method]}`).join(" + ");
const clock = (at: string) => new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE }).format(new Date(at));

/** Arrows move between rows, each of which has one main button; Delete acts on the one the cursor is in. */
function useRows(onDelete: (id: string) => void, ready: boolean) {
  const body = useRef<HTMLTableSectionElement>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (!ready || focused.current) return;
    focused.current = true;
    // After the dialog has taken the focus for itself.
    setTimeout(() => body.current?.querySelector<HTMLButtonElement>("button[data-row]")?.focus(), 50);
  }, [ready]);
  const onKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const buttons = [...(body.current?.querySelectorAll<HTMLButtonElement>("button[data-row]") ?? [])];
    const at = buttons.findIndex((b) => b.closest("tr")?.contains(event.target as Node));
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      buttons[Math.max(0, Math.min(buttons.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (event.key === "Delete" && at >= 0) {
      event.preventDefault();
      onDelete(buttons[at]!.dataset.row!);
    }
  };
  return { ref: body, onKeyDown };
}

export function WaitingBills({
  drafts,
  currentId,
  onResume,
  onDiscard,
  onClose,
}: {
  drafts: PosDraft[];
  /** The one on the screen now, if it is one of these. */
  currentId: string;
  onResume: (draft: PosDraft) => void;
  onDiscard: (draft: PosDraft) => void;
  onClose: () => void;
}) {
  const rows = useRows((id) => {
    const draft = drafts.find((d) => d.id === id);
    if (draft) onDiscard(draft);
  }, drafts.length > 0);
  return (
    <Modal open onClose={onClose} title="Waiting bills" description="They hold no stock and have no bill number yet." size="xl">
      {drafts.length === 0 ? (
        <EmptyState compact title="Nothing is waiting" />
      ) : (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Items</th>
                <th className="text-right">Total</th>
                <th className="max-md:hidden">Held by</th>
                <th>Since</th>
                <th />
              </tr>
            </thead>
            <tbody ref={rows.ref} onKeyDown={rows.onKeyDown}>
              {drafts.map((d) => (
                <tr key={d.id}>
                  <td className="min-w-32">
                    <button type="button" data-row={d.id} className="text-left font-semibold" onClick={() => onResume(d)}>
                      {d.customer?.name ?? "Walk-in customer"}
                    </button>
                    {d.customer ? <span className="block text-xs text-slate-500 tabular-nums">{d.customer.phone}</span> : null}
                    {d.id === currentId ? <StatusBadge tone="info">On screen</StatusBadge> : null}
                  </td>
                  <td className="min-w-48">
                    {d.lines.map((l) => `${l.boxes} × ${l.title}`).join(", ")}
                    {d.notes ? <span className="block text-xs text-slate-500">{d.notes}</span> : null}
                  </td>
                  <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(d.totalPaise)}</td>
                  <td className="whitespace-nowrap max-md:hidden">{d.by}</td>
                  <td className="whitespace-nowrap">{formatDateTime(d.at)}</td>
                  <td className="text-right whitespace-nowrap">
                    <Button size="sm" variant="secondary" tabIndex={-1} onClick={() => onResume(d)}>
                      Open
                    </Button>{" "}
                    <Button size="sm" variant="ghost" tabIndex={-1} onClick={() => onDiscard(d)}>
                      Discard
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function TodayBills({ onPrint, onClose }: { onPrint: (doc: InvoiceDoc, format: InvoiceFormat) => void; onClose: () => void }) {
  const { client } = useApp();
  const toast = useToast();
  // Earlier days are here too: a manager may have an older bill to cancel, or one to print again.
  const [day, setDay] = useState(todayIso);
  const today = day === todayIso();
  // As parameters, not in the address: the client seals them.
  const query = useQuery(() => client.get<PosBill[]>("/api/pos/bills", { date: day }), [day], ["orders"]);
  const [cancelling, setCancelling] = useState<PosBill | null>(null);
  const bills = query.data ?? [];
  const can = useCan();
  const management = can("approve.management");
  const mayCancel = (bill: PosBill) => mayCancelBill(bill.at, management);
  // Billing staff take goods back on any bill; the counter on the terms it can cancel one.
  const mayReturn = (bill: PosBill) => can("billing") || mayCancel(bill);
  const [returning, setReturning] = useState<PosBill | null>(null);
  const note = useNotePrint();
  const rows = useRows((id) => {
    const bill = bills.find((b) => b.id === id);
    if (!bill || bill.cancelled) return;
    if (bill.returnedPaise) toast.info("Goods have come back on this bill, so it cannot be cancelled. Return the rest instead.");
    else if (mayCancel(bill)) setCancelling(bill);
    else toast.info(OLD_BILL_NOTE);
  }, bills.length > 0);

  const print = (bill: PosBill, format: InvoiceFormat) =>
    void client
      .get<InvoiceDoc>(`/api/pos/bills/${bill.id}`)
      .then((doc) => onPrint(doc, format))
      .catch((err) => toast.error(errorMessage(err)));

  const sold = bills.filter((b) => !b.cancelled);
  const cameBack = sold.reduce((sum, b) => sum + (b.returnedPaise ?? 0), 0);
  const by = PAYMENT_METHODS.map((method) => ({ method, amountPaise: sold.flatMap((b) => b.payments).reduce((sum, p) => sum + (p.method === method ? p.amountPaise : 0), 0) })).filter((m) => m.amountPaise);

  return (
    <Modal open onClose={onClose} title={today ? "Today's bills" : `Bills of ${formatDay(day)}`} size="full">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Picker aria-label="Day" className="w-44" max={todayIso()} value={day} onChange={(next) => setDay(next || todayIso())} />
        {bills.length ? (
          <p className="text-sm text-slate-600">
            <b className="text-ink">{sold.length}</b> {sold.length === 1 ? "bill" : "bills"} · <b className="text-ink">{formatMoney(sold.reduce((sum, b) => sum + b.totalPaise, 0))}</b>
            {by.map((m) => ` · ${PAYMENT_METHOD_LABELS[m.method]} ${formatMoney(m.amountPaise)}`)}
            {cameBack ? ` · returned ${formatMoney(cameBack)}` : ""}
            {bills.length > sold.length ? ` · ${bills.length - sold.length} cancelled` : ""}
            {management ? null : <span className="block text-xs text-slate-500">You can cancel bills made today. {OLD_BILL_NOTE}.</span>}
          </p>
        ) : null}
      </div>
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {query.loading ? (
        <Loading />
      ) : bills.length === 0 ? (
        <EmptyState compact title={today ? "No bills yet today" : "No bills that day"} />
      ) : (
        <div>
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th className="max-lg:hidden">Invoice</th>
                  <th>Time</th>
                  <th>Customer</th>
                  <th className="max-md:hidden">Items</th>
                  <th className="max-sm:hidden">Paid by</th>
                  <th className="text-right">Total</th>
                  <th className="max-xl:hidden">By</th>
                  <th />
                </tr>
              </thead>
              <tbody ref={rows.ref} onKeyDown={rows.onKeyDown}>
                {bills.map((b) => (
                  <tr key={b.id} className={cn(b.cancelled && "text-slate-500")}>
                    <td className="whitespace-nowrap">
                      <button type="button" data-row={b.id} className="font-semibold" title="Print the receipt" onClick={() => print(b, "receipt")}>
                        {b.billNo}
                      </button>
                      {b.cancelled ? (
                        <span className="block">
                          <StatusBadge tone="error">Cancelled</StatusBadge>
                        </span>
                      ) : null}
                      {b.cancelled && b.onPortal?.length ? (
                        <span className="block text-xs whitespace-normal text-status-error-fg" title={portalWarning(b.onPortal)}>
                          Still on the GST portal
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap max-lg:hidden">
                      {b.invoiceNo}
                      {b.type === "gst" ? <span className="block text-xs text-slate-500">GST invoice</span> : null}
                    </td>
                    <td className="whitespace-nowrap">{clock(b.at)}</td>
                    <td className="min-w-28">
                      {/* A platform order given no customer is named after its order number, which is under the badge. */}
                      {b.platform && b.customerName.endsWith(b.platform.orderId) ? null : b.customerName}
                      {b.phone ? <span className="block text-xs text-slate-500 tabular-nums">{b.phone}</span> : null}
                      {b.platform ? (
                        <span className="block">
                          <StatusBadge tone="info">{PLATFORM_LABELS[b.platform.platform]}</StatusBadge>
                          <span className="block text-xs break-all tabular-nums">{b.platform.orderId}</span>
                        </span>
                      ) : null}
                    </td>
                    <td className="min-w-48 max-md:hidden">
                      {b.summary}
                      {b.cancelReason ? <span className="block text-xs text-status-error-fg">{b.cancelReason}</span> : null}
                    </td>
                    <td className="whitespace-nowrap max-sm:hidden">{returned(b.payments)}</td>
                    <td className={cn("text-right font-semibold whitespace-nowrap tabular-nums", b.cancelled && "line-through")}>
                      {formatMoney(b.totalPaise)}
                      {b.discountPaise ? <span className="block text-xs font-normal text-slate-500">{formatMoney(b.discountPaise)} off</span> : null}
                      {b.freePaise ? (
                        <span className="block text-xs font-normal">
                          <StatusBadge tone="warning">Complimentary {formatMoney(b.freePaise)}</StatusBadge>
                        </span>
                      ) : null}
                      {b.returnedPaise ? <span className="block text-xs font-normal text-status-warning-fg">{formatMoney(b.returnedPaise)} returned</span> : null}
                    </td>
                    <td className="whitespace-nowrap max-xl:hidden">{b.by}</td>
                    <td className="text-right whitespace-nowrap">
                      <Button size="sm" variant="secondary" tabIndex={-1} onClick={() => print(b, "receipt")}>
                        Receipt
                      </Button>{" "}
                      <Button size="sm" variant="ghost" tabIndex={-1} onClick={() => print(b, "a4")}>
                        A4
                      </Button>{" "}
                      {!b.cancelled && mayReturn(b) && (b.returnedPaise ?? 0) < b.totalPaise ? (
                        <Button size="sm" variant="ghost" tabIndex={-1} onClick={() => setReturning(b)}>
                          Return
                        </Button>
                      ) : null}{" "}
                      {b.cancelled || b.returnedPaise ? null : mayCancel(b) ? (
                        <Button size="sm" variant="ghost" tabIndex={-1} onClick={() => setCancelling(b)}>
                          Cancel
                        </Button>
                      ) : (
                        <span className="text-xs text-slate-500" title={OLD_BILL_NOTE}>
                          Manager only
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {cancelling ? <CancelBill bill={cancelling} onClose={() => setCancelling(null)} onDone={query.reload} /> : null}
      {returning ? (
        <SalesReturnDialog
          orderRef={returning.id}
          orderNo={returning.billNo}
          onClose={() => setReturning(null)}
          onDone={(made) => {
            query.reload();
            void note.print("sales", made.id);
          }}
        />
      ) : null}
      {note.sheet}
    </Modal>
  );
}

function CancelBill({ bill, onClose, onDone }: { bill: PosBill; onClose: () => void; onDone: () => void }) {
  const { client } = useApp();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const { save, busy, error, fields } = useSave();
  const submit = () =>
    void save(async () => {
      const { refund } = await client.post<PosCancelled>(`/api/pos/bills/${bill.id}/cancel`, { reason });
      // Stays until closed: the money still has to be handed back, or the platform's order cancelled as well.
      if (bill.platform) toast.info(`Hand over no money for ${bill.billNo}. Cancel order ${bill.platform.orderId} on ${PLATFORM_LABELS[bill.platform.platform]} as well.`, { duration: 0 });
      else if (refund.length) toast.info(`Give back ${returned(refund)} for ${bill.billNo}`, { duration: 0 });
      onDone();
      onClose();
    }, `Bill ${bill.billNo} cancelled`);
  return (
    <FormDialog title={`Cancel bill ${bill.billNo}`} submit="Cancel the bill" danger busy={busy} error={error} onClose={onClose} onSubmit={submit}>
      <p className="text-sm text-slate-600">
        The invoice is voided and the items go back into stock.{" "}
        {bill.platform ? (
          <>
            <b className="text-ink">{formatMoney(bill.totalPaise)}</b> is no longer due from {PLATFORM_LABELS[bill.platform.platform]}; no money is handed over here.
          </>
        ) : (
          <>
            <b className="text-ink">{returned(bill.payments) || "Nothing"}</b> goes back to {bill.customerName}.
          </>
        )}
      </p>
      {bill.onPortal?.length ? <Notice tone="warning">This bill is on a government portal. {portalWarning(bill.onPortal)}</Notice> : null}
      <Field label="Why" htmlFor="cancel-reason" error={fields.reason}>
        <Input
          id="cancel-reason"
          autoFocus
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            submit();
          }}
        />
      </Field>
    </FormDialog>
  );
}
