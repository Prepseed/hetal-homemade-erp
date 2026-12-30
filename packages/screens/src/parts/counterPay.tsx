/**
 * Taking the money: discount, how it is paid (and the change for cash), and whether it is a cash bill or a GST invoice.
 * For exact cash it is Ctrl+Enter, then Enter.
 */
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError, errorMessage } from "@hetal/core/client";
import {
  GST_STATES,
  INVOICE_TYPES,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  SHORT_STOCK,
  formatMoney,
  gstinState,
  invoiceBuyerSchema,
  type InvoiceType,
  type PaymentMethod,
  type PosCustomer,
  type PosFinaliseInput,
} from "@hetal/core";
import { Button, Checkbox, Combobox, Field, Input, Kbd, Modal, Notice, SegmentedControl, cn, enterAdvance, keyLabel, useConfirm } from "@hetal/ui";
import { useRemembered } from "../context";
import { moneyText, toPaise, useGoToInvalid } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";

type Method = PaymentMethod | "split";
/** In the order of their keys, Alt+1 to Alt+5. */
const METHODS: Method[] = ["cash", "upi", "card", "paytm", "split"];
const label = (m: Method) => (m === "split" ? "Split" : PAYMENT_METHOD_LABELS[m]);
const rupees = (paise: number) => String(paise / 100);

export type Payment = Pick<PosFinaliseInput, "payments" | "discountPaise" | "discountReason" | "buyer" | "allowShort" | "totalPaise" | "notes">;

export function PayDialog({
  itemsPaise,
  savedPaise,
  customer,
  notes: held,
  shortages,
  canDiscount,
  shopState,
  onPay,
  onClose,
}: {
  itemsPaise: number;
  /** Taken off by offers. */
  savedPaise: number;
  customer: PosCustomer | null;
  notes: string;
  /** What this bill would take from stock that is set aside or not there. */
  shortages: string[];
  canDiscount: boolean;
  shopState: string;
  onPay: (payment: Payment, change: number, print: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const formId = useId();
  const confirm = useConfirm();
  const business = Boolean(customer && (customer.kind === "business" || customer.gstin));
  const [discountText, setDiscount] = useState("");
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [cash, setCash] = useState("");
  const [split, setSplit] = useState<Record<Exclude<PaymentMethod, "cash">, string>>({ upi: "", card: "", paytm: "" });
  const [reference, setReference] = useState("");
  const [type, setType] = useState<InvoiceType>(business ? "gst" : "cash");
  const [name, setName] = useState(customer?.name ?? "");
  const [company, setCompany] = useState(customer?.companyName || (business ? (customer?.name ?? "") : ""));
  const [gstin, setGstin] = useState(customer?.gstin ?? "");
  const [address, setAddress] = useState(customer?.address ?? "");
  const [stateCode, setStateCode] = useState(customer?.stateCode ?? "");
  const [notes, setNotes] = useState(held);
  const [print, setPrint] = useRemembered<"yes" | "no">("counter-print", "yes");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const running = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  useGoToInvalid(form, fields);

  const discount = canDiscount ? toPaise(discountText) : 0;
  const total = Math.max(0, itemsPaise - discount);

  // What goes on the bill by each way of paying, and what is handed back from the cash.
  const others = method === "split" ? PAYMENT_METHODS.flatMap((m) => (m === "cash" || !toPaise(split[m]) ? [] : [{ method: m, amountPaise: toPaise(split[m]), reference: "" }])) : [];
  const rest = total - others.reduce((sum, p) => sum + p.amountPaise, 0);
  const takesCash = method === "cash" || method === "split";
  // Nothing typed: the exact amount.
  const given = !takesCash ? 0 : cash.trim() ? toPaise(cash) : Math.max(0, rest);
  const change = takesCash ? Math.max(0, given - Math.max(0, rest)) : 0;
  const problem =
    discount > itemsPaise
      ? `The discount cannot be more than ${formatMoney(itemsPaise)}`
      : rest < 0
        ? `UPI, card and Paytm add up to ${formatMoney(-rest)} more than the bill`
        : takesCash && given < rest
          ? `${formatMoney(rest - given)} still to pay`
          : "";
  const payments = takesCash
    ? [...(rest > 0 ? [{ method: "cash" as const, amountPaise: rest, reference: "" }] : []), ...others]
    : total
      ? [{ method: method as PaymentMethod, amountPaise: total, reference: reference.trim() }]
      : [];

  const supply = (type === "gst" ? gstinState(gstin) : "") || stateCode || shopState;

  const focusOn = (selector: string) => setTimeout(() => (form.current?.querySelector<HTMLInputElement>(selector) ?? submitButton.current)?.focus(), 0);
  const chooseMethod = (next: Method) => {
    setMethod(next);
    focusOn(next === "cash" ? "[data-cash]" : next === "split" ? "[data-split]" : "[data-none]");
  };
  const chooseType = (next: InvoiceType) => {
    setType(next);
    if (next === "gst") focusOn("[data-company]");
  };

  const submit = async () => {
    if (running.current) return;
    setError("");
    setFields({});
    if (problem) return setError(problem);
    if (discount && reason.trim().length < 3) return setFields({ discountReason: "Say why the discount is given" });
    const isGst = type === "gst";
    const buyer = { type, name: name.trim(), company: isGst ? company.trim() : "", gstin: isGst ? gstin.trim().toUpperCase() : "", address: address.trim(), stateCode: isGst ? "" : stateCode };
    const checked = invoiceBuyerSchema.safeParse(buyer);
    if (!checked.success) return setFields(Object.fromEntries(checked.error.issues.map((i) => [String(i.path[0]), i.message])));

    running.current = true;
    setBusy(true);
    const pay = (allowShort: boolean) =>
      onPay({ payments, discountPaise: discount, discountReason: discount ? reason.trim() : "", buyer, totalPaise: total, allowShort, notes: notes.trim() }, change, print === "yes");
    const agreed = (list: string) =>
      confirm({ title: "Sell this stock?", message: `${list}\n\nSell it anyway?`, confirmLabel: "Sell anyway", cancelLabel: "Go back" });
    try {
      if (shortages.length && !(await agreed(shortages.join("\n")))) return;
      try {
        await pay(shortages.length > 0);
      } catch (err) {
        // The stock moved since the screen last read it: ask with the server's figures.
        if (!(err instanceof ApiError && err.code === SHORT_STOCK)) throw err;
        if (await agreed(err.message)) await pay(true);
      }
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError) setFields(err.fields);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    const target = event.target as HTMLElement;
    const command = event.ctrlKey || event.metaKey;
    const digit = event.altKey ? /^(?:Digit|Numpad)([1-5])$/.exec(event.code)?.[1] : undefined;
    if (digit) {
      event.preventDefault();
      return chooseMethod(METHODS[Number(digit) - 1]!);
    }
    if (event.altKey && event.code === "KeyG") {
      event.preventDefault();
      return chooseType(type === "gst" ? "cash" : "gst");
    }
    // The browser's own save and print must not come up over a bill.
    if (command && ["s", "p"].includes(event.key.toLowerCase())) return event.preventDefault();
    if (event.defaultPrevented) return;
    if (event.key === "Enter" && (command || target.dataset.cash !== undefined || target.dataset.none !== undefined)) {
      event.preventDefault();
      return void submit();
    }
    enterAdvance(event);
  };

  const money = (value: string, onChange: (value: string) => void, props: Record<string, unknown>) => (
    <Input inputMode="decimal" className="w-32 text-right font-semibold tabular-nums" value={value} onFocus={(e) => e.target.select()} onChange={(e) => onChange(moneyText(e.target.value))} {...props} />
  );

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      size="lg"
      title="Take payment"
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button ref={submitButton} type="submit" form={formId} disabled={busy}>
            {busy ? "Saving…" : `Bill ${formatMoney(total)}`} <Kbd className="pointer-coarse:hidden">{keyLabel("ctrl+enter")}</Kbd>
          </Button>
        </>
      }
    >
      <form
        ref={form}
        id={formId}
        className="space-y-3"
        onKeyDown={onKeyDown}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-card bg-surface-sunken px-3 py-2">
          <p className="text-sm text-slate-600">
            {customer?.name ?? "Walk-in customer"} · items {formatMoney(itemsPaise)}
            {savedPaise > 0 ? ` · offers saved ${formatMoney(savedPaise)}` : ""}
            {discount ? ` · discount ${formatMoney(discount)}` : ""}
          </p>
          <p className="ml-auto text-2xl font-bold tabular-nums">{formatMoney(total)}</p>
        </div>

        {shortages.length ? (
          <Notice tone="warning">
            <span className="whitespace-pre-line">{shortages.join("\n")}</span>
          </Notice>
        ) : null}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl label="Paid by" value={method} options={METHODS.map((m) => ({ value: m, label: label(m) }))} onChange={chooseMethod} />
            <span className="text-xs text-slate-500 pointer-coarse:hidden">{keyLabel("alt+1")} to 5</span>
          </div>

          {method === "split" ? (
            <div className="flex flex-wrap items-end gap-2">
              {(["upi", "card", "paytm"] as const).map((m, i) => (
                <Field key={m} label={PAYMENT_METHOD_LABELS[m]} htmlFor={`pay-${m}`}>
                  {money(split[m], (value) => setSplit((was) => ({ ...was, [m]: value })), { id: `pay-${m}`, "data-split": i === 0 ? "" : undefined, placeholder: "0" })}
                </Field>
              ))}
              <Field label="Cash received" htmlFor="pay-cash" hint={undefined}>
                {money(cash, setCash, { id: "pay-cash", "data-cash": "", placeholder: rupees(Math.max(0, rest)) })}
              </Field>
            </div>
          ) : method === "cash" ? (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Cash received" htmlFor="pay-cash">
                {money(cash, setCash, { id: "pay-cash", "data-cash": "", autoFocus: true, placeholder: rupees(total) })}
              </Field>
              {[...new Set([Math.ceil(total / 10_000) * 10_000, Math.ceil(total / 50_000) * 50_000])]
                .filter((note) => note > total)
                .map((note) => (
                  <Button key={note} type="button" variant="secondary" tabIndex={-1} onClick={() => setCash(rupees(note))}>
                    {formatMoney(note)}
                  </Button>
                ))}
            </div>
          ) : (
            <Field label="Reference (optional)" htmlFor="pay-ref" className="max-w-xs">
              <Input id="pay-ref" data-none="" maxLength={80} placeholder={`${label(method)} reference`} value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
          )}

          {takesCash ? (
            <p className={cn("text-lg font-bold tabular-nums", problem ? "text-status-warning-fg" : change ? "text-status-success-fg" : "text-slate-400")}>
              {problem || `Change to return ${formatMoney(change)}`}
            </p>
          ) : null}
        </div>

        {canDiscount ? (
          <div className="flex flex-wrap items-start gap-2">
            <Field label="Discount ₹" htmlFor="pay-discount">
              {money(discountText, setDiscount, { id: "pay-discount", placeholder: "0" })}
            </Field>
            {discount ? (
              <Field label="Why" htmlFor="pay-reason" className="min-w-48 flex-1" error={fields.discountReason}>
                <Input id="pay-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl label="Kind of bill" value={type} options={INVOICE_TYPES.map((t) => ({ value: t, label: t === "gst" ? "GST invoice" : "Cash bill" }))} onChange={chooseType} />
          <Kbd className="pointer-coarse:hidden">{keyLabel("alt+g")}</Kbd>
          <span className="text-xs text-slate-500">
            {GST_STATES[supply] ?? supply} · {supply === shopState ? "CGST + SGST" : "IGST"}
          </span>
        </div>

        {type === "gst" ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Company name" htmlFor="pay-company" error={fields.company}>
              <Input id="pay-company" data-company="" maxLength={160} value={company} onChange={(e) => setCompany(e.target.value)} />
            </Field>
            <Field label="GSTIN" htmlFor="pay-gstin" error={fields.gstin}>
              <Input id="pay-gstin" maxLength={15} className="uppercase" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
            </Field>
            <Field label="Address" htmlFor="pay-address" className="sm:col-span-2">
              <Input id="pay-address" maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
            </Field>
          </div>
        ) : null}

        <MoreDetails forceOpen={Boolean(fields.name || fields.address || fields.stateCode)}>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Name on the bill" htmlFor="pay-name">
              <Input id="pay-name" maxLength={120} placeholder={customer?.name ?? "Walk-in customer"} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            {type === "cash" ? (
              <>
                <Field label="State (for a customer from outside)" htmlFor="pay-state">
                  <Combobox mode="type" id="pay-state" aria-label="State" value={stateCode || shopState} options={Object.entries(GST_STATES).map(([value, text]) => ({ value, label: text }))} onChange={(value) => setStateCode(value)} />
                </Field>
                <Field label="Address" htmlFor="pay-cash-address" className="sm:col-span-2">
                  <Input id="pay-cash-address" maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
                </Field>
              </>
            ) : null}
            <Field label="Note for this bill" htmlFor="pay-notes" className="sm:col-span-2">
              <Input id="pay-notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
        </MoreDetails>

        <Checkbox label="Print the receipt" checked={print === "yes"} onChange={(e) => setPrint(e.target.checked ? "yes" : "no")} />
        {error ? <Notice tone="error">{error}</Notice> : null}
      </form>
    </Modal>
  );
}
