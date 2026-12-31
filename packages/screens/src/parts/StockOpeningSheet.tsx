/**
 * Opening stock for many items on one screen: type what is on the shelves, what it cost and when it expires, then save
 * once. Enter and Tab move along, the arrows move down a column. Items that already have stock say so.
 */
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { DISPLAY_UNIT, amountFor, formatMoney, formatQty, todayIso, type OpeningStockInput, type StockKind, type UnitKind } from "@hetal/core";
import { Button, Checkbox, Input, Modal, Notice, Picker, SearchInput, StatusBadge, cn, keyLabel, parseTypedDate, useConfirm } from "@hetal/ui";
import { useApp } from "../context";
import { codeFirst } from "./itemCode";
import { useSave } from "./FormDialog";
import { longDate, plural } from "./period";
import { KeyHints, MoneyInput, QtyInput, parsePaise, parseQty, targetKey } from "./stockInput";

export interface SheetItem {
  kind: StockKind;
  itemId: string;
  code?: string;
  name: string;
  group: string;
  unit: UnitKind;
  onHandQty: number;
}

interface Typed {
  qty: string;
  rate: string;
  /** As typed: "25/1", "+10", "30 Jan 2027". */
  expires: string;
}

const BLANK: Typed = { qty: "", rate: "", expires: "" };
const PHONE_ROW = "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_7.25rem_7.25rem]";
const COLUMNS = ["qty", "rate", "expires"] as const;
type Column = (typeof COLUMNS)[number];

export function StockOpeningSheet({ title, items, onClose, onSaved }: { title: string; items: SheetItem[]; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  const confirm = useConfirm();
  const formId = useId();
  const { save, busy, error } = useSave();
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [search, setSearch] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  const [receivedOn, setReceivedOn] = useState("");
  const today = todayIso();

  const words = search.trim().toLowerCase();
  const shown = codeFirst(items.filter((i) => (!words || `${i.code ?? ""} ${i.name} ${i.group}`.toLowerCase().includes(words)) && (!onlyNew || i.onHandQty === 0 || typed[targetKey(i)]?.qty)), words, (i) => i.code);

  // Rows filtered out of sight keep what was typed in them, and are saved with the rest.
  const filled = items.flatMap((item) => {
    const row = typed[targetKey(item)];
    if (!row || (!row.qty && !row.rate && !row.expires)) return [];
    const qty = parseQty(row.qty, item.unit);
    const expiresOn = row.expires.trim() ? parseTypedDate(row.expires, today) : "";
    return [{ item, qty, ratePaise: parsePaise(row.rate), expiresOn }];
  });
  const ready = filled.filter((r) => r.qty && r.expiresOn !== null);
  const problem = filled.find((r) => !r.qty || r.expiresOn === null);
  const value = ready.reduce((sum, r) => sum + amountFor(r.qty!, r.ratePaise, r.item.unit), 0);

  const set = (item: SheetItem, patch: Partial<Typed>) => setTyped((all) => ({ ...all, [targetKey(item)]: { ...BLANK, ...all[targetKey(item)], ...patch } }));

  const submit = async () => {
    if (!ready.length || problem || busy) return;
    const stocked = ready.filter((r) => r.item.onHandQty > 0);
    const free = ready.filter((r) => !r.ratePaise);
    if (stocked.length || free.length) {
      const names = (rows: typeof ready, more: (r: (typeof ready)[number]) => string) => rows.slice(0, 5).map((r) => `${r.item.name}${more(r)}`).join(", ") + (rows.length > 5 ? ` and ${rows.length - 5} more` : "");
      const ok = await confirm({
        title: `Save opening stock for ${plural(ready.length, "item")}?`,
        message: (
          <span className="space-y-2">
            {stocked.length ? <span className="block">Already in stock, so this is added on top: {names(stocked, (r) => ` (${formatQty(r.item.onHandQty, r.item.unit)})`)}.</span> : null}
            {free.length ? <span className="block">No rate, so counted as costing nothing: {names(free, () => "")}.</span> : null}
          </span>
        ),
        confirmLabel: "Save",
        cancelLabel: "Go back",
      });
      if (!ok) return;
    }
    const body: OpeningStockInput = { receivedOn, rows: ready.map((r) => ({ kind: r.item.kind, itemId: r.item.itemId, qty: r.qty!, ratePaise: r.ratePaise, expiresOn: r.expiresOn! })) };
    await save(async () => {
      await client.post("/api/stock/opening", body);
      onSaved();
      onClose();
    }, `Opening stock saved for ${plural(ready.length, "item")}`);
  };

  const close = async () => {
    if (filled.length && !(await confirm({ title: "Leave without saving?", message: `What you typed for ${plural(filled.length, "item")} will be lost.`, confirmLabel: "Leave", cancelLabel: "Stay", tone: "danger" }))) return;
    onClose();
  };

  /** Puts the cursor in a box of the sheet; rows are numbered as shown. */
  const focus = (sheet: HTMLElement, row: number, column: Column) => {
    const box = sheet.querySelector<HTMLInputElement>(`[data-row="${row}"][data-column="${column}"]`);
    box?.focus();
    box?.select();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && (event.key === "Enter" || event.key.toLowerCase() === "s")) {
      event.preventDefault();
      void submit();
      return;
    }
    const target = event.target as HTMLInputElement;
    const column = target.dataset.column as Column | undefined;
    if (!column || event.altKey || event.ctrlKey || event.metaKey) return;
    const row = Number(target.dataset.row);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focus(event.currentTarget, row + (event.key === "ArrowDown" ? 1 : -1), column);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const at = row * COLUMNS.length + COLUMNS.indexOf(column);
      // Nothing to add here: straight to the next item rather than through its other boxes.
      const next = event.shiftKey ? at - 1 : column === "qty" && !target.value ? at + COLUMNS.length : at + 1;
      if (next >= 0) focus(event.currentTarget, Math.floor(next / COLUMNS.length), COLUMNS[next % COLUMNS.length]!);
    }
  };

  return (
    <Modal
      open
      size="full"
      onClose={() => void close()}
      title={title}
      description="Type what is on the shelves and what it cost. Blank rows are left alone."
      footer={
        <>
          <span className={cn("mr-auto self-center text-sm max-sm:basis-full", problem ? "font-semibold text-status-error-fg" : "text-slate-600")}>
            {problem ? `${problem.item.name}: ${problem.qty ? "check the expiry date" : "enter the quantity"}` : ready.length ? `${plural(ready.length, "item")} · worth ${formatMoney(value)}` : "Nothing typed yet"}
          </span>
          <Button type="button" variant="secondary" onClick={() => void close()}>
            Close
          </Button>
          <Button type="submit" form={formId} disabled={!ready.length || Boolean(problem) || busy}>
            {busy ? "Saving…" : "Save all"}
            <span className="pointer-coarse:hidden">({keyLabel("ctrl+s")})</span>
          </Button>
        </>
      }
    >
      <div className="space-y-2" onKeyDown={onKeyDown}>
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="w-full sm:w-64"
            onKeyDown={(e) => {
              // From the search box, Enter or ↓ goes to the first item found.
              const sheet = document.getElementById(formId);
              if (!sheet || e.ctrlKey || e.metaKey || (e.key !== "Enter" && e.key !== "ArrowDown")) return;
              e.preventDefault();
              setTimeout(() => focus(sheet, 0, "qty"), 0);
            }}
          >
            <SearchInput delay={100} autoFocus label="Find an item" placeholder="Code or name…" value={search} onChange={setSearch} />
          </div>
          <Checkbox label="Only items with nothing entered" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
          <span className="flex items-center gap-2 text-sm text-slate-600 sm:ml-auto">
            Counted on
            <Picker aria-label="Counted on" className="w-40" max={today} placeholder="Today" value={receivedOn} onChange={setReceivedOn} />
          </span>
        </div>
        <KeyHints
          keys={[
            ["Enter", "next box"],
            ["↑ ↓", "same box, next item"],
            [keyLabel("ctrl+s"), "save all"],
          ]}
        />
        {error ? <Notice tone="error">{error}</Notice> : null}
        <form
          id={formId}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            e.stopPropagation();
            void submit();
          }}
        >
          {/* On a phone each item takes two lines, expiry under quantity and rate, so nothing sits off the side. */}
          <table className="table-quiet max-sm:block">
            <thead className="max-sm:sticky max-sm:-top-3 max-sm:z-10 max-sm:block">
              <tr className={cn(PHONE_ROW, "[&>th]:bg-surface-raised sm:[&>th]:sticky sm:[&>th]:-top-3 sm:[&>th]:z-10")}>
                <th>Item</th>
                <th className="max-sm:hidden">In stock now</th>
                <th className="w-32">Quantity</th>
                <th className="w-32">Rate (₹)</th>
                <th className="w-44 max-sm:hidden">Expires (optional)</th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
            {shown.map((item, i) => {
              const row = typed[targetKey(item)] ?? BLANK;
              const qty = parseQty(row.qty, item.unit);
              const expiresOn = row.expires.trim() ? parseTypedDate(row.expires, today) : "";
              const stock = item.onHandQty ? (
                <StatusBadge tone={item.onHandQty < 0 ? "error" : "warning"}>{item.onHandQty < 0 ? `Short ${formatQty(-item.onHandQty, item.unit)}` : `Has ${formatQty(item.onHandQty, item.unit)}`}</StatusBadge>
              ) : (
                <span className="text-slate-400">Nothing</span>
              );
              return (
                <tr key={targetKey(item)} className={PHONE_ROW}>
                  <td className="min-w-32 max-sm:row-span-2 max-sm:min-w-0">
                    {item.code ? <span className="mr-1.5 rounded bg-slate-100 px-1 text-[11px] font-medium text-slate-600 tabular-nums">{item.code}</span> : null}
                    <span className="font-medium">{item.name}</span>
                    <span className="block text-xs text-slate-500">{item.group}</span>
                    <span className="block sm:hidden">{item.onHandQty ? stock : null}</span>
                  </td>
                  <td className="whitespace-nowrap max-sm:hidden">
                    {stock}
                    {qty && item.onHandQty ? <span className="ml-1.5 text-xs text-slate-500">→ {formatQty(item.onHandQty + qty, item.unit)}</span> : null}
                  </td>
                  <td>
                    <span className="block min-w-24">
                      <QtyInput aria-label={`Quantity of ${item.name}`} data-row={i} data-column="qty" unit={item.unit} value={row.qty} onChange={(text) => set(item, { qty: text })} />
                    </span>
                  </td>
                  <td>
                    <span className="block min-w-24">
                      <MoneyInput
                        aria-label={`Rate of ${item.name} per ${item.unit === "count" ? "piece" : DISPLAY_UNIT[item.unit]}`}
                        data-row={i}
                        data-column="rate"
                        placeholder={`per ${item.unit === "count" ? "piece" : DISPLAY_UNIT[item.unit]}`}
                        value={row.rate}
                        onChange={(text) => set(item, { rate: text })}
                      />
                    </span>
                  </td>
                  <td className="max-sm:col-span-2 max-sm:col-start-2">
                    <span className="block min-w-28">
                      <Input
                        aria-label={`Expiry of ${item.name}`}
                        data-row={i}
                        data-column="expires"
                        autoComplete="off"
                        placeholder="Expiry: 25/1, +10"
                        invalid={expiresOn === null}
                        value={row.expires}
                        onChange={(e) => set(item, { expires: e.target.value })}
                        onBlur={() => expiresOn && set(item, { expires: longDate(expiresOn) })}
                      />
                    </span>
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>
          {!shown.length ? <p className="py-6 text-center text-sm text-slate-500">{items.length ? "No item matches." : "There are no items yet."}</p> : null}
        </form>
      </div>
    </Modal>
  );
}
