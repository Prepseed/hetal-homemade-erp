/**
 * What the recipe, packing and batch forms share: typing quantities, the list of materials with their stock and cost,
 * the other costs, and the link to buy what is short.
 */
import { useEffect, useState, type InputHTMLAttributes, type KeyboardEvent } from "react";
import { ShoppingBag, X } from "lucide-react";
import { BASE_PER_UNIT, DISPLAY_UNIT, formatMoney, formatQty, perUnit, type CostedLine, type ItemKey, type OtherCost, type StockItem, type StockKind, type UnitKind } from "@hetal/core";
import { Button, Combobox, IconButton, Input, cn, focusSibling } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { toPaise, moneyText } from "./FormDialog";

/* ---------------------------------------------------------------- quantities */

/** "1.5", "750 g" or "2 kg" to base units; 0 when it is not a quantity. A bare number is kg, litres or pieces. */
export function parseQty(text: string, unit: UnitKind): number {
  const match = /^\s*(\d[\d,]*(?:\.\d*)?|\.\d+)\s*([a-z]*)\s*$/i.exec(text);
  if (!match) return 0;
  const value = Number(match[1]!.replace(/,/g, ""));
  const suffix = match[2]!.toLowerCase();
  const scale: Record<string, number> = unit === "weight" ? { "": 1000, kg: 1000, g: 1 } : unit === "volume" ? { "": 1000, l: 1000, ml: 1 } : { "": 1, pc: 1, pcs: 1 };
  const factor = scale[suffix];
  return factor && Number.isFinite(value) ? Math.round(value * factor) : 0;
}

/** What a cost or price is quoted per: a kg, a litre, or one piece. */
export { perUnit };

/** As it is typed back into a box: 750 g reads "0.75". */
export const qtyText = (qty: number, unit: UnitKind): string => (qty ? String(Number((qty / BASE_PER_UNIT[unit]).toFixed(3))) : "");

type QtyProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: number; unit: UnitKind; onChange: (qty: number) => void };

export function QtyInput({ value, unit, onChange, className, ...rest }: QtyProps) {
  const [text, setText] = useState(() => qtyText(value, unit));
  // A quantity set from outside (a recipe scaled) replaces what was typed.
  useEffect(() => {
    if (parseQty(text, unit) !== value) setText(qtyText(value, unit));
  }, [value, unit]);
  return (
    <span className="relative block">
      <Input
        {...rest}
        inputMode="decimal"
        autoComplete="off"
        className={cn("pr-10 text-right tabular-nums", className)}
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseQty(e.target.value, unit));
        }}
        onBlur={() => setText(qtyText(parseQty(text, unit), unit))}
      />
      <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-slate-500">{DISPLAY_UNIT[unit]}</span>
    </span>
  );
}

/* ---------------------------------------------------------------- items */

export const itemId = (item: ItemKey) => `${item.kind}:${item.itemId}`;

export function splitItem(value: string): ItemKey {
  const [kind, id] = value.split(":");
  return { kind: kind as StockKind, itemId: id ?? "" };
}

/** Materials and finished items with what is in stock, for the pickers. */
export function useStockItems() {
  const { client } = useApp();
  return useQuery(() => client.get<StockItem[]>("/api/stock/items"), [], ["stock", "catalogue"]);
}

export interface DraftLine {
  key: string;
  /** `material:<id>` or `product:<id>`; "" on the empty line at the end. */
  item: string;
  qty: number;
}

const newKey = () => Math.random().toString(36).slice(2, 10);
export const blankLine = (): DraftLine => ({ key: newKey(), item: "", qty: 0 });
export const toDraft = (lines: readonly (ItemKey & { qty: number })[]): DraftLine[] => [...lines.map((l) => ({ key: newKey(), item: itemId(l), qty: l.qty })), blankLine()];
export const fromDraft = (lines: readonly DraftLine[]) => lines.filter((l) => l.item).map((l) => ({ ...splitItem(l.item), qty: l.qty }));
export const listedTwice = (lines: readonly DraftLine[]) => {
  const chosen = lines.filter((l) => l.item).map((l) => l.item);
  return new Set(chosen).size !== chosen.length;
};

/**
 * What the quantities on the form would cost now, oldest stock first, and what is short. `date` also counts what the
 * batches planned by then will take.
 */
export function useEstimate(lines: readonly (ItemKey & { qty: number })[], when: { date?: string; runId?: string; skip?: boolean } = {}) {
  const { client } = useApp();
  const [data, setData] = useState(() => new Map<string, CostedLine>());
  const merged = new Map<string, ItemKey & { qty: number }>();
  for (const l of lines) {
    if (!l.itemId || l.qty <= 0) continue;
    const found = merged.get(itemId(l));
    merged.set(itemId(l), { kind: l.kind, itemId: l.itemId, qty: (found?.qty ?? 0) + l.qty });
  }
  const asked = [...merged.values()];
  const signature = JSON.stringify([asked, when.date, when.runId, when.skip]);

  useEffect(() => {
    if (!asked.length || when.skip) {
      setData(new Map());
      return;
    }
    let live = true;
    const ask = () =>
      void client
        .post<CostedLine[]>("/api/boms/estimate", { lines: asked, date: when.date, runId: when.runId })
        .then((rows) => live && setData(new Map(rows.map((r) => [itemId(r), r]))))
        .catch(() => {});
    const timer = setTimeout(ask, 250);
    const off = client.onChanged((topics) => topics.includes("stock") && ask());
    return () => {
      live = false;
      clearTimeout(timer);
      off();
    };
  }, [signature]);

  const rows = asked.map((l) => data.get(itemId(l)));
  return {
    lines: data,
    materialCostPaise: rows.reduce((sum, r) => sum + (r?.costPaise ?? 0), 0),
    short: rows.filter((r): r is CostedLine => Boolean(r && r.shortQty > 0)),
    unpriced: rows.filter((r): r is CostedLine => Boolean(r?.unpriced)),
  };
}

/**
 * The materials of a recipe, box or batch, one a line, with an empty line always waiting at the end. Type a few letters,
 * Enter, the quantity, Enter, and the next one; Enter on an empty line after the first goes past it.
 */
export function ItemLines({
  lines,
  onChange,
  items,
  costs,
  planned,
  exclude,
  heading = "Material",
  quantity = "Quantity",
  first = "Raw material",
  autoFocus,
}: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  items: StockItem[];
  costs: Map<string, CostedLine>;
  /** What the batch was planned to use, by `material:<id>`: shows a column beside what was used. */
  planned?: Map<string, number>;
  /** The item being made, which cannot go into itself. */
  exclude?: string;
  heading?: string;
  quantity?: string;
  /** The group offered first: raw materials for a batch, packaging for a box. */
  first?: "Raw material" | "Packaging";
  /** Start typing on the first line. */
  autoFocus?: boolean;
}) {
  const byId = new Map(items.map((i) => [itemId(i), i]));
  const chosen = new Set(lines.map((l) => l.item));
  // What is usually picked here comes first, then the other materials, then finished items.
  const rank = (i: StockItem) => (i.group === first ? 0 : i.kind === "material" ? 1 : 2);
  const ordered = [...items].sort((a, z) => rank(a) - rank(z) || a.name.localeCompare(z.name));

  const closed = (next: DraftLine[]) => (next.length && !next[next.length - 1]!.item ? next : [...next, blankLine()]);
  const set = (key: string, patch: Partial<DraftLine>) => onChange(closed(lines.map((l) => (l.key === key ? { ...l, ...patch } : l))));
  const remove = (key: string) => onChange(closed(lines.filter((l) => l.key !== key)));

  /** Enter on the empty line, with nothing typed, moves on instead of opening the list. */
  const pass = (event: KeyboardEvent<HTMLTableCellElement>) => {
    const box = event.target as HTMLInputElement;
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey || box.value || box.getAttribute("aria-expanded") === "true") return;
    event.preventDefault();
    event.stopPropagation();
    focusSibling(box, event.shiftKey ? -1 : 1);
  };

  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>{heading}</th>
            {planned ? <th className="text-right">Planned</th> : null}
            <th className="w-36 text-right">{quantity}</th>
            <th className="text-right max-sm:hidden">In stock</th>
            <th className="text-right">Cost</th>
            {/* Named without hidden text: in a table that scrolls, that widens the whole page on a phone. */}
            <th className="w-10" aria-label="Remove" />
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => {
            const item = byId.get(line.item);
            const cost = costs.get(line.item);
            const unit = item?.unit ?? "weight";
            const options = ordered
              .filter((o) => itemId(o) === line.item || (o.isActive && !chosen.has(itemId(o)) && itemId(o) !== exclude))
              .map((o) => ({ value: itemId(o), label: o.name, code: o.code, hint: o.group }));
            return (
              <tr key={line.key}>
                <td className="min-w-44" onKeyDownCapture={line.item || i === 0 ? undefined : pass}>
                  <Combobox
                    mode="type"
                    autoFocus={autoFocus && i === 0}
                    aria-label={`${heading} ${i + 1}`}
                    placeholder={i === 0 ? "Type a few letters" : "Add another"}
                    value={line.item || null}
                    options={options}
                    onChange={(value) => set(line.key, { item: value })}
                  />
                  {cost && cost.shortQty > 0 ? (
                    <span className="mt-0.5 block text-xs font-medium text-status-warning-fg">
                      Short by {formatQty(cost.shortQty, unit)}
                      {cost.otherPlannedQty ? ` (${formatQty(cost.otherPlannedQty, unit)} is for batches ahead)` : ""}
                    </span>
                  ) : null}
                </td>
                {planned ? <td className="text-right whitespace-nowrap text-slate-600 tabular-nums">{planned.has(line.item) ? formatQty(planned.get(line.item)!, unit) : "—"}</td> : null}
                <td className="w-36 min-w-28">
                  {line.item ? <QtyInput key={unit} aria-label={`Quantity of ${item?.name ?? heading}`} value={line.qty} unit={unit} onChange={(qty) => set(line.key, { qty })} /> : null}
                </td>
                <td className={cn("text-right whitespace-nowrap tabular-nums max-sm:hidden", item && item.onHandQty < line.qty && "text-status-warning-fg")}>{item ? formatQty(item.onHandQty, unit) : ""}</td>
                <td className="text-right whitespace-nowrap tabular-nums">
                  {!line.item || !line.qty ? "" : !cost ? "…" : cost.unpriced ? <span className="text-xs text-status-warning-fg">no price yet</span> : formatMoney(cost.costPaise)}
                </td>
                <td>{line.item ? <IconButton type="button" size="sm" variant="ghost" icon={<X size={16} />} label={`Remove ${item?.name ?? "line"}`} onClick={() => remove(line.key)} /> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- other costs */

export interface DraftCost {
  key: string;
  label: string;
  /** Rupees, as typed. */
  amount: string;
}

const blankCost = (): DraftCost => ({ key: newKey(), label: "", amount: "" });
export const toCostDraft = (costs: readonly OtherCost[]): DraftCost[] => [...costs.map((c) => ({ key: newKey(), label: c.label, amount: String(c.amountPaise / 100) })), blankCost()];
export const fromCostDraft = (costs: readonly DraftCost[]): OtherCost[] =>
  // An amount with no name is what the first box offers: labour.
  costs.filter((c) => c.label.trim() || toPaise(c.amount)).map((c, i) => ({ label: c.label.trim() || (i === 0 ? "Labour" : "Other"), amountPaise: toPaise(c.amount) }));
export const costSum = (costs: readonly DraftCost[]) => costs.reduce((sum, c) => sum + toPaise(c.amount), 0);

export function CostRows({ costs, onChange }: { costs: DraftCost[]; onChange: (costs: DraftCost[]) => void }) {
  const closed = (next: DraftCost[]) => {
    const last = next[next.length - 1];
    return last && !last.label && !last.amount ? next : [...next, blankCost()];
  };
  const set = (key: string, patch: Partial<DraftCost>) => onChange(closed(costs.map((c) => (c.key === key ? { ...c, ...patch } : c))));
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-sm font-medium text-slate-700">
        Other costs <span className="font-normal text-slate-500">(labour, gas…)</span>
      </legend>
      {costs.map((c, i) => (
        <div key={c.key} className="flex items-center gap-2">
          <Input aria-label={`Other cost ${i + 1}: what for`} className="max-w-60" list="bom-cost-names" placeholder={i === 0 ? "Labour" : "Another cost"} value={c.label} onChange={(e) => set(c.key, { label: e.target.value })} />
          <span className="relative block w-32 shrink-0">
            <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-slate-500">₹</span>
            <Input aria-label={`Other cost ${i + 1}: rupees`} inputMode="decimal" className="pl-6 text-right tabular-nums" value={c.amount} onChange={(e) => set(c.key, { amount: moneyText(e.target.value) })} />
          </span>
          {c.label || c.amount ? (
            <IconButton type="button" size="sm" variant="ghost" icon={<X size={16} />} label="Remove this cost" onClick={() => onChange(closed(costs.filter((x) => x.key !== c.key)))} />
          ) : null}
        </div>
      ))}
      <datalist id="bom-cost-names">
        {["Labour", "Gas", "Electricity", "Packing labour"].map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </fieldset>
  );
}

/* ---------------------------------------------------------------- buying what is short */

/** A new purchase with these items on it; the quantities are suggested there. */
export const buyPath = (items: readonly ItemKey[]) => `/purchases?new=1&items=${[...new Set(items.map(itemId))].join(",")}`;

export function BuyButton({ items, size = "sm" }: { items: readonly ItemKey[]; size?: "sm" | "md" }) {
  const { nav } = useApp();
  const can = useCan();
  if (!items.length || !can("purchase")) return null;
  return (
    <Button type="button" size={size} variant="secondary" onClick={() => nav.push(buyPath(items))}>
      <ShoppingBag size={16} /> Buy what is short
    </Button>
  );
}

/** Label over value, for the facts at the top of a BOM or batch. */
export function Facts({ facts, className }: { facts: (readonly [string, React.ReactNode] | null)[]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-5", className)}>
      {facts.map((fact) =>
        fact ? (
          <div key={fact[0]} className="min-w-0">
            <dt className="text-xs text-slate-500">{fact[0]}</dt>
            <dd className="font-semibold break-words tabular-nums">{fact[1]}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}
