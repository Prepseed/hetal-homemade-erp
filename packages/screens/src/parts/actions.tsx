/** The dialogs behind each step of an order. Each posts one action and hands back the updated order. */
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Copy } from "lucide-react";
import { errorMessage } from "@hetal/core/client";
import {
  CATEGORY_LABELS,
  isSweet,
  CHECK_ITEMS,
  DELIVERY_PAYMENT_METHODS,
  GST_STATES,
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_CHANNELS,
  PAYMENT_METHOD_LABELS,
  SHOP_PAYMENT_METHODS,
  WALK_IN_PHONE,
  formatMoney,
  gstinState,
  invoiceBuyerSchema,
  portalWarning,
  type Catalogue,
  type CheckKey,
  type CustomerDetail,
  type InvoiceBuyer,
  type OrderAction,
  type OrderDetail,
  type PaymentChannel,
  type ShopPaymentMethod,
  type Person,
  type Settings,
  NO_ORDER_EXTRAS,
  orderExtrasSchema,
  type OrderExtras,
} from "@hetal/core";
import { Button, Checkbox, Combobox, Field, Input, Modal, Notice, SegmentedControl, Textarea, useToast, DateInput, PhoneInput } from "@hetal/ui";
import { SaveKey, dialogKeys } from "./FormDialog";
import { useApp, useCan, useQuery } from "../context";

export type ActionKind = "confirm" | "hold" | "release" | "cancel" | "refund" | "check" | "payment" | "handover" | "substitute" | "invoice" | "reinvoice" | "details";

interface Props {
  order: OrderDetail;
  onClose: () => void;
  onDone: (order: OrderDetail) => void;
}

function useAct(order: OrderDetail, onDone: Props["onDone"], onClose: () => void) {
  const { client } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (action: OrderAction, success: string) => {
    setBusy(true);
    setError(null);
    try {
      onDone(await client.post<OrderDetail>(`/api/orders/${order.id}/actions`, action));
      toast.success(success);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { act, busy, error };
}

function Dialog({ title, submit, danger, busy, error, disabled, onSubmit, onClose, children }: { title: string; submit: string; danger?: boolean; busy: boolean; error: string | null; disabled?: boolean; onSubmit: () => void; onClose: () => void; children: ReactNode }) {
  const formId = useId();
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" form={formId} variant={danger ? "danger" : "primary"} disabled={disabled || busy}>
            {busy ? "Saving…" : submit} <SaveKey />
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onKeyDown={dialogKeys}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!disabled && !busy) onSubmit();
        }}
      >
        {children}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </form>
    </Modal>
  );
}

/** For a step that cancels the invoice: what then has to be cancelled on a government portal too. */
function PortalNotice({ order }: { order: OrderDetail }) {
  const warning = portalWarning(order.invoice?.onPortal ?? []);
  return warning ? (
    <Notice tone="warning">
      Invoice {order.invoice!.invoiceNo} is on a government portal. {warning}
    </Notice>
  ) : null;
}

function ConfirmOrder({ order, onClose, onDone }: Props) {
  const { act, busy, error } = useAct(order, onDone, onClose);
  const [reviewed, setReviewed] = useState(false);
  const [available, setAvailable] = useState(false);
  const [deliverable, setDeliverable] = useState(false);
  const delivery = order.fulfilment === "delivery";
  return (
    <Dialog
      title={`Confirm ${order.orderNo}`}
      submit="Confirm order"
      busy={busy}
      error={error}
      disabled={!reviewed || !available || (delivery && !deliverable)}
      onClose={onClose}
      onSubmit={() => void act({ action: "confirm", reviewedWithCustomer: true, availabilityVerified: true, deliveryFeasible: deliverable }, order.isLate ? "Sent for approval" : "Order confirmed")}
    >
      <p className="text-sm text-slate-600">
        Read the order back to {order.customerName}: {order.summary}. Total {formatMoney(order.totalPaise)}
        {order.discountPaise ? ` (after a discount of ${formatMoney(order.discountPaise)})` : ""}.
      </p>
      {order.isLate ? <Notice tone="warning">This is a late request. Production and management must both approve before it is confirmed.</Notice> : null}
      <div className="grid gap-2 pointer-coarse:gap-0">
        <Checkbox autoFocus label="Reviewed with the customer" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
        <Checkbox label="Availability of every item verified" checked={available} onChange={(e) => setAvailable(e.target.checked)} />
        {delivery ? <Checkbox label={`We can deliver to: ${order.address}`} checked={deliverable} onChange={(e) => setDeliverable(e.target.checked)} /> : null}
      </div>
    </Dialog>
  );
}

function Reason({ order, onClose, onDone, kind }: Props & { kind: "hold" | "release" | "cancel" }) {
  const { act, busy, error } = useAct(order, onDone, onClose);
  const [text, setText] = useState("");
  const biller = useCan()("billing");
  const [back, setBack] = useState<ShopPaymentMethod | "later">("later");
  const copy = {
    hold: { title: "Hold the order", label: "What is unclear?", submit: "Hold", done: "Order held" },
    release: { title: "Release the hold", label: "How was it resolved?", submit: "Release", done: "Released: confirm it again" },
    cancel: { title: `Cancel ${order.orderNo}`, label: "Why is it cancelled?", submit: "Cancel the order", done: "Order cancelled" },
  }[kind];
  return (
    <Dialog
      title={copy.title}
      submit={copy.submit}
      danger={kind === "cancel"}
      busy={busy}
      error={error}
      disabled={text.trim().length < 3}
      onClose={onClose}
      onSubmit={() =>
        void act(kind === "release" ? { action: "release", resolution: text } : kind === "cancel" ? { action: kind, reason: text, ...(back === "later" ? {} : { refundMethod: back }) } : { action: kind, reason: text }, copy.done)
      }
    >
      <Field label={copy.label} htmlFor="reason">
        <Textarea id="reason" autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {kind === "cancel" && order.paidPaise > 0 ? (
        biller ? (
          <Field label={`Give back the ${formatMoney(order.paidPaise)} received`}>
            <SegmentedControl label="Give the money back by" fullWidth wrap value={back} onChange={setBack} options={[{ value: "later" as const, label: "Not yet" }, ...SHOP_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))]} />
          </Field>
        ) : (
          <Notice tone="warning">{formatMoney(order.paidPaise)} was received. Billing gives it back from this order.</Notice>
        )
      ) : null}
      {kind === "cancel" ? <PortalNotice order={order} /> : null}
    </Dialog>
  );
}

/** Money still held on a cancelled order, given back. */
function Refund({ order, onClose, onDone }: Props) {
  const { act, busy, error } = useAct(order, onDone, onClose);
  const [method, setMethod] = useState<ShopPaymentMethod>("cash");
  const [amount, setAmount] = useState((order.paidPaise / 100).toFixed(2));
  const [reference, setReference] = useState("");
  const paise = Math.round(Number(amount) * 100);
  return (
    <Dialog
      title={`Give money back: ${order.orderNo}`}
      submit="Given back"
      busy={busy}
      error={error}
      disabled={!(paise > 0 && paise <= order.paidPaise)}
      onClose={onClose}
      onSubmit={() => void act({ action: "refund", method, amountPaise: paise, reference }, "Money given back")}
    >
      <p className="text-sm text-slate-600">{formatMoney(order.paidPaise)} is held on this cancelled order.</p>
      <Field label="Amount" htmlFor="refund-amount">
        <Input id="refund-amount" autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
      </Field>
      <SegmentedControl label="Method" fullWidth wrap value={method} onChange={setMethod} options={SHOP_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
      <Field label="Reference" htmlFor="refund-reference">
        <Input id="refund-reference" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
      </Field>
    </Dialog>
  );
}

function FinalCheck({ order, onClose, onDone }: Props) {
  const { act, busy, error } = useAct(order, onDone, onClose);
  const [list, setList] = useState<Record<CheckKey, boolean>>({ customer: false, items: false, quantities: false, packaging: false, condition: false, instructions: false });
  const [notes, setNotes] = useState("");
  const all = Object.values(list).every(Boolean);
  return (
    <Dialog
      title={`Final check: ${order.orderNo}`}
      submit={all ? "Approve" : "Record as FAILED"}
      danger={!all}
      busy={busy}
      error={error}
      disabled={!all && notes.trim().length < 3}
      onClose={onClose}
      onSubmit={() => void act({ action: "check", checklist: list, notes }, all ? "Check approved" : "Check failed: back to packing")}
    >
      <div
        className="space-y-3"
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
          const item = CHECK_ITEMS[Number(e.key) - 1];
          if (item) setList((l) => ({ ...l, [item.key]: !l[item.key] }));
          if (e.key === "a") setList({ customer: true, items: true, quantities: true, packaging: true, condition: true, instructions: true });
        }}
      >
        <p className="text-sm text-slate-600">Compare with the printed Sales Order. Press 1–6 to tick, A for all.</p>
        <p className="rounded-lg bg-surface-sunken p-2 text-sm">
          <b>{order.customerName}</b> · {order.phone}
          <br />
          {order.lines.map((l) => `${l.boxes} × ${l.title}${l.sleeve ? " + sleeve" : ""}${l.separateBag ? " + bag" : ""}`).join("; ")}
        </p>
        <div className="grid gap-2 pointer-coarse:gap-0">
          {CHECK_ITEMS.map((c, i) => (
            <Checkbox key={c.key} autoFocus={i === 0} label={`${i + 1}. ${c.label}`} checked={list[c.key]} onChange={(e) => setList({ ...list, [c.key]: e.target.checked })} />
          ))}
        </div>
        <Field label="What is wrong (needed if anything is unticked)" htmlFor="notes">
          <Textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function Payment({ order, onClose, onDone }: Props) {
  const { client } = useApp();
  const { act, busy, error } = useAct(order, onDone, onClose);
  const balance = order.totalPaise - order.paidPaise;
  const delivery = order.fulfilment === "delivery";
  /** Marked "collect on delivery": cash is allowed, and money taken at the door is brought in by the person. */
  const collects = delivery && order.collectOnDelivery;
  const gone = order.stages.handover !== "pending";
  // Money can have changed hands at the door only once the order has been out.
  const atDoor = collects && (gone || order.deliveryStatus === "failed");
  const [channel, setChannel] = useState<PaymentChannel>(collects && gone ? "delivery" : "store");
  // Cash is taken for a delivery only when it is collected on delivery.
  const methods = delivery && !collects ? DELIVERY_PAYMENT_METHODS : SHOP_PAYMENT_METHODS;
  const [method, setMethod] = useState<ShopPaymentMethod>(delivery ? (channel === "delivery" ? "cash" : "paytm") : "cash");
  const [amount, setAmount] = useState(String(balance / 100));
  const [reference, setReference] = useState("");
  const [collectedBy, setCollectedBy] = useState(channel === "delivery" ? order.deliveryPerson : "");
  const people = useQuery(() => client.get<Person[]>("/api/people"), [], ["users"]);
  return (
    <Dialog
      title={`Payment: ${order.orderNo}`}
      submit="Record payment"
      busy={busy}
      error={error}
      disabled={!(Number(amount) > 0)}
      onClose={onClose}
      onSubmit={() => void act({ action: "payment", method, amountPaise: Math.round(Number(amount) * 100), reference, channel, collectedBy: collectedBy.trim() }, "Payment recorded")}
    >
      <p className="text-sm">
        Due: <b>{formatMoney(balance)}</b> of {formatMoney(order.totalPaise)}
      </p>
      {atDoor ? (
        <SegmentedControl
          label="Where the money changed hands"
          fullWidth
          value={channel}
          onChange={(next) => {
            setChannel(next);
            setCollectedBy(next === "delivery" ? order.deliveryPerson : "");
          }}
          options={PAYMENT_CHANNELS.map((c) => ({ value: c, label: PAYMENT_CHANNEL_LABELS[c] }))}
        />
      ) : null}
      <SegmentedControl label="Method" fullWidth wrap value={method} onChange={setMethod} options={methods.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
      {delivery && !collects ? <p className="text-xs text-slate-500">No cash: a delivery is paid in cash only when it is marked “collect on delivery”.</p> : null}
      <Field label="Amount (₹)" htmlFor="amount">
        <Input id="amount" autoFocus inputMode="decimal" value={amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
      </Field>
      <Field label="Reference (UPI / card slip)" htmlFor="reference" optional>
        <Input id="reference" value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Field label="Collected by" htmlFor="collected-by" optional hint={channel === "delivery" ? "They hand it in at the office. Left empty: whoever is delivering." : "Only when someone else took the money"}>
        <Combobox
          mode="suggest"
          id="collected-by"
          value={collectedBy}
          onChange={setCollectedBy}
          options={(people.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
          emptyText="Not on the staff list"
          onPick={(option) => setCollectedBy(option.label)}
        />
      </Field>
    </Dialog>
  );
}

const STATE_OPTIONS = Object.entries(GST_STATES).map(([value, label]) => ({ value, label: `${label} (${value})` }));

/** Who the bill is made out to: a cash customer, or a business with its GSTIN. */
function Invoice({ order, onClose, onDone, remake = false }: Props & { /** Cancel the invoice there is and issue a new one. */ remake?: boolean }) {
  const { client } = useApp();
  const can = useCan();
  const { act, busy, error } = useAct(order, onDone, onClose);
  const onOrder = order.billing?.type === "gst" ? order.billing : null;
  const lookUp = !onOrder && Boolean(order.customerRef) && order.phone !== WALK_IN_PHONE && can("customers");
  const record = useQuery(() => (lookUp ? client.get<CustomerDetail>(`/api/customers/${order.customerRef}`).then((d) => d.customer) : Promise.resolve(null)), [], []);
  const settings = useQuery(() => client.get<Settings>("/api/settings"), [], ["settings"]);
  const home = settings.data?.stateCode ?? "";

  // What is already known about who is buying; the moment something is typed, it is the typing that counts.
  const saved = record.data;
  const business = saved && (saved.kind === "business" || saved.gstin) ? saved : null;
  const known: InvoiceBuyer =
    onOrder ??
    (business
      ? { type: "gst", name: order.customerName, company: business.companyName || business.name, gstin: business.gstin, address: business.address || order.address, stateCode: business.stateCode ?? "" }
      : { type: "cash", name: order.customerName, company: "", gstin: "", address: order.address, stateCode: saved?.stateCode ?? "" });
  const [typed, setTyped] = useState<InvoiceBuyer | null>(null);
  const [tried, setTried] = useState(false);
  const buyer = typed ?? known;
  const set = (patch: Partial<InvoiceBuyer>) => setTyped({ ...buyer, ...patch });

  const gst = buyer.type === "gst";
  const fromGstin = gst ? gstinState(buyer.gstin) : "";
  const stateCode = fromGstin || buyer.stateCode || home;
  const sent = { ...buyer, stateCode };
  const checked = invoiceBuyerSchema.safeParse(sent);
  const errorOf = (field: string) => (tried && !checked.success ? checked.error.issues.find((i) => i.path[0] === field)?.message : undefined);

  return (
    <Dialog
      title={remake ? `Make the invoice again · ${order.orderNo}` : `Invoice ${order.orderNo}`}
      submit={remake ? "Cancel and make again" : "Generate invoice"}
      busy={busy}
      error={error}
      disabled={record.loading || settings.loading}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (checked.success) void act({ action: "invoice", buyer: checked.data, ...(remake ? { remake } : {}) }, remake ? "New invoice issued" : "Invoice generated");
      }}
    >
      {remake ? <Notice tone="warning">Invoice {order.invoice?.invoiceNo} is cancelled and a new number is issued.</Notice> : null}
      <SegmentedControl
        label="Kind of bill"
        fullWidth
        value={buyer.type}
        onChange={(type) => set({ type, company: buyer.company || (saved?.companyName ?? "") })}
        options={[
          { value: "cash", label: "Cash customer" },
          { value: "gst", label: "GST invoice" },
        ]}
      />
      {gst ? (
        <>
          <Field label="Company name" htmlFor="buyer-company" error={errorOf("company")}>
            <Input id="buyer-company" autoFocus maxLength={160} value={buyer.company} invalid={Boolean(errorOf("company"))} onChange={(e) => set({ company: e.target.value })} />
          </Field>
          <Field label="GSTIN" htmlFor="buyer-gstin" error={errorOf("gstin")}>
            <Input id="buyer-gstin" autoCapitalize="characters" maxLength={15} value={buyer.gstin} invalid={Boolean(errorOf("gstin"))} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Billing address" htmlFor="buyer-address" optional>
            <Input id="buyer-address" maxLength={500} value={buyer.address} onChange={(e) => set({ address: e.target.value })} />
          </Field>
        </>
      ) : (
        <Field label="Name" htmlFor="buyer-name" optional>
          <Input id="buyer-name" autoFocus maxLength={120} value={buyer.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
      )}
      <Field label="Place of supply" htmlFor="buyer-state" hint={fromGstin ? "Taken from the GSTIN" : undefined}>
        <Combobox mode="type" id="buyer-state" aria-label="Place of supply" placeholder="Type to choose a state" disabled={Boolean(fromGstin)} value={stateCode || null} options={STATE_OPTIONS} onChange={(next) => set({ stateCode: next })} />
      </Field>
      <p className="text-sm text-slate-600">
        {formatMoney(order.totalPaise)}, tax included, shown as <b>{stateCode !== home ? "IGST" : "CGST + SGST"}</b>.
      </p>
    </Dialog>
  );
}

function Handover({ order, onClose, onDone }: Props) {
  const { act, busy, error } = useAct(order, onDone, onClose);
  const toast = useToast();
  const [verified, setVerified] = useState(false);
  const [agent, setAgent] = useState("");
  const pickup = order.fulfilment === "pickup";
  const balance = order.totalPaise - order.paidPaise;
  // A delivery may leave with money due only when it is collected at the door.
  const collect = !pickup && order.collectOnDelivery && balance > 0 ? balance : 0;
  const person = order.delivery?.person ?? "";
  /** Someone has to answer for the money taken at the door. */
  const unnamed = collect > 0 && !person && !agent.trim();
  return (
    <Dialog
      title={pickup ? `Hand over ${order.orderNo}` : `Dispatch ${order.orderNo}`}
      submit={pickup ? "Mark collected" : "Send out for delivery"}
      busy={busy}
      error={error}
      disabled={(pickup && !verified) || (balance > 0 && !collect) || unnamed}
      onClose={onClose}
      onSubmit={() => void act({ action: "handover", customerVerified: verified, agent }, pickup ? "Collected" : "Dispatched")}
    >
      {balance > 0 && !collect ? <Notice tone="error">{formatMoney(balance)} is still due: take the payment first.</Notice> : null}
      {pickup ? (
        <Checkbox autoFocus label={`Customer verified: ${order.customerName}, ${order.phone}`} checked={verified} onChange={(e) => setVerified(e.target.checked)} />
      ) : (
        <>
          {collect ? <Notice tone="warning">Collect {formatMoney(collect)} on delivery.</Notice> : null}
          <div className="rounded-lg bg-surface-sunken p-3 text-sm break-words">
            <p className="font-semibold">
              {order.customerName} · {order.phone}
            </p>
            <p>{order.address}</p>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={() =>
                void navigator.clipboard
                  .writeText([order.customerName, order.phone, order.address, collect ? `Collect ${formatMoney(collect)} on delivery` : ""].filter(Boolean).join("\n"))
                  .then(() => toast.success("Address copied"))
              }
            >
              <Copy size={14} /> Copy for delivery booking
            </Button>
          </div>
          {person ? (
            <p className="text-sm">
              Goes with <b>{person}</b>
              {order.delivery?.phone ? ` · ${order.delivery.phone}` : ""}
            </p>
          ) : null}
          <Field
            label={person ? "Booking number" : collect ? "Who is delivering it?" : "Delivery person or booking number"}
            htmlFor="agent"
            optional={Boolean(person) || !collect}
            hint={collect && !person ? "They collect the money and hand it in" : undefined}
          >
            <Input id="agent" autoFocus maxLength={80} value={agent} onChange={(e) => setAgent(e.target.value)} />
          </Field>
        </>
      )}
    </Dialog>
  );
}

function Substitute({ order, onClose, onDone }: Props) {
  const { client } = useApp();
  const { act, busy, error } = useAct(order, onDone, onClose);
  const catalogue = useQuery(() => client.get<Catalogue>("/api/catalogue"), [], ["catalogue"]);
  const [choice, setChoice] = useState("");
  const [to, setTo] = useState("");
  const [approvedBy, setApprovedBy] = useState("");
  const products = catalogue.data?.products ?? [];
  const swappable = order.lines.flatMap((l) =>
    (l.productId ? [l.productId] : l.varieties.map((v) => v.productId)).map((id) => ({ value: `${l.id}|${id}`, label: `${products.find((p) => p.id === id)?.name ?? "…"} (in ${l.title})`, code: products.find((p) => p.id === id)?.code })),
  );
  const [lineId, fromProductId] = choice.split("|");
  return (
    <Dialog
      title="Substitute a sweet"
      submit="Substitute"
      busy={busy}
      error={error}
      disabled={!choice || !to || approvedBy.trim().length < 2}
      onClose={onClose}
      onSubmit={() => void act({ action: "substitute", lineId: lineId!, fromProductId: fromProductId!, toProductId: to, approvedBy }, "Substituted: repack and reprint")}
    >
      <Field label="Replace" htmlFor="from">
        <Combobox mode="type" id="from" aria-label="Sweet to replace" autoFocus placeholder="Type to choose" value={choice || null} options={swappable} onChange={setChoice} />
      </Field>
      <Field label="With" htmlFor="to">
        <Combobox mode="type" id="to" aria-label="Replacement sweet" placeholder="Type to choose" value={to || null} options={products.filter((p) => p.isActive && isSweet(p)).map((p) => ({ value: p.id, label: p.name, code: p.code, hint: CATEGORY_LABELS[p.category] }))} onChange={setTo} />
      </Field>
      <Field label="Approved by (customer or staff, and how)" htmlFor="approved">
        <Input id="approved" value={approvedBy} placeholder="Customer, on the phone" onChange={(e) => setApprovedBy(e.target.value)} />
      </Field>
      <PortalNotice order={order} />
    </Dialog>
  );
}

/** The delivery contact, purchase order and payment date. Changing them re-packs and re-bills nothing. */
function Extras({ order, onClose, onDone }: Props) {
  const { act, busy, error } = useAct(order, onDone, onClose);
  const [v, setV] = useState<OrderExtras>({ ...NO_ORDER_EXTRAS, ...order.extras });
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (patch: Partial<OrderExtras>) => setV((was) => ({ ...was, ...patch }));
  const save = () => {
    const checked = orderExtrasSchema.safeParse(v);
    setFields(checked.success ? {} : Object.fromEntries(checked.error.issues.map((i) => [String(i.path[0]), i.message])));
    if (checked.success) void act({ action: "details", extras: checked.data }, "Saved");
  };
  return (
    <Dialog title={`Contact and PO: ${order.orderNo}`} submit="Save" busy={busy} error={error} onClose={onClose} onSubmit={save}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Contact person" htmlFor="x-contact" optional error={fields.contactName} hint="Who receives it, if not the customer">
          <Input id="x-contact" autoFocus maxLength={80} value={v.contactName} onChange={(e) => set({ contactName: e.target.value })} />
        </Field>
        <Field label="Contact number" htmlFor="x-phone" optional error={fields.contactPhone}>
          <PhoneInput id="x-phone" value={v.contactPhone} invalid={Boolean(fields.contactPhone)} onChange={(contactPhone) => set({ contactPhone })} />
        </Field>
        <Field label="PO number" htmlFor="x-po" optional error={fields.poNumber}>
          <Input id="x-po" maxLength={40} value={v.poNumber} onChange={(e) => set({ poNumber: e.target.value })} />
        </Field>
        <Field label="PO date" optional error={fields.poDate}>
          <DateInput aria-label="PO date" value={v.poDate} onChange={(poDate) => set({ poDate })} />
        </Field>
        <Field label="Payment due" optional error={fields.paymentDueDate}>
          <DateInput aria-label="Payment due" value={v.paymentDueDate} onChange={(paymentDueDate) => set({ paymentDueDate })} />
        </Field>
      </div>
    </Dialog>
  );
}

export function OrderActionDialog({ kind, ...props }: Props & { kind: ActionKind }) {
  if (kind === "confirm") return <ConfirmOrder {...props} />;
  if (kind === "check") return <FinalCheck {...props} />;
  if (kind === "payment") return <Payment {...props} />;
  if (kind === "invoice") return <Invoice {...props} />;
  if (kind === "reinvoice") return <Invoice {...props} remake />;
  if (kind === "handover") return <Handover {...props} />;
  if (kind === "substitute") return <Substitute {...props} />;
  if (kind === "details") return <Extras {...props} />;
  if (kind === "refund") return <Refund {...props} />;
  return <Reason {...props} kind={kind} />;
}
