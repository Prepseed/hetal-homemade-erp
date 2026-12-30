/** What the materials and finished-stock screens share: quantity and money boxes, row keys and the links out of them. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DISPLAY_UNIT, fromBase, toBase, type StockKind, type UnitKind } from "@hetal/core";
import { Input, Kbd, cn, focusSibling, type InputProps } from "@hetal/ui";
import { shortDate } from "./period";

/** What a dialog needs to know about the item it is for. */
export interface StockTarget {
  kind: StockKind;
  itemId: string;
  name: string;
  unit: UnitKind;
  onHandQty: number;
  /** For one kg, litre or piece; 0 when nothing was ever received. */
  ratePaise: number;
  minQty: number | null;
}

export const targetKey = (item: { kind: StockKind; itemId: string }) => `${item.kind}:${item.itemId}`;

/** A stored quantity as it is typed: 1500 g is "1.5". */
export const qtyText = (qty: number | null, unit: UnitKind): string => (qty === null ? "" : String(fromBase(qty, unit)));

/** What was typed, in grams, millilitres or pieces; null for an empty box or something that is not a number. */
export function parseQty(text: string, unit: UnitKind): number | null {
  if (!text.trim()) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? toBase(value, unit) : null;
}

/** Rupees as typed, to paise; 0 for an empty box. */
export const parsePaise = (text: string): number => Math.round((Number(text) || 0) * 100);

const decimal = (text: string) => text.replace(/[^\d.]/g, "").replace(/^([^.]*\.)|\./g, "$1");

type BoxProps = Omit<InputProps, "value" | "onChange"> & { value: string; onChange: (text: string) => void };

/** A quantity in kg, litres or pieces, with the unit written inside the box. */
export function QtyInput({ unit, value, onChange, className, ...rest }: BoxProps & { unit: UnitKind }) {
  return (
    <span className="relative block">
      <Input
        inputMode={unit === "count" ? "numeric" : "decimal"}
        autoComplete="off"
        className={cn("pr-9 text-right tabular-nums", className)}
        value={value}
        onChange={(e) => onChange(unit === "count" ? e.target.value.replace(/\D/g, "") : decimal(e.target.value))}
        {...rest}
      />
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-slate-500">
        {DISPLAY_UNIT[unit]}
      </span>
    </span>
  );
}

export function MoneyInput({ value, onChange, className, ...rest }: BoxProps) {
  return (
    <span className="relative block">
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-xs text-slate-500">
        ₹
      </span>
      <Input inputMode="decimal" autoComplete="off" className={cn("pl-6 text-right tabular-nums", className)} value={value} onChange={(e) => onChange(decimal(e.target.value))} {...rest} />
    </span>
  );
}

/** For the short dialogs: Enter goes to the next box, and on the last one saves. Ctrl+Enter saves from anywhere. */
export function enterThenSave(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || event.defaultPrevented) return;
  const target = event.target as HTMLElement;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    return event.currentTarget.requestSubmit();
  }
  // A closed dropdown is a stop too (data-enter-stop): Enter moves past it rather than opening its list.
  if ((target.tagName !== "INPUT" && !target.hasAttribute("data-enter-stop")) || event.altKey) return;
  event.preventDefault();
  if (!focusSibling(target, event.shiftKey ? -1 : 1) && !event.shiftKey) event.currentTarget.requestSubmit();
}

/** The keys of a screen, written where they are used. Not shown where there is no keyboard. */
export function KeyHints({ keys }: { keys: [string, ReactNode][] }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 max-sm:hidden pointer-coarse:hidden">
      {keys.map(([key, what]) => (
        <span key={key} className="inline-flex items-center gap-1">
          <Kbd>{key}</Kbd>
          {what}
        </span>
      ))}
    </p>
  );
}

/** The row the keys act on. Kept by id, so it stays on its item while the list updates under it. */
export function useRowCursor(ids: string[]) {
  const [current, setCurrent] = useState("");
  const body = useRef<HTMLTableSectionElement>(null);
  const at = Math.max(0, ids.indexOf(current));
  const id = ids[at] ?? "";
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [id]);
  const move = (step: number) => {
    moved.current = true;
    setCurrent(ids[Math.max(0, Math.min(ids.length - 1, at + step))] ?? "");
  };
  return { id, body, move, setId: setCurrent };
}

/** "Expired 25 Dec", "Expires today" or "Expires 30 Dec". */
export function expiryText(expiresOn: string, today: string): string {
  if (expiresOn === today) return "Expires today";
  const day = shortDate(expiresOn);
  return expiresOn < today ? `Expired ${day}` : `Expires ${day}`;
}

/** A new purchase with these lines. */
export const buyPath = (items: { kind: StockKind; itemId: string }[]) => `/purchases?new=1&items=${items.map(targetKey).join(",")}`;

/** A new batch of this item; `qty` in grams or pieces. */
export const makePath = (productId: string, qty: number) => `/production?new=1&product=${productId}${qty > 0 ? `&qty=${qty}` : ""}`;
