/**
 * Taking the money: discount, how it is paid (and the change for cash), and whether it is a cash bill or a GST invoice.
 * For exact cash it is Ctrl+Enter, then Enter. A Swiggy or Zomato order (Alt+W) takes no money: it asks for the
 * platform's order number, the parcel charge and the amount the platform shows. A bill that is wholly complimentary
 * takes no money either.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError, errorMessage } from "@hetal/core/client";
import {
  GST_STATES,
  INVOICE_TYPES,
  PAYMENT_METHOD_LABELS,
  PLATFORMS,
  PLATFORM_LABELS,
  SHOP_PAYMENT_METHODS,
  SHORT_STOCK,
  commissionOf,
  formatMoney,
  gstinState,
  invoiceBuyerSchema,
  platformSaleSchema,
  type InvoiceType,
  type PaymentMethod,
  type Platform,
  type PosCustomer,
  type PosFinaliseInput,
} from "@hetal/core";
import { Button, Checkbox, Combobox, Field, Input, Kbd, Modal, Notice, SegmentedControl, cn, enterAdvance, keyLabel, useConfirm } from "@hetal/ui";
import { useRemembered } from "../context";
import { moneyText, toPaise, useGoToInvalid } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";

type Method = PaymentMethod | "split";
/** In the order of their keys, Alt+1 to Alt+7. A platform sale is not paid at the counter, so Swiggy and Zomato are not here. */
const METHODS: Method[] = ["cash", "upi", "card", "paytm", "cheque", "bank", "split"];
const SPLIT_METHODS = METHODS.filter((m): m is Exclude<PaymentMethod, "cash"> => m !== "cash" && m !== "split");
const noSplit = () => Object.fromEntries(SPLIT_METHODS.map((m) => [m, ""])) as Record<Exclude<PaymentMethod, "cash">, string>;
const label = (m: Method) => (m === "split" ? "Split" : PAYMENT_METHOD_LABELS[m]);
const rupees = (paise: number) => String(paise / 100);
/** Who the sale is through, in the order Alt+W goes round them. */
export type SaleThrough = "shop" | Platform;
const THROUGH: SaleThrough[] = ["shop", ...PLATFORMS];

export type Payment = Pick<PosFinaliseInput, "payments" | "discountPaise" | "discountReason" | "buyer" | "platform" | "allowShort" | "totalPaise" | "notes">;

export function PayDialog({
  itemsPaise,
  savedPaise,
  customer,
  notes: held,
  shortages,
  canDiscount,
  shopState,
  startThrough = "shop",
  commissionPct,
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
  startThrough?: SaleThrough;
  /** What each platform keeps, per cent. */
  commissionPct: Record<Platform, number>;
  onPay: (payment: Payment, change: number, print: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const formId = useId();
  const confirm = useConfirm();
  const business = Boolean(customer && (customer.kind === "business" || customer.gstin));
  const [discountText, setDiscount] = useState("");
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [through, setThrough] = useState<SaleThrough>(startThrough);
  const [orderId, setOrderId] = useState("");
  const [parcelText, setParcel] = useState("");
  /** Null until typed: the amount then follows the items and the parcel charge. */
  const [amountText, setAmount] = useState<string | null>(null);
  const [cash, setCash] = useState("");
  const [split, setSplit] = useState(noSplit);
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

  const platform = through === "shop" ? null : through;
  /** Everything on it is given free: no money, no discount. */
  const nothingToPay = !platform && itemsPaise === 0;
  const parcel = platform ? toPaise(parcelText) : 0;
  const amount = amountText === null ? itemsPaise + parcel : toPaise(amountText);
  // The platform's amount is the price: a discount is the shop's own, and none is given on a platform order.
  const discount = canDiscount && !platform ? toPaise(discountText) : 0;
  const total = platform ? amount : Math.max(0, itemsPaise - discount);

  // What goes on the bill by each way of paying, and what is handed back from the cash.
  const others = method === "split" ? SHOP_PAYMENT_METHODS.flatMap((m) => (m === "cash" || !toPaise(split[m]) ? [] : [{ method: m, amountPaise: toPaise(split[m]), reference: "" }])) : [];
  const rest = total - others.reduce((sum, p) => sum + p.amountPaise, 0);
  const takesCash = !platform && !nothingToPay && (method === "cash" || method === "split");
  // Nothing typed: the exact amount.
  const given = !takesCash ? 0 : cash.trim() ? toPaise(cash) : Math.max(0, rest);
  const change = takesCash ? Math.max(0, given - Math.max(0, rest)) : 0;
  const problem = platform
    ? ""
    : discount > itemsPaise
      ? `The discount cannot be more than ${formatMoney(itemsPaise)}`
      : rest < 0
        ? `The other payments add up to ${formatMoney(-rest)} more than the bill`
        : takesCash && given < rest
          ? `${formatMoney(rest - given)} still to pay`
          : "";
  const payments = platform
    ? []
    : takesCash
      ? [...(rest > 0 ? [{ method: "cash" as const, amountPaise: rest, reference: "" }] : []), ...others]
      : total
        ? [{ method: method as (typeof SHOP_PAYMENT_METHODS)[number], amountPaise: total, reference: reference.trim() }]
        : [];

  const supply = (type === "gst" ? gstinState(gstin) : "") || stateCode || shopState;

  // With no money box to stand in, Enter makes the bill.
  useEffect(() => {
    if (nothingToPay) setTimeout(() => submitButton.current?.focus(), 50);
  }, [nothingToPay]);

  const focusOn = (selector: string) => setTimeout(() => (form.current?.querySelector<HTMLInputElement>(selector) ?? submitButton.current)?.focus(), 0);
  const chooseMethod = (next: Method) => {
    setMethod(next);
    focusOn(next === "cash" ? "[data-cash]" : next === "split" ? "[data-split]" : "[data-none]");
  };
  const chooseThrough = (next: SaleThrough) => {
    setThrough(next);
    setError("");
    setFields({});
    focusOn(next !== "shop" ? "[data-order]" : method === "cash" ? "[data-cash]" : method === "split" ? "[data-split]" : "[data-none]");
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
    let sale: Payment["platform"] = null;
    if (platform) {
      const asked = platformSaleSchema.safeParse({ platform, orderId, parcelPaise: parcel, amountPaise: amount });
      if (!asked.success) return setFields(Object.fromEntries(asked.error.issues.map((i) => [String(i.path[0]), i.message])));
      sale = asked.data;
    }
    // A platform order is a cash bill to whoever it is for, here in the shop's state.
    const isGst = !platform && type === "gst";
    const buyer = platform
      ? { type: "cash" as const, name: "", company: "", gstin: "", address: "", stateCode: "" }
      : { type, name: name.trim(), company: isGst ? company.trim() : "", gstin: isGst ? gstin.trim().toUpperCase() : "", address: address.trim(), stateCode: isGst ? "" : stateCode };
    const checked = invoiceBuyerSchema.safeParse(buyer);
    if (!checked.success) return setFields(Object.fromEntries(checked.error.issues.map((i) => [String(i.path[0]), i.message])));

    running.current = true;
    setBusy(true);
    const pay = (allowShort: boolean) =>
      onPay({ payments, discountPaise: discount, discountReason: discount ? reason.trim() : "", buyer, platform: sale, totalPaise: total, allowShort, notes: notes.trim() }, change, print === "yes");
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
    const digit = event.altKey ? /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1] : undefined;
    if (digit) {
      event.preventDefault();
      const chosen = METHODS[Number(digit) - 1];
      if (chosen && !platform) chooseMethod(chosen);
      return;
    }
    if (event.altKey && event.code === "KeyW") {
      event.preventDefault();
      return chooseThrough(THROUGH[(THROUGH.indexOf(through) + 1) % THROUGH.length]!);
    }
    if (event.altKey && event.code === "KeyG") {
      event.preventDefault();
      if (!platform) chooseType(type === "gst" ? "cash" : "gst");
      return;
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
      title={platform ? `${PLATFORM_LABELS[platform]} order` : nothingToPay ? "Complimentary bill" : "Take payment"}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button ref={submitButton} type="submit" form={formId} disabled={busy}>
            {busy ? "Saving…" : nothingToPay ? "Give free" : `Bill ${formatMoney(total)}${platform ? ` to ${PLATFORM_LABELS[platform]}` : ""}`} <Kbd className="pointer-coarse:hidden">{keyLabel("ctrl+enter")}</Kbd>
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
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<SaleThrough>
            label="Sale through"
            value={through}
            options={THROUGH.map((t) => ({ value: t, label: t === "shop" ? "Shop" : PLATFORM_LABELS[t] }))}
            onChange={chooseThrough}
          />
          <Kbd className="pointer-coarse:hidden">{keyLabel("alt+w")}</Kbd>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-card bg-surface-sunken px-3 py-2">
          <p className="text-sm text-slate-600">
            {customer?.name ?? "Walk-in customer"} · items {formatMoney(itemsPaise)}
            {savedPaise > 0 && !platform ? ` · offers saved ${formatMoney(savedPaise)}` : ""}
            {discount ? ` · discount ${formatMoney(discount)}` : ""}
          </p>
          <p className="ml-auto text-2xl font-bold tabular-nums">{formatMoney(total)}</p>
        </div>

        {shortages.length ? (
          <Notice tone="warning">
            <span className="whitespace-pre-line">{shortages.join("\n")}</span>
          </Notice>
        ) : null}

        {platform ? (
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <Field label={`${PLATFORM_LABELS[platform]} order ID`} htmlFor="pay-order" error={fields.orderId}>
                <Input id="pay-order" data-order="" autoFocus autoComplete="off" spellCheck={false} maxLength={44} className="font-semibold tabular-nums" value={orderId} onChange={(e) => setOrderId(e.target.value)} />
              </Field>
              <Field label="Parcel charge ₹ (optional)" htmlFor="pay-parcel" error={fields.parcelPaise}>
                {money(parcelText, setParcel, { id: "pay-parcel", placeholder: "0", className: "w-full text-right font-semibold tabular-nums" })}
              </Field>
              <Field label={`Amount on ${PLATFORM_LABELS[platform]} ₹`} htmlFor="pay-amount" error={fields.amountPaise}>
                {money(amountText ?? rupees(amount), setAmount, { id: "pay-amount", "data-none": "", className: "w-full text-right font-semibold tabular-nums" })}
              </Field>
            </div>
            <p className="text-sm text-slate-600">
              No money is taken here. {PLATFORM_LABELS[platform]} pays {formatMoney(amount - commissionOf(amount, commissionPct[platform]))} after keeping {commissionPct[platform]}% ({formatMoney(commissionOf(amount, commissionPct[platform]))}).
              {amount - parcel !== itemsPaise && amount > parcel ? ` The items are billed at ${formatMoney(amount - parcel)}, not the shop’s ${formatMoney(itemsPaise)}.` : ""}
            </p>
          </div>
        ) : (
          <>
            {nothingToPay ? <Notice tone="info">Complimentary: no money is taken, and it is not counted as a sale. The stock still goes out.</Notice> : null}
            <div className={cn("space-y-2", nothingToPay && "hidden")}>
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl label="Paid by" wrap value={method} options={METHODS.map((m) => ({ value: m, label: label(m) }))} onChange={chooseMethod} />
                <span className="text-xs text-slate-500 pointer-coarse:hidden">{keyLabel("alt+1")} to {METHODS.length}</span>
              </div>

              {method === "split" ? (
                <div className="flex flex-wrap items-end gap-2">
                  {SPLIT_METHODS.map((m, i) => (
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

            {canDiscount && !nothingToPay ? (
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
          </>
        )}

        <MoreDetails forceOpen={Boolean(fields.name || fields.address || fields.stateCode)}>
          <div className="grid gap-2 sm:grid-cols-2">
            {platform ? null : (
              <Field label="Name on the bill" htmlFor="pay-name">
                <Input id="pay-name" maxLength={120} placeholder={customer?.name ?? "Walk-in customer"} value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            )}
            {type === "cash" && !platform ? (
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
