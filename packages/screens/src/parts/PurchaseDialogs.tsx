/** The dialogs of purchasing: a supplier, goods arriving, a payment and the supplier's bill. */
import { useState } from "react";
import {
  GSTIN_PATTERN,
  GST_STATES,
  SUPPLIER_PAYMENT_METHODS,
  SUPPLIER_PAYMENT_METHOD_LABELS,
  amountFor,
  formatMoney,
  formatQty,
  gstinState,
  todayIso,
  type PurchaseDetail,
  type Supplier,
  type SupplierPaymentMethod,
  type SupplierRow,
} from "@hetal/core";
import { Combobox, Field, Input, Picker, SegmentedControl, Switch, Textarea } from "@hetal/ui";
import { useApp } from "../context";
import { FormDialog, hasMouse, moneyText, toPaise, useSave } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";
import { QtyInput, parseQty, qtyText, rupeeText } from "./purchaseShared";
import { RecordModal } from "./RecordModal";

/* ---------------------------------------------------------------- supplier */

export interface SupplierValues {
  id?: string;
  name: string;
  phone: string;
  gstin: string;
  stateCode: string;
  contactName: string;
  email: string;
  address: string;
  notes: string;
  isActive: boolean;
}

export const blankSupplier = (stateCode: string): SupplierValues => ({ name: "", phone: "", gstin: "", stateCode, contactName: "", email: "", address: "", notes: "", isActive: true });

export const supplierValues = ({ ref, name, phone, gstin, stateCode, contactName, email, address, notes, isActive }: Supplier): SupplierValues => ({
  id: ref,
  name,
  phone,
  gstin,
  stateCode,
  contactName,
  email,
  address,
  notes,
  isActive,
});

const STATE_OPTIONS = Object.entries(GST_STATES).map(([value, label]) => ({ value, label, hint: value }));

export function SupplierDialog({ supplier, onClose, onSaved }: { supplier: SupplierValues; onClose: () => void; onSaved: (saved: SupplierRow) => void }) {
  const { client } = useApp();
  const isNew = !supplier.id;
  const save = async ({ id, ...body }: SupplierValues) => {
    onSaved(id ? await client.patch<SupplierRow>(`/api/suppliers/${id}`, body) : await client.post<SupplierRow>("/api/suppliers", body));
  };

  return (
    <RecordModal title={isNew ? "Add supplier" : `Edit ${supplier.name}`} initial={supplier} onClose={onClose} save={save}>
      {(v, set, errors) => {
        const fromGstin = gstinState(v.gstin);
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" htmlFor="s-name" error={errors.name}>
                <Input id="s-name" autoFocus={hasMouse()} value={v.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Phone" htmlFor="s-phone" optional error={errors.phone}>
                <Input id="s-phone" type="tel" inputMode="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} />
              </Field>
              <Field label="GSTIN" htmlFor="s-gstin" optional hint="Leave empty if not registered" error={errors.gstin ?? (v.gstin.length === 15 && !GSTIN_PATTERN.test(v.gstin) ? "This GSTIN does not look right" : undefined)}>
                <Input id="s-gstin" autoCapitalize="characters" maxLength={15} value={v.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase().trim() })} />
              </Field>
              <Field label="State" htmlFor="s-state" hint={fromGstin ? "From the GSTIN" : "Decides CGST and SGST, or IGST"} error={errors.stateCode}>
                <Combobox id="s-state" searchable disabled={Boolean(fromGstin)} value={fromGstin || v.stateCode} options={STATE_OPTIONS} onChange={(stateCode) => set({ stateCode })} />
              </Field>
            </div>
            <MoreDetails startOpen={Boolean(supplier.contactName || supplier.email || supplier.address || supplier.notes) || !supplier.isActive} forceOpen={Boolean(errors.contactName || errors.email || errors.address || errors.notes)}>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Contact person" htmlFor="s-contact" optional error={errors.contactName}>
                  <Input id="s-contact" value={v.contactName} onChange={(e) => set({ contactName: e.target.value })} />
                </Field>
                <Field label="E-mail" htmlFor="s-email" optional error={errors.email}>
                  <Input id="s-email" type="email" inputMode="email" value={v.email} onChange={(e) => set({ email: e.target.value })} />
                </Field>
                <Field label="Address" htmlFor="s-address" optional error={errors.address}>
                  <Textarea id="s-address" rows={2} value={v.address} onChange={(e) => set({ address: e.target.value })} />
                </Field>
                <Field label="Notes" htmlFor="s-notes" optional error={errors.notes}>
                  <Textarea id="s-notes" rows={2} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
                </Field>
              </div>
              {isNew ? null : <Switch size="sm" label="Buying from them" checked={v.isActive} onChange={(isActive) => set({ isActive })} />}
            </MoreDetails>
          </>
        );
      }}
    </RecordModal>
  );
}

/* ---------------------------------------------------------------- goods arriving */

interface Arriving {
  id: string;
  qty: string;
  rate: string;
  expiresOn: string;
  /** Received when the dialog opened, so nothing is received twice. */
  before: number;
}

export function ReceiveDialog({ purchase, onClose, onDone }: { purchase: PurchaseDetail; onClose: () => void; onDone: (updated: PurchaseDetail) => void }) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const today = todayIso();
  const [rows, setRows] = useState<Arriving[]>(() =>
    purchase.lines.filter((l) => l.receivedQty < l.qty).map((l) => ({ id: l.id, qty: qtyText(l.qty - l.receivedQty, l.unit), rate: rupeeText(l.ratePaise), expiresOn: "", before: l.receivedQty })),
  );
  const [receivedOn, setReceivedOn] = useState(today);
  const [billNo, setBillNo] = useState(purchase.billNo);
  const [billDate, setBillDate] = useState(purchase.billDate ?? "");
  const change = (id: string, patch: Partial<Arriving>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const lineOf = (id: string) => purchase.lines.find((l) => l.id === id);
  const arriving = rows.flatMap((r) => {
    const line = lineOf(r.id);
    const qty = line ? parseQty(r.qty, line.unit) : 0;
    return line && qty ? [{ r, line, qty }] : [];
  });
  const value = arriving.reduce((sum, a) => sum + amountFor(a.qty, a.line.receivedQty ? a.line.ratePaise : toPaise(a.r.rate), a.line.unit), 0);
  const unreadable = rows.find((r) => r.qty.trim() && !parseQty(r.qty, lineOf(r.id)?.unit ?? "count") && Number(r.qty) !== 0);
  // Someone else received part of it while this was open.
  const stale = rows.some((r) => (lineOf(r.id)?.receivedQty ?? r.before) !== r.before);

  const submit = () =>
    void save(async () => {
      const updated = await client.post<PurchaseDetail>(`/api/purchases/${purchase.ref}/actions`, {
        action: "receive",
        receivedOn,
        billNo,
        billDate: billDate || null,
        lines: arriving.map((a) => ({ id: a.r.id, qty: a.qty, before: a.r.before, ratePaise: a.line.receivedQty ? undefined : toPaise(a.r.rate), expiresOn: a.r.expiresOn || null })),
      });
      onDone(updated);
      onClose();
    }, "Received into stock");

  return (
    <FormDialog
      size="lg"
      title={`Receive ${purchase.purchaseNo}${purchase.supplierName ? ` from ${purchase.supplierName}` : ""}`}
      submit={`Receive ${formatMoney(value)} of goods`}
      busy={busy}
      error={error ?? (stale ? "This purchase changed while you were here. Close and open Receive again." : unreadable ? "Check the quantity: a number, like 2, 1.5 kg or 500g." : null)}
      disabled={!arriving.length || stale || Boolean(unreadable)}
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="text-xs text-slate-500">Change a quantity if less or more came; clear it for what has not arrived. Enter moves on.</p>
      <div className="divide-y divide-border rounded-card ring-1 ring-border">
        {rows.map((r, i) => {
          const line = lineOf(r.id);
          if (!line) return null;
          const qty = parseQty(r.qty, line.unit);
          const more = qty - (line.qty - line.receivedQty);
          return (
            <div key={r.id} className="grid grid-cols-3 items-start gap-2 p-2 sm:grid-cols-[minmax(0,1fr)_7rem_7rem_9.5rem]">
              <div className="col-span-3 min-w-0 sm:col-span-1">
                <p className="truncate text-sm font-semibold">{line.name}</p>
                <p className="text-xs text-slate-500">
                  Ordered {formatQty(line.qty, line.unit)}
                  {line.receivedQty ? ` · ${formatQty(line.receivedQty, line.unit)} already in` : ""}
                </p>
                {more > 0 ? <p className="text-xs font-medium text-status-warning-fg">{formatQty(more, line.unit)} more than ordered: the total goes up</p> : null}
              </div>
              <label className="block text-xs text-slate-500">
                Arrived
                <QtyInput autoFocus={i === 0 && hasMouse()} label={`${line.name}: quantity arrived`} unit={line.unit} value={r.qty} onChange={(next) => change(r.id, { qty: next })} invalid={Boolean(fields[`lines.${i}.qty`])} />
              </label>
              <label className="block text-xs text-slate-500">
                Rate ₹
                <Input
                  aria-label={`${line.name}: rate before GST`}
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  disabled={line.receivedQty > 0}
                  title={line.receivedQty ? "Part has arrived at this rate" : "Before GST"}
                  value={r.rate}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => change(r.id, { rate: moneyText(e.target.value) })}
                />
              </label>
              <label className="block text-xs text-slate-500">
                Expires (optional)
                <Picker aria-label={`${line.name}: expiry date`} placeholder="25/1, +7" min={today} value={r.expiresOn} onChange={(expiresOn) => change(r.id, { expiresOn })} />
              </label>
            </div>
          );
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Received on" htmlFor="r-on" error={fields.receivedOn}>
          <Picker id="r-on" aria-label="Received on" max={today} clearable={false} value={receivedOn} onChange={(next) => next && setReceivedOn(next)} />
        </Field>
        <Field label="Supplier's bill no." htmlFor="r-bill" optional error={fields.billNo}>
          <Input id="r-bill" value={billNo} onChange={(e) => setBillNo(e.target.value)} />
        </Field>
        <Field label="Bill date" htmlFor="r-billdate" optional error={fields.billDate}>
          <Picker id="r-billdate" aria-label="Bill date" max={today} value={billDate} onChange={setBillDate} />
        </Field>
      </div>
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- payment */

export const PAY_OPTIONS = SUPPLIER_PAYMENT_METHODS.map((m) => ({ value: m, label: m === "bank" ? "Bank" : SUPPLIER_PAYMENT_METHOD_LABELS[m] }));

export interface PaymentValues {
  method: SupplierPaymentMethod;
  amountPaise: number;
  paidOn: string;
  reference: string;
}

export function PayDialog({ title, owedPaise, note, onPay, onClose }: { title: string; owedPaise: number; note?: string; onPay: (payment: PaymentValues) => Promise<unknown>; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const today = todayIso();
  const [amount, setAmount] = useState(rupeeText(owedPaise));
  const [method, setMethod] = useState<SupplierPaymentMethod>("cash");
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const paise = toPaise(amount);

  return (
    <FormDialog
      title={title}
      submit={paise ? `Record ${formatMoney(paise)}` : "Record payment"}
      busy={busy}
      error={error}
      disabled={!paise}
      onClose={onClose}
      onSubmit={() =>
        void save(async () => {
          await onPay({ method, amountPaise: paise, paidOn, reference });
          onClose();
        }, "Payment recorded")
      }
    >
      {note ? <p className="text-sm text-slate-600">{note}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount ₹" htmlFor="p-amount" error={fields.amountPaise}>
          <Input id="p-amount" inputMode="decimal" autoFocus={hasMouse()} className="tabular-nums" value={amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(moneyText(e.target.value))} />
        </Field>
        <Field label="Paid on" htmlFor="p-date" error={fields.paidOn}>
          <Picker id="p-date" aria-label="Paid on" max={today} clearable={false} value={paidOn} onChange={(next) => next && setPaidOn(next)} />
        </Field>
      </div>
      <SegmentedControl label="How it was paid" fullWidth value={method} onChange={setMethod} options={PAY_OPTIONS} />
      <MoreDetails>
        <Field label="Reference" htmlFor="p-ref" hint="UTR or cheque number" optional error={fields.reference}>
          <Input id="p-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </MoreDetails>
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- the supplier's bill */

export function BillDialog({ purchase, onClose, onDone }: { purchase: PurchaseDetail; onClose: () => void; onDone: (updated: PurchaseDetail) => void }) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const [billNo, setBillNo] = useState(purchase.billNo);
  const [billDate, setBillDate] = useState(purchase.billDate ?? "");
  const [notes, setNotes] = useState(purchase.notes);
  return (
    <FormDialog
      title={`Bill and notes of ${purchase.purchaseNo}`}
      submit="Save"
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() =>
        void save(async () => {
          onDone(await client.post<PurchaseDetail>(`/api/purchases/${purchase.ref}/actions`, { action: "bill", billNo, billDate: billDate || null, notes }));
          onClose();
        }, "Saved")
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Supplier's bill no." htmlFor="b-no" optional error={fields.billNo}>
          <Input id="b-no" autoFocus={hasMouse()} value={billNo} onChange={(e) => setBillNo(e.target.value)} />
        </Field>
        <Field label="Bill date" htmlFor="b-date" optional error={fields.billDate}>
          <Picker id="b-date" aria-label="Bill date" max={todayIso()} value={billDate} onChange={setBillDate} />
        </Field>
      </div>
      <Field label="Notes" htmlFor="b-notes" optional error={fields.notes}>
        <Textarea id="b-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
