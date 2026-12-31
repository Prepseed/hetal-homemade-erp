/**
 * Taking goods back. A sales return picks the boxes coming back and says how any money paid for them is handed over; a
 * purchase return sends received stock back to the supplier. The figures shown are the ones the server will work out.
 */
import { useState } from "react";
import {
  PAYMENT_METHOD_LABELS,
  PLATFORM_LABELS,
  SHOP_PAYMENT_METHODS,
  deliveryReturned,
  formatMoney,
  formatQty,
  purchaseReturnValue,
  returnShare,
  type PaymentMethod,
  type PurchaseReturn,
  type PurchaseReturnable,
  type SalesReturn,
  type SalesReturnable,
} from "@hetal/core";
import { Button, Checkbox, Field, Input, Notice, SegmentedControl, useToast } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { FormDialog, useSave } from "./FormDialog";
import { LoadError, Loading } from "./shared";
import { QtyInput, parseQty, qtyText } from "./stockInput";

export function SalesReturnDialog({ orderRef, orderNo, onClose, onDone }: { orderRef: string; orderNo: string; onClose: () => void; onDone: (note: SalesReturn) => void }) {
  const { client } = useApp();
  const toast = useToast();
  const query = useQuery(() => client.get<SalesReturnable>(`/api/orders/${orderRef}/returns`), [orderRef]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState(false);
  const [returnDelivery, setReturnDelivery] = useState(false);
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const { save, busy, error, fields } = useSave();

  const data = query.data;
  const lines = (data?.lines ?? []).map((line) => {
    const left = line.qty - line.returnedQty;
    const qty = Number(typed[line.lineId] || 0);
    const over = qty > left;
    return { ...line, left, asked: qty, over, value: qty && !over ? returnShare(line.valuePaise, line.qty, line.returnedQty, qty) : 0 };
  });
  const chosen = lines.filter((l) => l.asked > 0);
  // The delivery charge, when it is given back, goes in proportion to the goods, as the server works it out.
  const delivery = data && returnDelivery && !chosen.some((l) => l.over) ? deliveryReturned(data.deliveryPaise, data.lines, new Map(chosen.map((l) => [l.lineId, l.asked]))) : 0;
  const value = chosen.reduce((sum, l) => sum + l.value, 0) + delivery;
  const refund = Math.max(0, value - (data?.duePaise ?? 0));
  // A platform took the customer's money, so it is the one that gives it back.
  const platform = data?.platform;
  const charge = platform ? "parcel charge" : "delivery charge";
  const ready = Boolean(data) && !data!.blocked && chosen.length > 0 && !chosen.some((l) => l.over) && reason.trim().length >= 3 && (!refund || Boolean(method) || Boolean(platform));

  const submit = () =>
    void save(async () => {
      const note = await client
        .post<SalesReturn>(`/api/orders/${orderRef}/returns`, {
          lines: chosen.map((l) => ({ lineId: l.lineId, qty: l.asked, before: l.returnedQty })),
          reason,
          restock,
          returnDelivery,
          refundMethod: refund && method && !platform ? method : null,
        })
        .catch((err: unknown) => {
          // Somebody else may have returned some of it: show what is left now.
          query.reload();
          throw err;
        });
      // Stays until closed: the money still has to be handed over.
      if (note.refundPaise && note.refundMethod) {
        const amount = formatMoney(note.refundPaise);
        const by = PAYMENT_METHOD_LABELS[note.refundMethod];
        if (platform) toast.info(`${by} takes back ${amount} for ${note.returnNo}. Hand over no money here.`, { duration: 0 });
        else toast.info(`Give back ${amount} by ${by} for ${note.returnNo}`, { duration: 0 });
      }
      onDone(note);
      onClose();
    }, "Credit note made");

  return (
    <FormDialog title={`Return goods · ${orderNo}`} submit="Make credit note" danger size="lg" busy={busy} error={error} disabled={!ready} onClose={onClose} onSubmit={submit}>
      {query.error && !data ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {!data && !query.error ? <Loading /> : null}
      {data?.blocked ? <Notice tone="warning">{data.blocked}</Notice> : null}
      {data && !data.blocked ? (
        <>
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">Billed</th>
                  <th className="text-right max-sm:hidden">Came back</th>
                  <th>Coming back now</th>
                  <th className="text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.lineId}>
                    <td className="min-w-32 font-semibold">
                      {l.name}
                      {l.detail ? <span className="block text-xs font-normal text-slate-500">{l.detail}</span> : null}
                    </td>
                    <td className="text-right tabular-nums">{l.qty}</td>
                    <td className="text-right tabular-nums max-sm:hidden">{l.returnedQty || "—"}</td>
                    <td>
                      {l.left ? (
                        <span className="flex items-center gap-1">
                          <Input
                            aria-label={`${l.name} coming back`}
                            inputMode="numeric"
                            autoComplete="off"
                            autoFocus={i === 0}
                            className="w-20 text-right tabular-nums"
                            invalid={l.over}
                            value={typed[l.lineId] ?? ""}
                            onChange={(e) => setTyped({ ...typed, [l.lineId]: e.target.value.replace(/\D/g, "") })}
                          />
                          <Button type="button" size="sm" variant="ghost" tabIndex={-1} onClick={() => setTyped({ ...typed, [l.lineId]: String(l.left) })}>
                            All {l.left}
                          </Button>
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">All came back</span>
                      )}
                    </td>
                    <td className="text-right whitespace-nowrap tabular-nums">{l.value ? formatMoney(l.value) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {fields.lines ? <Notice tone="error">{fields.lines}</Notice> : null}

          <Field label="Why it came back" htmlFor="return-reason" error={fields.reason}>
            <Input id="return-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Checkbox label="Put the sweets back into stock" checked={restock} onChange={(e) => setRestock(e.target.checked)} />
          {data.deliveryPaise ? <Checkbox label={`Give back the ${charge} too (${formatMoney(data.deliveryPaise)}, in proportion)`} checked={returnDelivery} onChange={(e) => setReturnDelivery(e.target.checked)} /> : null}

          {value ? (
            <p className="text-sm">
              Credit note of <b className="tabular-nums">{formatMoney(value)}</b>
              {delivery ? `, ${formatMoney(delivery)} of it ${charge}` : ""}.{" "}
              {refund ? (
                <>
                  <b className="tabular-nums">{formatMoney(refund)}</b> {platform ? `is taken back by ${PLATFORM_LABELS[platform]}; hand over no money` : "is handed back"}
                  {value > refund ? `, ${formatMoney(value - refund)} comes off what is due` : ""}.
                </>
              ) : (
                "It comes off what is due; no money is handed back."
              )}
            </p>
          ) : null}
          {refund && !platform ? (
            <Field label="How the money is given back" error={fields.refundMethod}>
              <SegmentedControl<PaymentMethod | ""> label="Refund by" fullWidth wrap value={method} onChange={setMethod} options={SHOP_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
            </Field>
          ) : null}
        </>
      ) : null}
    </FormDialog>
  );
}

export function PurchaseReturnDialog({ purchaseRef, purchaseNo, onClose, onDone }: { purchaseRef: string; purchaseNo: string; onClose: () => void; onDone: (note: PurchaseReturn) => void }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<PurchaseReturnable>(`/api/purchases/${purchaseRef}/returns`), [purchaseRef], ["purchases", "stock"]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const { save, busy, error, fields } = useSave();

  const data = query.data;
  const lines = (data?.lines ?? []).map((line) => {
    // Only what is both still unreturned and still on the shelf can go.
    const most = Math.max(0, Math.min(line.receivedQty - line.returnedQty, line.onHandQty));
    const qty = parseQty(typed[line.lineId] ?? "", line.unit) ?? 0;
    const over = qty > most;
    return { ...line, most, asked: qty, over, value: qty && !over ? purchaseReturnValue(line, line.returnedQty, qty).amountPaise : 0 };
  });
  const chosen = lines.filter((l) => l.asked > 0);
  const value = chosen.reduce((sum, l) => sum + l.value, 0);
  const ready = Boolean(data) && !data!.blocked && chosen.length > 0 && !chosen.some((l) => l.over) && reason.trim().length >= 3;

  const submit = () =>
    void save(async () => {
      const note = await client.post<PurchaseReturn>(`/api/purchases/${purchaseRef}/returns`, {
        lines: chosen.map((l) => ({ lineId: l.lineId, qty: l.asked, before: l.returnedQty })),
        reason,
      });
      onDone(note);
      onClose();
    }, "Debit note made");

  return (
    <FormDialog title={`Send goods back · ${purchaseNo}`} submit="Make debit note" danger size="lg" busy={busy} error={error} disabled={!ready} onClose={onClose} onSubmit={submit}>
      {query.error && !data ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {!data && !query.error ? <Loading /> : null}
      {data?.blocked ? <Notice tone="warning">{data.blocked}</Notice> : null}
      {data && !data.blocked ? (
        <>
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">Received</th>
                  <th className="text-right max-sm:hidden">Sent back</th>
                  <th className="text-right max-sm:hidden">In stock</th>
                  <th>Sending back now</th>
                  <th className="text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.lineId}>
                    <td className="min-w-32 font-semibold">{l.name}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">{formatQty(l.receivedQty, l.unit)}</td>
                    <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{l.returnedQty ? formatQty(l.returnedQty, l.unit) : "—"}</td>
                    <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{formatQty(l.onHandQty, l.unit)}</td>
                    <td>
                      {l.most ? (
                        <span className="flex items-center gap-1">
                          <span className="w-28">
                            <QtyInput
                              unit={l.unit}
                              aria-label={`${l.name} going back`}
                              autoFocus={i === 0}
                              invalid={l.over}
                              value={typed[l.lineId] ?? ""}
                              onChange={(text) => setTyped({ ...typed, [l.lineId]: text })}
                            />
                          </span>
                          <Button type="button" size="sm" variant="ghost" tabIndex={-1} onClick={() => setTyped({ ...typed, [l.lineId]: qtyText(l.most, l.unit) })}>
                            All
                          </Button>
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">{l.returnedQty >= l.receivedQty ? "All sent back" : "None in stock"}</span>
                      )}
                    </td>
                    <td className="text-right whitespace-nowrap tabular-nums">{l.value ? formatMoney(l.value) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {fields.lines ? <Notice tone="error">{fields.lines}</Notice> : null}

          <Field label="Why it is sent back" htmlFor="return-reason" error={fields.reason}>
            <Input id="return-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {value ? (
            <p className="text-sm">
              Debit note of <b className="tabular-nums">{formatMoney(value)}</b>, GST included. It comes off what is owed to the supplier; anything already paid for these stays with them as credit.
            </p>
          ) : null}
        </>
      ) : null}
    </FormDialog>
  );
}
