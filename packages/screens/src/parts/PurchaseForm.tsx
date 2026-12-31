/**
 * The one form for a purchase: a draft, an order to a supplier, or something bought and received on the spot (the
 * daily milk). Built to be typed: items by a few letters, quantities as "2", "1.5 kg" or "500g", Enter moves on.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Plus, Trash2, UserPlus } from "lucide-react";
import {
  perUnit,
  amountFor,
  formatMoney,
  formatQty,
  purchaseTax,
  splitTax,
  todayIso,
  type PurchaseDetail,
  type PurchaseItem,
  type PurchaseOptions,
  type StockAlerts,
  type SupplierPaymentMethod,
} from "@hetal/core";
import { Button, Card, Combobox, DateInput, Field, IconButton, Input, Notice, Picker, SegmentedControl, Textarea, enterAdvance, keyLabel, useConfirm, useShortcuts, type ComboboxOption } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { hasMouse, moneyText, toPaise, useSave } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";
import { PAY_OPTIONS, SupplierDialog, blankSupplier } from "./PurchaseDialogs";
import { KeyHint, QtyInput, parseQty, qtyText, rupeeText } from "./purchaseShared";
import { LoadError, Loading, Page } from "./shared";

/** What a new purchase starts with: `/purchases?new=1&items=material:<id>,product:<id>` and the like. */
export interface PurchasePreset {
  items: string[];
  supplierId: string;
  /** Bought and received now. */
  receive: boolean;
  /** Ref of an earlier purchase to copy. */
  again: string;
}

interface FormLine {
  key: string;
  /** The line's id on a saved purchase. */
  id?: string;
  /** "material:<id>" or "product:<id>". */
  item: string;
  qty: string;
  rate: string;
  gst: string;
  expiresOn: string;
}

type SaveAs = "draft" | "ordered" | "received";

interface Values {
  supplierId: string;
  orderDate: string;
  expectedDate: string;
  billNo: string;
  billDate: string;
  notes: string;
  lines: FormLine[];
  save: SaveAs;
  paid: SupplierPaymentMethod | "later";
  /** Left empty: the whole amount. */
  amount: string;
  reference: string;
}

const newKey = () => Math.random().toString(36).slice(2, 10);
const blankLine = (): FormLine => ({ key: newKey(), item: "", qty: "", rate: "", gst: "0", expiresOn: "" });
const itemKey = (i: { kind: string; itemId: string }) => `${i.kind}:${i.itemId}`;

function lineFor(item: PurchaseItem, qty: number): FormLine {
  return { key: newKey(), item: itemKey(item), qty: qtyText(qty, item.unit), rate: rupeeText(item.ratePaise), gst: String(item.gstRate), expiresOn: "" };
}

function starting(options: PurchaseOptions, preset: PurchasePreset, source: PurchaseDetail | null, editing: boolean, alerts: StockAlerts | null): Values {
  const items = new Map(options.items.map((i) => [itemKey(i), i]));
  const base: Values = { supplierId: preset.supplierId, orderDate: todayIso(), expectedDate: "", billNo: "", billDate: "", notes: "", lines: [], save: preset.receive ? "received" : "ordered", paid: "cash", amount: "", reference: "" };

  if (source) {
    const lines = source.lines.map((l): FormLine => ({ key: newKey(), id: editing ? l.id : undefined, item: itemKey(l), qty: qtyText(l.qty, l.unit), rate: rupeeText(l.ratePaise), gst: String(l.gstRate), expiresOn: "" }));
    if (editing) {
      const save: SaveAs = preset.receive ? "received" : source.status === "draft" ? "draft" : "ordered";
      return { ...base, supplierId: source.supplierId ?? "", orderDate: preset.receive ? todayIso() : source.orderDate, expectedDate: source.expectedDate ?? "", billNo: source.billNo, billDate: source.billDate ?? "", notes: source.notes, lines, save };
    }
    // Buying the same again: a cash buy (the daily milk) is received at once.
    return { ...base, supplierId: source.supplierId ?? "", lines, save: preset.receive || !source.supplierId ? "received" : "ordered" };
  }

  const wanted = preset.items.flatMap((key) => {
    const item = items.get(key);
    if (!item) return [];
    const alert = [...(alerts?.materials ?? []), ...(alerts?.finished ?? [])].find((a) => itemKey(a) === key);
    const suggested = alert?.suggestQty || item.reorderQty || 0;
    // What is already on order need not be ordered twice.
    const less = suggested - item.onOrderQty;
    return [{ item, qty: less > 0 ? less : suggested }];
  });
  const lines = wanted.map((w) => lineFor(w.item, w.qty));
  // One usual supplier for all of them: fill it in.
  const usual = new Set(wanted.map((w) => w.item.supplierId));
  const shared = usual.size === 1 ? [...usual][0] : null;
  const supplierId = preset.supplierId || (shared && options.suppliers.some((s) => s.id === shared && s.isActive) ? shared : "");
  return { ...base, supplierId, lines: lines.length ? lines : [blankLine()], save: preset.receive ? "received" : lines.length && !supplierId ? "draft" : "ordered" };
}

/** Loads what the form needs, then shows it. Later reloads never overwrite what is being typed. */
export function PurchaseFormPage({ editRef, preset }: { editRef?: string; preset: PurchasePreset }) {
  const { client, nav } = useApp();
  const options = useQuery(() => client.get<PurchaseOptions>("/api/purchases/options"), [], ["purchases", "stock", "catalogue"]);
  const from = editRef ?? preset.again;
  const wanted = preset.items.join(",");
  const start = useQuery(
    async () => {
      const [source, alerts] = await Promise.all([
        from ? client.get<PurchaseDetail>(`/api/purchases/${from}`) : Promise.resolve(null),
        wanted ? client.get<StockAlerts>("/api/stock/alerts") : Promise.resolve(null),
      ]);
      return { source, alerts };
    },
    [from, wanted],
    [],
  );
  /** Bumped by "save and start another", for an empty form. */
  const [round, setRound] = useState(0);

  const problem = options.error ?? start.error;
  if (!options.data || !start.data) {
    return (
      <Page wide title={editRef ? "Edit purchase" : "New purchase"}>
        {problem ? (
          <LoadError
            message={problem}
            onRetry={() => {
              options.reload();
              start.reload();
            }}
          />
        ) : (
          <Loading />
        )}
      </Page>
    );
  }
  const { source, alerts } = start.data;
  if (editRef && source && source.status !== "draft" && source.status !== "ordered") {
    return (
      <Page wide title={`Edit ${source.purchaseNo}`}>
        <Notice tone="warning" action={<Button size="sm" onClick={() => nav.replace(`/purchases/${editRef}`)}>Open it</Button>}>
          Its items can no longer be changed.
        </Notice>
      </Page>
    );
  }
  const again: PurchasePreset = { items: [], supplierId: "", receive: preset.receive, again: "" };
  return (
    <PurchaseForm
      key={round}
      options={options.data}
      editing={editRef ? source : null}
      initial={() => (round ? starting(options.data!, again, null, false, null) : starting(options.data!, preset, source, Boolean(editRef), alerts))}
      onAnother={() => setRound((n) => n + 1)}
      onSupplierAdded={options.reload}
    />
  );
}

function PurchaseForm({
  options,
  editing,
  initial,
  onAnother,
  onSupplierAdded,
}: {
  options: PurchaseOptions;
  editing: PurchaseDetail | null;
  initial: () => Values;
  onAnother: () => void;
  onSupplierAdded: () => void;
}) {
  const { client, nav } = useApp();
  const confirm = useConfirm();
  const { save, busy, error, fields } = useSave();
  const [start] = useState(initial);
  const [values, setValues] = useState(start);
  /** Problems found here, before asking the server. */
  const [missing, setMissing] = useState<Record<string, string>>({});
  /** The order the lines were sent in: the server numbers its complaints by it. */
  const [sent, setSent] = useState<string[]>([]);
  const [newSupplier, setNewSupplier] = useState(false);
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));
  const setLine = (key: string, patch: Partial<FormLine>) => setValues((v) => ({ ...v, lines: v.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));

  const items = useMemo(() => new Map(options.items.map((i) => [itemKey(i), i])), [options.items]);
  const supplier = options.suppliers.find((s) => s.id === values.supplierId);
  const interState = Boolean(supplier?.stateCode) && supplier!.stateCode !== options.stateCode;
  const receiving = values.save === "received";

  const priced = values.lines.map((line) => {
    const item = items.get(line.item);
    const qty = item ? parseQty(line.qty, item.unit) : 0;
    const amount = item ? amountFor(qty, toPaise(line.rate), item.unit) : 0;
    return { line, item, qty, amount, tax: purchaseTax(amount, Number(line.gst) || 0) };
  });
  const amount = priced.reduce((sum, p) => sum + p.amount, 0);
  const tax = priced.reduce((sum, p) => sum + p.tax, 0);
  const total = amount + tax;
  const split = splitTax(tax, interState);
  const advance = editing?.paidPaise ?? 0;
  const toPay = Math.max(0, total - advance);
  const paying = receiving && values.paid !== "later" ? (values.amount.trim() ? toPaise(values.amount) : toPay) : 0;

  /* ---------------------------------------------------------------- lines */

  const root = useRef<HTMLDivElement>(null);
  const focusAt = useRef<string | null>(null);
  const focusLine = (key: string) => root.current?.querySelector<HTMLInputElement>(`[data-line="${key}"] input`)?.focus();
  useEffect(() => {
    if (!focusAt.current) return;
    focusLine(focusAt.current);
    focusAt.current = null;
  }, [values.lines]);
  // A cash buy starts at the item; an order starts at the supplier.
  useEffect(() => {
    if (!editing && receiving && !values.lines[0]?.item && hasMouse()) setTimeout(() => focusLine(values.lines[0]!.key), 0);
  }, []);

  const addLine = () => {
    const line = blankLine();
    focusAt.current = line.key;
    setValues((v) => ({ ...v, lines: [...v.lines, line] }));
  };
  const removeLine = (key: string) => setValues((v) => ({ ...v, lines: v.lines.length > 1 ? v.lines.filter((l) => l.key !== key) : [blankLine()] }));

  const choose = (line: FormLine, value: string) => {
    const item = items.get(value)!;
    setLine(line.key, { item: value, rate: rupeeText(item.ratePaise), gst: String(item.gstRate), qty: line.qty || qtyText(item.reorderQty ?? 0, item.unit) });
  };

  const optionsFor = (chosen: string): ComboboxOption[] =>
    options.items
      .filter((i) => i.isActive || itemKey(i) === chosen)
      // Materials first: they are what is mostly bought, and "cashew" must not pick a sweet named after it.
      .sort((a, b) => Number(a.kind === "product") - Number(b.kind === "product"))
      .map((i) => {
        const group = i.kind === "product" ? "Finished goods" : i.group;
        return { value: itemKey(i), label: i.name, code: i.code, hint: `${group} · ${formatQty(i.onHandQty, i.unit)}`, keywords: `${group} ${i.group}` };
      });

  /* ---------------------------------------------------------------- saving */

  const dirty = () => JSON.stringify(values) !== JSON.stringify(start);
  const back = () => (editing ? nav.replace(`/purchases/${editing.ref}`) : nav.replace("/purchases"));
  const leave = async () => {
    if (dirty() && !(await confirm({ title: "Leave without saving?", message: "What has been typed will be lost.", confirmLabel: "Leave", cancelLabel: "Stay", tone: "danger" }))) return;
    back();
  };

  const submit = async (another: boolean) => {
    const lines = priced.filter((p) => p.line.item || p.line.qty.trim());
    const found: Record<string, string> = {};
    if (!lines.length) found.lines = "Add at least one item";
    for (const p of lines) {
      if (!p.item) found[`${p.line.key}.item`] = "Choose the item";
      else if (!p.qty) found[`${p.line.key}.qty`] = p.line.qty.trim() ? "A number, like 2 or 500g" : "Enter the quantity";
    }
    if (values.save === "ordered" && !values.supplierId) found.supplierId = "Choose the supplier you are ordering from";
    // Under a rupee short is the round-off.
    if (receiving && !values.supplierId && toPay - paying >= 100) found.supplierId = "Choose a supplier, or mark it paid in full";
    setMissing(found);
    if (Object.keys(found).length) return;

    setSent(lines.map((p) => p.line.key));
    const body = {
      supplierId: values.supplierId || null,
      orderDate: values.orderDate,
      expectedDate: values.save === "ordered" ? values.expectedDate || null : null,
      billNo: values.billNo,
      billDate: values.billDate || null,
      notes: values.notes,
      save: values.save,
      lines: lines.map((p) => ({
        id: p.line.id,
        kind: p.item!.kind,
        itemId: p.item!.itemId,
        qty: p.qty,
        ratePaise: toPaise(p.line.rate),
        gstRate: Number(p.line.gst) || 0,
        expiresOn: receiving ? p.line.expiresOn || null : null,
      })),
      payment: paying && values.paid !== "later" ? { method: values.paid, amountPaise: paying, reference: values.reference } : null,
    };
    await save(
      async () => {
        const saved = editing ? await client.patch<PurchaseDetail>(`/api/purchases/${editing.ref}`, body) : await client.post<PurchaseDetail>("/api/purchases", body);
        if (another) onAnother();
        else nav.replace(`/purchases/${saved.ref}`);
      },
      receiving ? "Received into stock" : values.save === "ordered" ? "Order saved" : "Draft saved",
    );
  };

  const saveLabel = receiving ? "Receive into stock" : values.save === "ordered" ? (editing?.status === "ordered" ? "Save order" : "Place order") : "Save draft";

  useShortcuts([
    { keys: "ctrl+s", label: saveLabel, group: "Purchase", bar: true, disabled: busy, run: () => void submit(false) },
    { keys: "ctrl+enter", label: "Save and start another", group: "Purchase", bar: true, disabled: busy || Boolean(editing), run: () => void submit(true) },
    { keys: "alt+a", label: "Add line", group: "Purchase", bar: true, run: addLine },
    { keys: "alt+n", label: "New supplier", group: "Purchase", bar: true, run: () => setNewSupplier(true) },
    { keys: "esc", label: "Back", group: "Purchase", bar: true, run: () => void leave() },
  ]);

  const errorFor = (key: string, field: "item" | "qty") => missing[`${key}.${field}`] ?? fields[`lines.${sent.indexOf(key)}.${field === "item" ? "itemId" : field}`];
  const columns = receiving ? "xl:grid-cols-[minmax(0,1fr)_8rem_8rem_5rem_7.5rem_10rem_2.25rem]" : "lg:grid-cols-[minmax(0,1fr)_8rem_8rem_5rem_7.5rem_2.25rem]";
  const wide = receiving ? "xl" : "lg";
  const hidden = wide === "xl" ? "xl:hidden" : "lg:hidden";

  return (
    <Page wide title={editing ? `Edit ${editing.purchaseNo}` : "New purchase"} description="Enter moves to the next field. Quantities can be typed as 2, 1.5 kg or 500g.">
      <form className="space-y-3" onKeyDown={enterAdvance} onSubmit={(e: FormEvent) => e.preventDefault()}>
        <Card>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_12rem_12rem]">
            <Field label="Supplier" htmlFor="po-supplier" optional={values.save !== "ordered"} error={missing.supplierId ?? fields.supplierId} className="sm:col-span-2 lg:col-span-1">
              <span className="flex gap-2">
                <Combobox
                  id="po-supplier"
                  mode="type"
                  className="min-w-0 flex-1"
                  autoFocus={!editing && !receiving && !values.supplierId && hasMouse()}
                  placeholder={receiving ? "Cash buy, or type a name…" : "Type a name…"}
                  value={values.supplierId || null}
                  options={[{ value: "", label: "No supplier (cash buy)" }, ...options.suppliers.filter((s) => s.isActive || s.id === values.supplierId).map((s) => ({ value: s.id, label: s.name, hint: s.gstin }))]}
                  onChange={(supplierId) => set({ supplierId })}
                />
                <Button type="button" variant="secondary" title={`New supplier (${keyLabel("alt+n")})`} onClick={() => setNewSupplier(true)}>
                  <UserPlus size={16} />{" "}
                  <span className="max-sm:hidden">
                    New <KeyHint keys="alt+n" />
                  </span>
                </Button>
              </span>
            </Field>
            <Field label={receiving ? "Bought on" : "Order date"} error={fields.orderDate}>
              <DateInput aria-label={receiving ? "Bought on" : "Order date"} value={values.orderDate} onChange={(orderDate) => orderDate && set({ orderDate })} />
            </Field>
            {values.save === "ordered" ? (
              <Field label="Expected by" optional error={fields.expectedDate}>
                <DateInput aria-label="Expected by" value={values.expectedDate} onChange={(expectedDate) => set({ expectedDate })} />
              </Field>
            ) : receiving ? (
              <Field label="Supplier's bill no." htmlFor="po-bill" optional error={fields.billNo}>
                <Input id="po-bill" value={values.billNo} onChange={(e) => set({ billNo: e.target.value })} />
              </Field>
            ) : null}
          </div>
        </Card>

        <div className="panel" ref={root}>
          <div className={`hidden gap-2 border-b border-border px-3 py-1.5 text-xs font-medium text-slate-500 ${wide === "xl" ? "xl:grid" : "lg:grid"} ${columns}`}>
            <span>Item</span>
            <span className="text-right">Quantity</span>
            <span className="text-right">Rate ₹ before GST</span>
            <span className="text-right">GST %</span>
            <span className="text-right">Amount</span>
            {receiving ? <span>Expires (optional)</span> : null}
            <span />
          </div>
          {priced.map(({ line, item, amount: lineAmount, tax: lineTaxPaise }, i) => {
            const itemError = errorFor(line.key, "item");
            const qtyError = errorFor(line.key, "qty");
            return (
              <div key={line.key} data-line={line.key} className="border-b border-border px-3 py-2 last:border-0">
                <div className={`grid grid-cols-6 items-start gap-2 ${columns}`}>
                  <div className={`col-span-6 min-w-0 ${wide === "xl" ? "xl:col-span-1" : "lg:col-span-1"}`}>
                    <Combobox mode="type" aria-label={`Item ${i + 1}`} placeholder="Raw material, box, finished item…" invalid={Boolean(itemError)} value={line.item || null} options={optionsFor(line.item)} onChange={(value) => choose(line, value)} />
                  </div>
                  <label className={`col-span-2 block ${wide === "xl" ? "xl:col-span-1" : "lg:col-span-1"}`}>
                    <span className={`text-xs text-slate-500 ${hidden}`}>Quantity</span>
                    <QtyInput label={`Quantity of item ${i + 1}`} unit={item?.unit ?? null} value={line.qty} invalid={Boolean(qtyError)} onChange={(qty) => setLine(line.key, { qty })} />
                  </label>
                  <label className={`col-span-2 block ${wide === "xl" ? "xl:col-span-1" : "lg:col-span-1"}`}>
                    <span className={`text-xs text-slate-500 ${hidden}`}>Rate ₹{item ? ` per ${perUnit(item.unit)}` : ""}</span>
                    <Input aria-label={`Rate of item ${i + 1}, before GST`} inputMode="decimal" className="text-right tabular-nums" value={line.rate} onFocus={(e) => e.target.select()} onChange={(e) => setLine(line.key, { rate: moneyText(e.target.value) })} />
                  </label>
                  <label className={`col-span-2 block ${wide === "xl" ? "xl:col-span-1" : "lg:col-span-1"}`}>
                    <span className={`text-xs text-slate-500 ${hidden}`}>GST %</span>
                    <Input aria-label={`GST rate of item ${i + 1}`} inputMode="decimal" className="text-right tabular-nums" value={line.gst} onFocus={(e) => e.target.select()} onChange={(e) => setLine(line.key, { gst: moneyText(e.target.value) })} />
                  </label>
                  <p className={`col-span-5 self-center text-right text-sm font-semibold tabular-nums ${receiving ? "sm:col-span-2 xl:col-span-1" : "lg:col-span-1"}`}>
                    {lineAmount ? formatMoney(lineAmount) : "—"}
                    {lineTaxPaise ? <span className="block text-xs font-normal text-slate-500">+ {formatMoney(lineTaxPaise)} GST</span> : null}
                  </p>
                  {receiving ? (
                    <div className="order-last col-span-6 sm:order-none sm:col-span-3 xl:col-span-1">
                      <Picker aria-label={`Expiry date of item ${i + 1}`} placeholder="Expires: +7, 25/1" min={values.orderDate} value={line.expiresOn} onChange={(expiresOn) => setLine(line.key, { expiresOn })} />
                    </div>
                  ) : null}
                  <IconButton type="button" tabIndex={-1} className="justify-self-end" icon={<Trash2 size={16} />} label="Remove line" onClick={() => removeLine(line.key)} />
                </div>
                {itemError || qtyError ? <p className="mt-1 text-xs font-medium text-red-600">{itemError ?? qtyError}</p> : null}
                {item ? (
                  <p className="mt-1 text-xs text-slate-500">
                    In stock {formatQty(item.onHandQty, item.unit)}
                    {item.minQty !== null ? <span className={item.onHandQty < item.minQty ? "font-semibold text-status-warning-fg" : undefined}> · low below {formatQty(item.minQty, item.unit)}</span> : null}
                    {item.onOrderQty ? <span className="font-semibold text-status-info-fg"> · {formatQty(item.onOrderQty, item.unit)} already on order</span> : null}
                    {item.ratePaise ? ` · last ${formatMoney(item.ratePaise)}/${perUnit(item.unit)}` : ""}
                  </p>
                ) : null}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-3 py-2">
            <Button type="button" size="sm" variant="secondary" onClick={addLine}>
              <Plus size={14} /> Add line <KeyHint keys="alt+a" />
            </Button>
            {missing.lines || fields.lines ? <span className="text-xs font-medium text-red-600">{missing.lines ?? fields.lines}</span> : null}
          </div>
        </div>

        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Card className="min-w-0 space-y-3">
            <SegmentedControl
              label="Save as"
              fullWidth
              value={values.save}
              onChange={(next) => set({ save: next })}
              options={[
                { value: "draft", label: "Draft", disabled: advance > 0 },
                { value: "ordered", label: "Ordered" },
                { value: "received", label: "Bought & received" },
              ]}
            />
            <p className="text-xs text-slate-500">
              {receiving ? "The goods go into stock as soon as this is saved." : values.save === "ordered" ? "Stock changes only when the goods are received." : "A list to finish later. Nothing is ordered yet."}
            </p>
            {receiving ? (
              <div className="space-y-2">
                <SegmentedControl label="Paid" fullWidth size="sm" value={values.paid} onChange={(paid) => set({ paid })} options={[...PAY_OPTIONS, { value: "later", label: "Pay later", disabled: !values.supplierId }]} />
                {values.paid === "later" ? null : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Amount paid ₹" htmlFor="po-paid" hint={advance ? `${formatMoney(advance)} was paid earlier` : "Empty: the whole total"} error={fields.amountPaise ?? fields.payment}>
                      <Input id="po-paid" inputMode="decimal" className="tabular-nums" placeholder={rupeeText(toPay)} value={values.amount} onChange={(e) => set({ amount: moneyText(e.target.value) })} />
                    </Field>
                    {values.paid === "cash" ? null : (
                      <Field label="Reference" htmlFor="po-ref" optional>
                        <Input id="po-ref" value={values.reference} onChange={(e) => set({ reference: e.target.value })} />
                      </Field>
                    )}
                  </div>
                )}
              </div>
            ) : null}
            <MoreDetails startOpen={Boolean(start.notes || start.billDate || (!receiving && start.billNo))} forceOpen={Boolean(fields.notes || fields.billDate)}>
              <div className="grid gap-3 sm:grid-cols-2">
                {receiving ? null : (
                  <Field label="Supplier's bill no." htmlFor="po-bill2" optional error={fields.billNo}>
                    <Input id="po-bill2" value={values.billNo} onChange={(e) => set({ billNo: e.target.value })} />
                  </Field>
                )}
                <Field label="Bill date" htmlFor="po-billdate" optional error={fields.billDate}>
                  <Picker id="po-billdate" aria-label="Bill date" max={todayIso()} value={values.billDate} onChange={(billDate) => set({ billDate })} />
                </Field>
              </div>
              <Field label="Notes" htmlFor="po-notes" optional error={fields.notes}>
                <Textarea id="po-notes" rows={2} value={values.notes} onChange={(e) => set({ notes: e.target.value })} />
              </Field>
            </MoreDetails>
          </Card>

          <Card className="min-w-0 space-y-2">
            <dl className="space-y-1 text-sm">
              <Row label="Before GST" value={formatMoney(amount)} />
              {interState ? (
                <Row label="IGST" value={formatMoney(split.igstPaise)} />
              ) : (
                <>
                  <Row label="CGST" value={formatMoney(split.cgstPaise)} />
                  <Row label="SGST" value={formatMoney(split.sgstPaise)} />
                </>
              )}
              <div className="flex justify-between border-t border-border pt-1 text-base font-semibold">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatMoney(total)}</dd>
              </div>
              {receiving && values.supplierId && toPay - paying > 99 ? <Row label="Left to pay" value={formatMoney(toPay - paying)} /> : null}
            </dl>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <Button type="button" fullWidth loading={busy} onClick={() => void submit(false)}>
              {saveLabel} <KeyHint keys="ctrl+s" />
            </Button>
            {editing ? null : (
              <Button type="button" fullWidth variant="secondary" disabled={busy} onClick={() => void submit(true)}>
                Save and start another <KeyHint keys="ctrl+enter" />
              </Button>
            )}
            <Button type="button" fullWidth variant="ghost" onClick={() => void leave()}>
              Back <KeyHint keys="esc" />
            </Button>
          </Card>
        </div>
      </form>

      {/* Outside the form: its own Enter and submit must not reach this one. */}
      {newSupplier ? (
        <SupplierDialog
          supplier={blankSupplier(options.stateCode)}
          onClose={() => setNewSupplier(false)}
          onSaved={(added) => {
            set({ supplierId: added.id });
            onSupplierAdded();
          }}
        />
      ) : null}
    </Page>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-slate-600">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
