/**
 * The one order form, for counter, phone, WhatsApp and online orders and for amendments. Built to be typed: mobile first
 * (a known customer fills in), Enter moves on, dates understand "tm" or "25", sweets are picked by a few letters.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ApiError, errorMessage } from "@hetal/core/client";
import { PenLine } from "lucide-react";
import {
  GST_STATES,
  NO_ORDER_EXTRAS,
  buildSheetTotals,
  formatMoney,
  formatWeight,
  freeValue,
  gstinState,
  hasInk,
  inkedPages,
  isLateRequest,
  itemsTotal,
  normalisePhone,
  offerSavings,
  priceLines,
  todayIso,
  totalBoxes,
  validateLines,
  whollyFree,
  type AvailabilityRow,
  type Catalogue,
  type Customer,
  type Fulfilment,
  type InkPage,
  type InvoiceBuyer,
  type OrderDetail,
  type OrderExtras,
  type OrderLine,
  type OrderSource,
  type Settings,
  portalWarning,
} from "@hetal/core";
import { Button, Card, Checkbox, Combobox, DateInput, Field, Input, Notice, Picker, SegmentedControl, Textarea, enterAdvance, parseTypedTime, useConfirm, useShortcuts, useToast, type ComboboxOption, PhoneInput, keyLabel, Kbd } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { hasContent, newDraftId, unfinished } from "../drafts";
import { BY_HAND_KEYS, CouponBox, FreeReason, LineKeys, openCoupons } from "../parts/byHand";
import { InkSheet } from "../parts/Ink";
import { Letterpad } from "../parts/Letterpad";
import { LineEditor, emptyLine, stockCover } from "../parts/LineEditor";
import { MoreDetails } from "../parts/MoreDetails";
import { NewOrderFiles, type PendingFile } from "../parts/OrderFiles";
import { keepWithOrder } from "../parts/upload";
import { LoadError, Loading, Page, Warning } from "../parts/shared";

export interface FormValues {
  source: OrderSource;
  customerName: string;
  phone: string;
  requiredDate: string;
  requiredTime: string;
  fulfilment: Fulfilment;
  address: string;
  notes: string;
  lines: OrderLine[];
  /** A business to bill; null or left out: a cash customer. */
  billing?: InvoiceBuyer | null;
  /** Contact person, the buyer's purchase order and the payment date. */
  extras?: OrderExtras;
  /** A one-off discount on this order; offers are worked out from the lines and are not part of it. */
  discountPaise: number;
  discountReason: string;
  /** The coupon code typed for this order. */
  coupon?: string;
  /** Why something on it is given free. */
  complimentaryReason?: string;
  /** Pages written by hand, and the saved page they came from when one is being typed up. */
  written?: InkPage[];
  writtenRef?: string;
  /** Photos and documents already uploaded, to be kept with a new order. */
  files?: PendingFile[];
}

export const fresh = (): FormValues => ({ source: "counter", customerName: "", phone: "", requiredDate: "", requiredTime: "", fulfilment: "pickup", address: "", notes: "", lines: [emptyLine()], billing: null, discountPaise: 0, discountReason: "" });

const fromOrder = (o: OrderDetail): FormValues => ({
  source: o.source,
  customerName: o.customerName,
  phone: o.phone,
  requiredDate: o.requiredDate,
  requiredTime: parseTypedTime(o.requiredTime) ?? o.requiredTime,
  fulfilment: o.fulfilment,
  address: o.address,
  notes: o.notes,
  lines: o.lines.map(({ unitPricePaise: _p, listPricePaise: _l, offerId: _o, offerName: _n, coupon: _c, priceBy: _b, title: _t, detail: _d, ...line }) => line),
  coupon: o.lines.find((l) => l.coupon)?.coupon ?? "",
  complimentaryReason: o.complimentaryReason ?? "",
  billing: o.billing?.type === "gst" ? o.billing : null,
  extras: { ...NO_ORDER_EXTRAS, ...o.extras },
  discountPaise: o.discountPaise,
  discountReason: o.discountReason,
});

/** What is sent: a reason without a discount (or without anything free) is not kept, and files go separately, once there is an order to keep them with. */
const bodyOf = ({ files: _files, ...v }: FormValues): FormValues => ({
  ...v,
  billing: v.billing ?? null,
  discountReason: v.discountPaise ? v.discountReason : "",
  complimentaryReason: v.lines.some((l) => l.complimentary) ? (v.complimentaryReason ?? "").trim() : "",
  written: v.written && inkedPages(v.written),
});

const blankBilling: InvoiceBuyer = { type: "gst", name: "", company: "", gstin: "", address: "", stateCode: "" };

/** A saved business's billing, when it has a GSTIN to bill to. A GSTIN kept without a company is billed under the name. */
const billingFrom = (c: Customer): InvoiceBuyer | null =>
  gstinState(c.gstin) ? { type: "gst", name: "", company: c.companyName || c.name, gstin: c.gstin, address: c.address, stateCode: gstinState(c.gstin) } : null;

/** A label that has a shorter form on a phone. */
const short = (long: string, small: string) => (
  <>
    <span className="max-sm:hidden">{long}</span>
    <span className="sm:hidden">{small}</span>
  </>
);

/** Rupees typed, paise kept. The box holds what was typed, so "12." can go on to become "12.50". */
function RupeeInput({ id, value, invalid, onChange }: { id: string; value: number; invalid?: boolean; onChange: (paise: number) => void }) {
  const shown = (paise: number) => (paise ? String(paise / 100) : "");
  const [text, setText] = useState(() => shown(value));
  useEffect(() => {
    if (Math.round((Number(text) || 0) * 100) !== value) setText(shown(value));
  }, [value]);
  return (
    <Input
      id={id}
      inputMode="decimal"
      placeholder="0"
      value={text}
      invalid={invalid}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        // Digits, one point, two places.
        const next = /^\d*(\.\d{0,2})?/.exec(e.target.value.replace(/[^\d.]/g, ""))![0];
        setText(next);
        onChange(Math.round((Number(next) || 0) * 100));
      }}
    />
  );
}

export function OrderFormScreen({ orderRef, draftId }: { orderRef?: string; draftId?: string }) {
  const { client } = useApp();
  const data = useQuery(
    async () => {
      const [catalogue, settings, order] = await Promise.all([
        client.get<Catalogue>("/api/catalogue"),
        client.get<Settings>("/api/settings"),
        orderRef ? client.get<OrderDetail>(`/api/orders/${orderRef}`) : Promise.resolve(null),
      ]);
      return { catalogue, settings, order };
    },
    [orderRef],
    // Not "orders": a live reload must never wipe what someone is typing.
    [],
  );
  const [loaded, setLoaded] = useState<typeof data.data>();
  useEffect(() => {
    if (data.data && !loaded) setLoaded(data.data);
  }, [data.data, loaded]);
  useEffect(() => setLoaded(undefined), [orderRef]);
  // A counter bill is not an order to be edited: it is shown as the bill it is.
  const counterBill = loaded?.order?.channel === "pos" ? loaded.order.ref : null;
  const { nav } = useApp();
  useEffect(() => {
    if (counterBill) nav.replace(`/orders/${counterBill}`);
  }, [counterBill]);

  if (data.error && !loaded) return <Page title="Order">{<LoadError message={data.error} onRetry={data.reload} />}</Page>;
  if (!loaded || counterBill || (orderRef && loaded.order?.ref === undefined)) {
    return (
      <Page title="Order">
        <Loading />
      </Page>
    );
  }
  return <Form key={loaded.order?.id ?? "new"} {...loaded} draftId={draftId} />;
}

function Form({ catalogue, settings, order, draftId }: { catalogue: Catalogue; settings: Settings; order: OrderDetail | null; draftId?: string }) {
  const { client, nav, user } = useApp();
  const can = useCan();
  const toast = useToast();
  const confirm = useConfirm();
  /** A new order is kept under this id while it is typed (see drafts.ts). */
  const [key] = useState(() => draftId ?? newDraftId());
  const [values, setValues] = useState<FormValues>(() => (order ? fromOrder(order) : (unfinished.get(key)?.values ?? fresh())));
  /** Alt+A from another screen: put the cursor on a new line. */
  const [startAdding] = useState(() => new URLSearchParams(nav.search).has("add"));
  /** Saved or discarded: nothing more to keep. */
  const finished = useRef(false);
  const mounted = useRef(true);
  const [changeNote, setChangeNote] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [savingPage, setSavingPage] = useState(false);
  const [uploading, setUploading] = useState(false);
  /** The written pages as the server has them, for one that is being typed up. */
  const pagesOnServer = useRef(JSON.stringify(values.written ?? []));
  const [known, setKnown] = useState<Customer | null>(null);
  /** The name box suggests saved customers to those allowed to see the customer list; for others it is a plain box. */
  const canSuggest = can("customers");
  /** The address that came from a customer record, not from the keyboard: the only one another customer may replace. */
  const addressOnRecord = useRef(order?.address ?? "");
  /** Likewise the billing details, as text. */
  const billingOnRecord = useRef(JSON.stringify(order ? (values.billing ?? null) : null));
  const initial = useRef(JSON.stringify(values));
  const form = useRef<HTMLFormElement>(null);
  const today = todayIso();
  const dirty = JSON.stringify(values) !== initial.current;

  const set = (patch: Partial<FormValues>) => setValues((v) => ({ ...v, ...patch }));
  /** Fills in the billing of the customer just found, leaving alone what was typed by hand. */
  const fillBilling = (found: InvoiceBuyer | null) => {
    const previous = billingOnRecord.current;
    billingOnRecord.current = JSON.stringify(found);
    setValues((v) => (!v.billing || JSON.stringify(v.billing) === previous ? { ...v, billing: found } : v));
  };
  const setBilling = (patch: Partial<InvoiceBuyer>) => setValues((v) => ({ ...v, billing: { ...(v.billing ?? blankBilling), ...patch } }));
  const extras = values.extras ?? NO_ORDER_EXTRAS;
  const setExtras = (patch: Partial<OrderExtras>) => setValues((v) => ({ ...v, extras: { ...NO_ORDER_EXTRAS, ...v.extras, ...patch } }));
  const keepable = !order && hasContent(values);

  useEffect(() => {
    if (order || finished.current) return;
    if (hasContent(values)) unfinished.keep({ id: key, userId: user!.id, savedAt: Date.now(), values });
    else unfinished.drop(key);
  }, [values]);
  useEffect(() => {
    if (new URLSearchParams(nav.search).has("add")) nav.replace(nav.path);
    mounted.current = true;
    return () => {
      mounted.current = false;
      // After the tick, so React's development re-mount is not mistaken for leaving.
      setTimeout(() => !mounted.current && unfinished.get(key) && toast.info(`Kept in Drafts (${keyLabel("alt+t")})`, { duration: 3000 }), 0);
    };
  }, []);

  // A known mobile number fills in the name and address, without overwriting what was typed.
  const phone = normalisePhone(values.phone);
  useEffect(() => {
    if (order || phone.length !== 10) return setKnown(null);
    let stale = false;
    client
      .get<Customer | null>("/api/customers/lookup", { phone })
      .then((c) => {
        if (stale) return;
        fillBilling(c ? billingFrom(c) : null);
        if (!c) return;
        setKnown(c);
        addressOnRecord.current = c.address;
        setValues((v) => ({ ...v, customerName: v.customerName || c.name, address: v.address || c.address }));
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [client, phone, order]);

  const findCustomers = async (search: string): Promise<ComboboxOption<Customer>[]> => {
    const found = await client.get<Customer[]>("/api/customers", { search });
    return found.slice(0, 8).map((c) => ({ value: c.id, label: c.name, hint: c.phone, description: [c.companyName, c.address].filter(Boolean).join(" · ") || undefined, data: c }));
  };
  const chooseCustomer = (c: Customer) => {
    // Read before it is replaced: the updater below runs later.
    const previous = addressOnRecord.current;
    addressOnRecord.current = c.address;
    setKnown(c);
    setValues((v) => ({ ...v, customerName: c.name, phone: c.phone, address: c.address || (v.address === previous ? "" : v.address) }));
    fillBilling(billingFrom(c));
  };

  const complete = values.lines.filter((l) => l.boxes > 0 && (l.productId || l.boxTypeId || l.varieties.some((v) => v.productId)));
  // Read apart from the form's own data, so a change in stock shows at once without touching what is being typed.
  const stock = useQuery(() => client.get<AvailabilityRow[]>("/api/stock/availability"), [], ["stock", "orders"]);
  const confirmedAlready = order && order.status === "confirmed" ? order : undefined;
  const cover = stock.data ? stockCover(complete, catalogue, stock.data, values.requiredDate, confirmedAlready) : undefined;
  const issues = useMemo(() => validateLines(values.lines, catalogue, settings), [values.lines, catalogue, settings]);
  const coupon = values.coupon ?? "";
  const priced = useMemo(() => priceLines(complete, catalogue, order?.lines, coupon), [complete, catalogue, order, coupon]);
  /** Those who bill may type a price or give something free. */
  const biller = can("billing") || can("pos");
  const anyFree = values.lines.some((l) => l.complimentary);
  const allFree = anyFree && values.lines.every((l) => l.complimentary);
  const freeAll = (free: boolean) => set({ lines: values.lines.map((l) => (free ? { ...l, complimentary: true, ownPricePaise: null } : { ...l, complimentary: false })) });
  const items = itemsTotal(priced);
  const saved = offerSavings(priced);
  const offers = [...new Set(priced.flatMap((l) => (l.offerName ? [l.offerName] : [])))].join(", ");
  // Nothing charged for the goods, nothing charged to bring them.
  const fee = values.fulfilment === "delivery" && !whollyFree(priced) ? settings.deliveryFeePaise : 0;
  const total = Math.max(0, items - values.discountPaise) + fee;
  const kitchen = useMemo(() => buildSheetTotals([{ lines: complete }], catalogue), [complete, catalogue]);
  const late = Boolean(values.requiredDate) && isLateRequest(values.requiredDate, today, settings.lateOrderDays);
  // Only nag about a line once something has been chosen on it.
  const shownIssues = issues.filter((i) => fields.lines !== undefined || complete.some((l) => values.lines.indexOf(l) === i.line));

  const save = async (andConfirm: boolean) => {
    // Saved now, a file still on its way would be left behind.
    if (uploading) return void toast.info("A file is still uploading. Save once it has finished.");
    // Commit whatever field still has focus (a half-typed date or sweet).
    (document.activeElement as HTMLElement | null)?.blur();
    setBusy(true);
    setError(null);
    setFields({});
    await new Promise((r) => setTimeout(r, 0));
    const body = bodyOf(latest.current);
    try {
      const saved = order
        ? await client.patch<OrderDetail>(`/api/orders/${order.id}`, { ...body, revision: order.revision, changeNote })
        : await client.post<OrderDetail>("/api/orders", body);
      const files = order ? [] : (latest.current.files ?? []);
      if (files.length) {
        // Stays on screen until dismissed: missing it would leave the order without its files.
        await keepWithOrder(client, saved.ref, files.map((f) => f.upload)).catch((err) => toast.error(`${saved.orderNo} is saved, but its files were not: ${errorMessage(err)} Add them on the order's page.`, { duration: 0 }));
      }
      // A change to the billing, contact, purchase order or payment date is saved without a new revision.
      const edited = JSON.stringify(latest.current) !== initial.current;
      initial.current = JSON.stringify(latest.current);
      finished.current = true;
      unfinished.drop(key);
      toast.success(order ? (saved.revision > order.revision ? `${saved.orderNo} amended (revision ${saved.revision})` : edited ? `${saved.orderNo} saved` : "Nothing changed") : `${saved.orderNo} saved as draft`);
      nav.replace(`/orders/${saved.ref}${andConfirm && saved.status !== "confirmed" ? "?do=confirm" : ""}`);
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError) setFields({ lines: "shown", ...err.fields });
      setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
    } finally {
      setBusy(false);
    }
  };
  const latest = useRef(values);
  latest.current = values;

  /** A new order is kept in Drafts when you leave; changes to a saved one are not, so ask. */
  const leave = async () => {
    if (order && dirty && !(await confirm({ title: "Discard your changes?", message: "This order has not been saved.", confirmLabel: "Discard", tone: "danger" }))) return;
    nav.back();
  };
  const discard = async () => {
    const message = values.writtenRef ? "What you typed will be removed. The written page stays in Drafts." : "What you typed or wrote will be removed.";
    if (!(await confirm({ title: "Discard this order?", message, confirmLabel: "Discard", tone: "danger" }))) return;
    finished.current = true;
    unfinished.drop(key);
    nav.back();
  };

  const sheets = order ? order.written : inkedPages(values.written);
  /** Nothing typed yet: the written page can be kept as the order. */
  const onlyWritten = !hasContent({ ...values, written: undefined });

  const storePage = () => client.post("/api/written", { pages: inkedPages(latest.current.written), ref: latest.current.writtenRef });
  const savePage = async () => {
    setSavingPage(true);
    try {
      await storePage();
      finished.current = true;
      unfinished.drop(key);
      toast.success("Written order saved in Drafts");
      nav.replace("/drafts");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingPage(false);
    }
  };
  /** More written on a saved page is saved back as the pad closes, so it is not lost if the typing is left for later. */
  const closePad = () => {
    setWriting(false);
    const pages = JSON.stringify(values.written ?? []);
    if (!values.writtenRef || !hasInk(values.written) || pages === pagesOnServer.current) return;
    pagesOnServer.current = pages;
    void storePage().catch((err) => toast.error(errorMessage(err)));
  };

  useShortcuts([
    { keys: "alt+w", label: "Write by hand", group: "Order form", bar: true, disabled: Boolean(order), run: () => setWriting(true) },
    { keys: "ctrl+s", label: order ? "Save changes" : "Save draft", group: "Order form", bar: true, disabled: busy, run: () => void save(false) },
    { keys: "ctrl+enter", label: "Save and confirm", group: "Order form", bar: order?.status !== "confirmed", disabled: busy, run: () => void save(true) },
    { keys: "esc", label: "Back", group: "Order form", bar: true, run: () => void leave() },
    { keys: BY_HAND_KEYS.allFree, label: "Whole order free", group: "Order form", disabled: !biller, run: () => freeAll(!allFree) },
    { keys: BY_HAND_KEYS.coupon, label: "Coupon code", group: "Order form", run: () => openCoupons(form.current ?? document) },
  ]);

  return (
    <Page
      wide
      title={order ? `Edit ${order.orderNo}` : "New order"}
      description={order ? `Revision ${order.revision}. Saving replaces the earlier quantities everywhere.` : "Enter moves to the next field. Leave any time: it waits in Drafts."}
      actions={
        order ? null : (
          <Button type="button" variant="secondary" title={keyLabel("alt+w")} onClick={() => setWriting(true)}>
            <PenLine size={16} /> Write by hand
          </Button>
        )
      }
    >
      {order ? null : (
        <Letterpad
          open={writing}
          pages={values.written ?? []}
          onPages={(written) => set({ written })}
          onSave={onlyWritten ? () => void savePage() : undefined}
          saving={savingPage}
          onClose={closePad}
        />
      )}
      <form
        ref={form}
        className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]"
        onKeyDown={(e) => {
          // Ctrl shortcuts (Command on a Mac) work while typing.
          if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "Enter")) {
            e.preventDefault();
            e.stopPropagation();
            void save(e.key === "Enter");
            return;
          }
          if (e.key === "Escape" && !e.defaultPrevented) {
            e.preventDefault();
            (e.target as HTMLElement).blur();
            return;
          }
          enterAdvance(e);
        }}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <div className="min-w-0 space-y-3">
          {sheets.length ? (
            <Card>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Written order</h2>
                {order ? null : (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setWriting(true)}>
                    Write more
                  </Button>
                )}
              </div>
              {/* Capped, so a long order does not push the boxes it is being typed into off the screen. */}
              <div className="max-h-[36dvh] space-y-2 overflow-y-auto">
                {sheets.map((page, i) => (
                  <InkSheet key={i} page={page} />
                ))}
              </div>
            </Card>
          ) : null}
          <Card>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Field className="max-sm:col-span-2" label="Mobile number" htmlFor="phone" error={fields.phone} hint={known ? `Known customer: ${known.orderCount} orders` : undefined}>
                <PhoneInput id="phone" autoFocus={!order && !startAdding} value={values.phone} invalid={Boolean(fields.phone)} onChange={(phone) => set({ phone })} />
              </Field>
              <Field className="max-sm:col-span-2" label="Customer name" htmlFor="name" error={fields.customerName}>
                {canSuggest ? (
                  <Combobox
                    mode="suggest"
                    id="name"
                    autoFocus={Boolean(order)}
                    invalid={Boolean(fields.customerName)}
                    value={values.customerName}
                    onChange={(customerName) => set({ customerName })}
                    loadOptions={findCustomers}
                    minChars={2}
                    emptyText="Not a saved customer yet"
                    onPick={(option) => chooseCustomer(option.data!)}
                  />
                ) : (
                  <Input id="name" autoFocus={Boolean(order)} value={values.customerName} invalid={Boolean(fields.customerName)} onChange={(e) => set({ customerName: e.target.value })} />
                )}
              </Field>
              <Field label="Required date" error={fields.requiredDate}>
                <DateInput aria-label="Required date" value={values.requiredDate} min={today} onChange={(requiredDate) => set({ requiredDate })} />
              </Field>
              <Field label="Time" optional>
                <Picker mode="time" aria-label="Time" placeholder="e.g. 5 pm" value={values.requiredTime} onChange={(requiredTime) => set({ requiredTime })} />
              </Field>
            </div>
            {known?.kind === "business" && !values.billing && !gstinState(known.gstin) ? (
              <p className="mt-1.5 text-xs text-slate-500">{known.companyName} is a business with no GSTIN saved: choose “GST invoice” and enter it to bill them with GST details.</p>
            ) : null}
            <div className="mt-1.5 flex flex-wrap items-end gap-3">
              <Field label="Pickup or delivery">
                <SegmentedControl
                  label="Pickup or delivery"
                  value={values.fulfilment}
                  onChange={(fulfilment) => set({ fulfilment })}
                  options={[
                    { value: "pickup", label: short("Store pickup", "Pickup") },
                    { value: "delivery", label: short("Local delivery", "Delivery") },
                  ]}
                />
              </Field>
              {!order ? (
                <Field label="Ordered by">
                  <SegmentedControl
                    label="Ordered by"
                    className="max-sm:[&_span]:px-2"
                    value={values.source}
                    onChange={(source) => set({ source })}
                    options={[
                      { value: "counter", label: "Counter" },
                      { value: "phone", label: "Phone" },
                      { value: "whatsapp", label: "WhatsApp" },
                      { value: "online", label: "Online" },
                    ]}
                  />
                </Field>
              ) : null}
              <Field label="Bill">
                <SegmentedControl
                  label="Bill"
                  value={values.billing ? "gst" : "cash"}
                  onChange={(type) => set({ billing: type === "gst" ? ((known && billingFrom(known)) ?? { ...blankBilling, company: known?.companyName ?? "" }) : null })}
                  options={[
                    { value: "cash", label: short("Cash customer", "Cash") },
                    { value: "gst", label: short("GST invoice", "GST") },
                  ]}
                />
              </Field>
            </div>
            {values.billing ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Company name" htmlFor="bill-company" error={fields["billing.company"]}>
                  <Input id="bill-company" maxLength={160} value={values.billing.company} invalid={Boolean(fields["billing.company"])} onChange={(e) => setBilling({ company: e.target.value })} />
                </Field>
                <Field label="GSTIN" htmlFor="bill-gstin" error={fields["billing.gstin"]} hint={GST_STATES[gstinState(values.billing.gstin)]}>
                  <Input id="bill-gstin" autoCapitalize="characters" maxLength={15} value={values.billing.gstin} invalid={Boolean(fields["billing.gstin"])} onChange={(e) => setBilling({ gstin: e.target.value.toUpperCase() })} />
                </Field>
                <Field className="sm:col-span-2" label="Billing address" htmlFor="bill-address" optional error={fields["billing.address"]}>
                  <Input id="bill-address" maxLength={500} placeholder={values.fulfilment === "delivery" ? "Blank: the delivery address" : undefined} value={values.billing.address} onChange={(e) => setBilling({ address: e.target.value })} />
                </Field>
              </div>
            ) : null}
            {values.fulfilment === "delivery" ? (
              <div className="mt-3">
                <Field label="Complete delivery address" htmlFor="address" error={fields.address}>
                  <Textarea id="address" rows={2} value={values.address} invalid={Boolean(fields.address)} onChange={(e) => set({ address: e.target.value })} />
                </Field>
              </div>
            ) : null}
            <div className="mt-2">
              <MoreDetails startOpen={Object.values(extras).some(Boolean)} forceOpen={Object.keys(fields).some((k) => k.startsWith("extras."))}>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Contact person" htmlFor="contact-name" optional error={fields["extras.contactName"]} hint="Who receives it, if not the customer">
                    <Input id="contact-name" maxLength={80} value={extras.contactName} invalid={Boolean(fields["extras.contactName"])} onChange={(e) => setExtras({ contactName: e.target.value })} />
                  </Field>
                  <Field label="Contact number" htmlFor="contact-phone" optional error={fields["extras.contactPhone"]}>
                    <PhoneInput id="contact-phone" value={extras.contactPhone} invalid={Boolean(fields["extras.contactPhone"])} onChange={(contactPhone) => setExtras({ contactPhone })} />
                  </Field>
                  <Field label="Payment due" optional error={fields["extras.paymentDueDate"]}>
                    <DateInput aria-label="Payment due" value={extras.paymentDueDate} onChange={(paymentDueDate) => setExtras({ paymentDueDate })} />
                  </Field>
                  <Field label="PO number" htmlFor="po-number" optional error={fields["extras.poNumber"]} hint="The buyer's purchase order">
                    <Input id="po-number" maxLength={40} value={extras.poNumber} invalid={Boolean(fields["extras.poNumber"])} onChange={(e) => setExtras({ poNumber: e.target.value })} />
                  </Field>
                  <Field label="PO date" optional error={fields["extras.poDate"]}>
                    <DateInput aria-label="PO date" value={extras.poDate} onChange={(poDate) => setExtras({ poDate })} />
                  </Field>
                </div>
              </MoreDetails>
            </div>
            {late ? (
              <div className="mt-2">
                <Warning>Late request: production and management must approve before it is confirmed.</Warning>
              </div>
            ) : null}
          </Card>

          <LineEditor lines={values.lines} onChange={(lines) => set({ lines })} catalogue={catalogue} issues={shownIssues} startAdding={startAdding} previous={order?.lines} bulk cover={cover} byHand={biller} coupon={coupon} />

          <Card>
            <Field label="Notes for this order" htmlFor="notes" optional hint="Printed on the Sales Order. A note for one item goes on that item.">
              <Textarea id="notes" rows={2} placeholder="Special packing, message cards, ribbon colour, delivery instructions…" value={values.notes} onChange={(e) => set({ notes: e.target.value })} />
            </Field>
          </Card>

          {order ? null : (
            <NewOrderFiles
              files={values.files ?? []}
              onAdd={(added) => setValues((v) => ({ ...v, files: [...(v.files ?? []), ...added] }))}
              onRemove={(upload) => setValues((v) => ({ ...v, files: (v.files ?? []).filter((f) => f.upload !== upload) }))}
              onBusy={setUploading}
            />
          )}
        </div>

        <aside className="min-w-0 space-y-3 xl:sticky xl:top-4 xl:self-start">
          <Card>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between">
                <dt>Boxes</dt>
                <dd className="font-semibold tabular-nums">{totalBoxes(complete)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Items</dt>
                <dd className="text-right tabular-nums">
                  {saved > 0 ? <s className="mr-1.5 text-xs text-slate-500">{formatMoney(items + saved)}</s> : null}
                  {formatMoney(items)}
                </dd>
              </div>
              {saved > 0 ? (
                <p className="text-right text-xs font-semibold text-status-success-fg">
                  {offers || "Offer"}: {formatMoney(saved)} off
                </p>
              ) : null}
              {values.discountPaise ? (
                <div>
                  <div className="flex justify-between gap-2">
                    <dt>Discount</dt>
                    <dd className="text-status-success-fg tabular-nums">−{formatMoney(values.discountPaise)}</dd>
                  </div>
                  {values.discountReason ? <p className="text-xs break-words text-slate-500">{values.discountReason}</p> : null}
                </div>
              ) : null}
              {freeValue(priced) ? (
                <div className="flex justify-between gap-2 text-status-warning-fg">
                  <dt>Complimentary</dt>
                  <dd className="tabular-nums">{formatMoney(freeValue(priced))} not charged</dd>
                </div>
              ) : null}
              {fee ? (
                <div className="flex justify-between">
                  <dt>Delivery</dt>
                  <dd className="tabular-nums">{formatMoney(fee)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-border pt-1 text-lg font-bold">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatMoney(total)}</dd>
              </div>
            </dl>
            <div className="mt-3 space-y-2 border-t border-border pt-3">
              <CouponBox coupon={coupon} lines={priced} catalogue={catalogue} onChange={(code) => set({ coupon: code })} />
              {fields.coupon ? <Warning>{fields.coupon}</Warning> : null}
              {biller ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Checkbox data-free-all label="Whole order complimentary" checked={allFree} onChange={(e) => freeAll(e.target.checked)} />
                  <Kbd className="pointer-coarse:hidden">{keyLabel(BY_HAND_KEYS.allFree)}</Kbd>
                </div>
              ) : null}
              {anyFree && biller ? <FreeReason value={values.complimentaryReason ?? ""} error={fields.complimentaryReason} onChange={(complimentaryReason) => set({ complimentaryReason })} /> : null}
              {anyFree && !biller && values.complimentaryReason ? <p className="text-xs break-words text-slate-500">{values.complimentaryReason}</p> : null}
              {biller ? <LineKeys /> : null}
            </div>
            {can("discounts") ? (
              <div className="mt-3 space-y-2 border-t border-border pt-3">
                <Field label="One-off discount (₹)" htmlFor="discount" optional error={fields.discountPaise}>
                  <RupeeInput id="discount" value={values.discountPaise} invalid={Boolean(fields.discountPaise)} onChange={(discountPaise) => set({ discountPaise })} />
                </Field>
                {values.discountPaise ? (
                  <Field label="Why is it given?" htmlFor="discount-reason" error={fields.discountReason}>
                    <Input id="discount-reason" maxLength={200} value={values.discountReason} invalid={Boolean(fields.discountReason)} placeholder="Regular customer, damaged box…" onChange={(e) => set({ discountReason: e.target.value })} />
                  </Field>
                ) : null}
                {values.discountPaise > items && complete.length ? <Warning>The discount cannot be more than the items total, {formatMoney(items)}.</Warning> : null}
              </div>
            ) : null}
            {kitchen.rows.length ? (
              <div className="mt-3 border-t border-border pt-2">
                <p className="text-overline font-semibold text-slate-500 uppercase">For the kitchen</p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {kitchen.rows.map((r) => (
                    <li key={r.productId} className="flex justify-between gap-2">
                      <span className="truncate">{r.name}</span>
                      <span className="shrink-0 font-semibold tabular-nums">{[r.weightGrams ? formatWeight(r.weightGrams) : "", r.specialPieces ? `${r.specialPieces} pc` : "", r.boxesEach ? `× ${r.boxesEach}` : ""].filter(Boolean).join(" + ")}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>

          {order?.status === "confirmed" ? (
            <Field label="Who asked for this change?" htmlFor="change" error={fields.changeNote}>
              <Input id="change" value={changeNote} invalid={Boolean(fields.changeNote)} placeholder="Customer, on the phone" onChange={(e) => setChangeNote(e.target.value)} />
            </Field>
          ) : null}
          {order?.invoice?.onPortal?.length ? (
            <Notice tone="warning">
              Saving a change cancels invoice {order.invoice.invoiceNo}, which is on a government portal. {portalWarning(order.invoice.onPortal)}
            </Notice>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Button type="button" fullWidth className="max-sm:whitespace-normal" disabled={busy} onClick={() => void save(order?.status !== "confirmed")}>
            {busy ? "Saving…" : order?.status === "confirmed" ? `Save changes (${keyLabel("ctrl+s")})` : `Save and confirm (${keyLabel("ctrl+enter")})`}
          </Button>
          {order?.status !== "confirmed" ? (
            <Button type="button" fullWidth variant="secondary" disabled={busy} onClick={() => void save(false)}>
              Save draft ({keyLabel("ctrl+s")})
            </Button>
          ) : null}
          <Button type="button" fullWidth variant="ghost" onClick={() => void leave()}>
            Back (Esc)
          </Button>
          {keepable ? (
            <Button type="button" fullWidth variant="ghost" onClick={() => void discard()}>
              Discard this order
            </Button>
          ) : null}
        </aside>
      </form>
    </Page>
  );
}
