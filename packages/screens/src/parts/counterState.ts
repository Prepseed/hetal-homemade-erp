/**
 * The bill on the counter's screen. It is kept as it is typed (per window and person), so looking something up on
 * another screen loses nothing. One that has to outlive the window is held (Ctrl+S).
 */
import { useCallback, useState } from "react";
import { compositionKey, type OrderLine, type PosCustomer } from "@hetal/core";
import { emptyLine, newLineId } from "./LineEditor";

export interface CounterBill {
  /** Becomes the order's id, so a bill sent twice is made once. */
  billId: string;
  /** Set on a bill that is waiting on the server: which copy of it this is. */
  revision: number | null;
  /** Null: walk-in. */
  customer: PosCustomer | null;
  lines: OrderLine[];
  notes: string;
  /** The coupon code typed for this bill. */
  coupon?: string;
  /** Why something on it is given free. */
  complimentaryReason?: string;
}

export const blankBill = (): CounterBill => ({ billId: crypto.randomUUID(), revision: null, customer: null, lines: [], notes: "" });

export function useCounterBill(userId: string) {
  const key = `hetal:counter-bill:${userId}`;
  const [bill, setState] = useState<CounterBill>(() => {
    try {
      const kept = JSON.parse(globalThis.sessionStorage?.getItem(key) ?? "null") as CounterBill | null;
      if (kept?.billId && Array.isArray(kept.lines)) return kept;
    } catch {
      // Nothing usable kept: start a new one.
    }
    return blankBill();
  });
  const setBill = useCallback(
    (next: CounterBill | ((was: CounterBill) => CounterBill)) =>
      setState((was) => {
        const value = typeof next === "function" ? next(was) : next;
        globalThis.sessionStorage?.setItem(key, JSON.stringify(value));
        return value;
      }),
    [key],
  );
  return [bill, setBill] as const;
}

export const counterLine = (patch: Partial<OrderLine> & Pick<OrderLine, "kind">): OrderLine => ({ ...emptyLine(patch.kind), packGrams: null, id: newLineId(), ...patch });

/** The same thing asked for again adds to its line, unless either line carries a note, or a price of its own. */
export function addLine(lines: OrderLine[], line: OrderLine): { lines: OrderLine[]; id: string } {
  const plain = (l: OrderLine) => !l.note && !l.sticker && !l.sleeve && !l.separateBag && !l.complimentary && !l.ownPricePaise;
  const same = plain(line) ? lines.find((l) => plain(l) && compositionKey(l) === compositionKey(line)) : undefined;
  if (!same) return { lines: [...lines, line], id: line.id };
  return { lines: lines.map((l) => (l === same ? { ...l, boxes: l.boxes + line.boxes } : l)), id: same.id };
}

/** "350" and "350 g" are grams; "1.25", "1.25 kg" and "2k" are kilos. Null when it is not a weight. */
export function parseWeight(text: string): number | null {
  const match = /^\s*(\d*\.?\d+)\s*(kg|k|g|gm)?\s*$/i.exec(text);
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  const kilos = unit?.startsWith("k") || (!unit && match[1]!.includes("."));
  const grams = Math.round(Number(match[1]) * (kilos ? 1000 : 1));
  return grams >= 1 && grams <= 500_000 ? grams : null;
}
