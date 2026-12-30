/** Stock entered by hand: opening stock, a count correction, wastage, and low-stock levels. */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { DISPLAY_UNIT, formatMoney, formatQty, todayIso, type StockAction, type StockEntry, type StockLedger, type UnitKind } from "@hetal/core";
import { Button, Combobox, Field, Input, Modal, Notice, Picker } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { useSave } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";
import { longDate } from "./period";
import { MoneyInput, QtyInput, enterThenSave, expiryText, parsePaise, parseQty, qtyText, type StockTarget } from "./stockInput";

/** A short form in a dialog: Enter on the last box saves. */
function ShortDialog({ title, submit, busy, disabled, error, onSubmit, onClose, children }: { title: string; submit: string; busy: boolean; disabled: boolean; error: string | null; onSubmit: () => void; onClose: () => void; children: ReactNode }) {
  const formId = useId();
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" form={formId} disabled={disabled || busy}>
            {busy ? "Saving…" : submit}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onKeyDown={enterThenSave}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          e.stopPropagation();
          if (!disabled && !busy) onSubmit();
        }}
      >
        {children}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </form>
    </Modal>
  );
}

const TITLES: Record<StockAction, string> = { opening: "Opening stock", count: "Correct the count", waste: "Wastage" };

export interface EntryRequest {
  action: StockAction;
  target: StockTarget;
  /** Wastage started from an expiry warning: the batch that expires on this day is chosen. */
  expiresOn?: string;
}

export function StockEntryDialog({ action, target, expiresOn, onClose, onDone }: EntryRequest & { onClose: () => void; onDone: () => void }) {
  const { client } = useApp();
  const { unit, kind, itemId } = target;
  const { save, busy, error, fields } = useSave();
  const [quantity, setQuantity] = useState("");
  const [rate, setRate] = useState(target.ratePaise ? String(target.ratePaise / 100) : "");
  const [receivedOn, setReceivedOn] = useState("");
  const [expires, setExpires] = useState("");
  const [note, setNote] = useState("");
  const [batchId, setBatchId] = useState("");
  const today = todayIso();

  // Only wastage picks a batch.
  const ledger = useQuery(
    () => (action === "waste" ? client.get<StockLedger>("/api/stock/ledger", { kind, ref: itemId }) : Promise.resolve(null)),
    [action, kind, itemId],
    ["stock"],
  );
  const batches = ledger.data?.batches ?? [];
  const preset = useRef(false);
  useEffect(() => {
    if (preset.current || !expiresOn || !batches.length) return;
    preset.current = true;
    const found = batches.find((b) => b.expiresOn === expiresOn);
    if (!found) return;
    setBatchId(found.id);
    setQuantity(qtyText(found.qty, unit));
    setNote("Expired");
  }, [batches, expiresOn, unit]);

  const onHand = ledger.data?.onHandQty ?? target.onHandQty;
  const qty = parseQty(quantity, unit);
  const difference = action === "count" && qty !== null ? qty - onHand : 0;
  const per = DISPLAY_UNIT[unit] === "pcs" ? "piece" : DISPLAY_UNIT[unit];

  const submit = () => {
    if (qty === null) return;
    const item = { kind, itemId };
    const body: StockEntry =
      action === "opening"
        ? { action, ...item, qty, ratePaise: parsePaise(rate), receivedOn, expiresOn: expires, note }
        : action === "count"
          ? { action, ...item, countedQty: qty, note }
          : { action, ...item, qty, batchId: batchId || null, note };
    void save(async () => {
      await client.post("/api/stock/entries", body);
      onDone();
      onClose();
    }, "Stock saved");
  };

  return (
    <ShortDialog
      title={`${TITLES[action]}: ${target.name}`}
      submit="Save"
      busy={busy}
      disabled={qty === null || (action !== "count" && qty === 0) || (action === "waste" && note.trim().length < 3)}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="text-sm text-slate-600">
        Entered now: <span className="font-semibold text-ink tabular-nums">{formatQty(onHand, unit)}</span>
      </p>

      {action === "opening" ? (
        <>
          {onHand > 0 ? <Notice tone="warning">This is added to the {formatQty(onHand, unit)} already entered. If that figure is wrong, correct the count instead.</Notice> : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quantity to add" htmlFor="s-qty" error={fields.qty}>
              <QtyInput id="s-qty" unit={unit} autoFocus value={quantity} onChange={setQuantity} />
            </Field>
            <Field label={`Rate per ${per}`} htmlFor="s-rate" error={fields.ratePaise} hint={parsePaise(rate) ? (qty ? `Worth ${formatMoney(Math.round((qty * parsePaise(rate)) / (unit === "count" ? 1 : 1000)))}` : "What it cost") : "Blank counts as costing nothing"}>
              <MoneyInput id="s-rate" value={rate} onChange={setRate} />
            </Field>
          </div>
          <MoreDetails forceOpen={Boolean(fields.receivedOn || fields.expiresOn)}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Came in on" htmlFor="s-in" optional error={fields.receivedOn} hint="Older stock is used first">
                <Picker id="s-in" aria-label="Came in on" max={today} placeholder="Today" value={receivedOn} onChange={setReceivedOn} />
              </Field>
              <Field label="Expires on" htmlFor="s-exp" optional error={fields.expiresOn}>
                <Picker id="s-exp" aria-label="Expires on" placeholder="DD/MM/YYYY" value={expires} onChange={setExpires} />
              </Field>
            </div>
            <Field label="Note" htmlFor="s-note" optional>
              <Input id="s-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </MoreDetails>
        </>
      ) : null}

      {action === "count" ? (
        <>
          <Field label="Counted on the shelf" htmlFor="s-qty" error={fields.countedQty}>
            <QtyInput id="s-qty" unit={unit} autoFocus value={quantity} onChange={setQuantity} />
          </Field>
          {qty !== null ? (
            <Notice tone={difference < 0 ? "warning" : "info"}>
              {difference === 0
                ? "That matches: nothing changes."
                : difference < 0
                  ? `${formatQty(-difference, unit)} less than entered. It comes off the oldest stock.`
                  : target.ratePaise
                    ? `${formatQty(difference, unit)} more than entered, valued at ${formatMoney(target.ratePaise)} per ${per}.`
                    : `${formatQty(difference, unit)} more than entered. No rate is known for it yet: use Opening stock to give it one.`}
            </Notice>
          ) : null}
          <MoreDetails>
            <Field label="Note" htmlFor="s-note" optional>
              <Input id="s-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </MoreDetails>
        </>
      ) : null}

      {action === "waste" ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Quantity thrown away" htmlFor="s-qty" error={fields.qty}>
              <QtyInput id="s-qty" unit={unit} autoFocus value={quantity} onChange={setQuantity} />
            </Field>
            <Field label="From" htmlFor="s-batch">
              <Combobox
                id="s-batch"
                value={batchId}
                onChange={setBatchId}
                options={[
                  { value: "", label: "Oldest stock first" },
                  ...batches.map((b) => ({ value: b.id, label: `${formatQty(b.qty, unit)} of ${longDate(b.receivedAt.slice(0, 10))}${b.expiresOn ? ` · ${expiryText(b.expiresOn, today)}` : ""}` })),
                ]}
              />
            </Field>
          </div>
          <Field label="What happened" htmlFor="s-note" error={fields.note}>
            <Input id="s-note" placeholder="Expired, damaged, spilt…" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </>
      ) : null}
    </ShortDialog>
  );
}

/** One level for several items at once. Items measured differently have a box each. */
export function StockLevelDialog({ targets, onClose, onDone }: { targets: StockTarget[]; onClose: () => void; onDone: () => void }) {
  const { client } = useApp();
  const { save, busy, error } = useSave();
  const units = [...new Set(targets.map((t) => t.unit))];
  const same = targets.every((t) => t.minQty === targets[0]!.minQty);
  const [typed, setTyped] = useState<Partial<Record<UnitKind, string>>>(() => (units.length === 1 && same ? { [units[0]!]: qtyText(targets[0]!.minQty, units[0]!) } : {}));
  const single = units.length === 1;
  // With one kind of unit a blank box takes the warning away; with several it leaves those items as they are.
  const changed = targets.filter((t) => single || (typed[t.unit] ?? "").trim() !== "");
  const label: Record<UnitKind, string> = { weight: "Items by weight", volume: "Items by volume", count: "Items by count" };

  const submit = () =>
    void save(async () => {
      await client.patch("/api/stock/levels", { levels: changed.map((t) => ({ kind: t.kind, itemId: t.itemId, minQty: parseQty(typed[t.unit] ?? "", t.unit) })) });
      onDone();
      onClose();
    }, "Low-stock level saved");

  return (
    <ShortDialog title={targets.length === 1 ? `Low-stock level: ${targets[0]!.name}` : `Low-stock level for ${targets.length} items`} submit="Save" busy={busy} disabled={!changed.length} error={error} onSubmit={submit} onClose={onClose}>
      {units.map((unit, i) => (
        <Field
          key={unit}
          label={single ? "Warn when below" : `${label[unit]}: warn when below`}
          htmlFor={`l-${unit}`}
          hint={single ? "Blank = no warning" : "Blank = leave as it is"}
        >
          <QtyInput id={`l-${unit}`} unit={unit} autoFocus={i === 0} value={typed[unit] ?? ""} onChange={(text) => setTyped((v) => ({ ...v, [unit]: text }))} />
        </Field>
      ))}
    </ShortDialog>
  );
}

/** A level edited where it stands in the list: Enter or leaving saves, Esc puts it back. */
export function LevelCell({ target, editing, onEdit }: { target: StockTarget; editing: boolean; onEdit: (editing: boolean) => void }) {
  const { client } = useApp();
  const { save } = useSave();
  const [text, setText] = useState("");
  const done = useRef(false);
  useEffect(() => {
    if (!editing) return;
    done.current = false;
    setText(qtyText(target.minQty, target.unit));
  }, [editing]);

  const commit = () => {
    if (done.current) return;
    done.current = true;
    onEdit(false);
    const minQty = parseQty(text, target.unit);
    if (minQty === target.minQty) return;
    void save(async () => {
      await client.patch("/api/stock/levels", { levels: [{ kind: target.kind, itemId: target.itemId, minQty }] });
    }, `Low-stock level of ${target.name} saved`);
  };

  if (!editing)
    return (
      <button
        type="button"
        title="Change the low-stock level (L)"
        className="rounded-md border border-dashed border-border-control px-2 py-0.5 text-sm whitespace-nowrap tabular-nums hover:border-brand-600 hover:bg-brand-50 pointer-coarse:min-h-10"
        onClick={(e) => {
          e.stopPropagation();
          onEdit(true);
        }}
      >
        {target.minQty === null ? <span className="text-slate-400">Set</span> : formatQty(target.minQty, target.unit)}
      </button>
    );
  return (
    <span className="block w-24" onClick={(e) => e.stopPropagation()}>
      <QtyInput
        aria-label={`Low-stock level of ${target.name}`}
        unit={target.unit}
        autoFocus
        value={text}
        onChange={setText}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            done.current = true;
            onEdit(false);
          }
        }}
      />
    </span>
  );
}
