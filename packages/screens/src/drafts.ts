/**
 * New orders that are half typed. Each is kept as it is typed, so leaving the form (or pressing F2 for another customer)
 * loses nothing; they are listed under Drafts until saved or discarded. They belong to this window and to the person who
 * typed them, and last until the window is closed. An order that must outlive that is saved as a draft (Ctrl+S).
 */
import { useMemo, useSyncExternalStore } from "react";
import { hasInk } from "@hetal/core";
import type { FormValues } from "./screens/OrderForm";

export interface Unfinished {
  id: string;
  userId: string;
  savedAt: number;
  values: FormValues;
}

const KEY = "hetal:unfinished-orders";
const EMPTY: Unfinished[] = [];
const listeners = new Set<() => void>();
let cache: Unfinished[] | null = null;

function read(): Unfinished[] {
  if (cache) return cache;
  try {
    const kept = JSON.parse(globalThis.sessionStorage?.getItem(KEY) ?? "[]") as Unfinished[];
    // Drafts typed before discounts existed have no such fields.
    cache = kept.map((u) => ({ ...u, values: { ...u.values, discountPaise: u.values.discountPaise ?? 0, discountReason: u.values.discountReason ?? "" } }));
  } catch {
    cache = [];
  }
  return cache;
}

function write(next: Unfinished[]) {
  cache = next;
  globalThis.sessionStorage?.setItem(KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const newestFirst = (list: Unfinished[], userId: string) => list.filter((u) => u.userId === userId).sort((a, b) => b.savedAt - a.savedAt);

export const newDraftId = () => Math.random().toString(36).slice(2, 10);

export const unfinished = {
  get: (id: string) => read().find((u) => u.id === id),
  latest: (userId: string): Unfinished | undefined => newestFirst(read(), userId)[0],
  keep(entry: Unfinished) {
    const list = read();
    write(list.some((u) => u.id === entry.id) ? list.map((u) => (u.id === entry.id ? entry : u)) : [entry, ...list]);
  },
  drop(id: string) {
    if (read().some((u) => u.id === id)) write(read().filter((u) => u.id !== id));
  },
};

export function useUnfinished(userId: string | undefined): Unfinished[] {
  const all = useSyncExternalStore(subscribe, read, () => EMPTY);
  return useMemo(() => newestFirst(all, userId ?? ""), [all, userId]);
}

/** Whether anything worth keeping has been typed (switching pickup / delivery alone is not). */
export const hasContent = (v: FormValues): boolean =>
  Boolean(v.phone.trim() || v.customerName.trim() || v.requiredDate || v.requiredTime || v.address.trim() || v.notes.trim() || Object.values(v.extras ?? {}).some(Boolean) || v.discountPaise || v.files?.length || (!v.writtenRef && hasInk(v.written))) ||
  v.lines.some((l) => l.productId || l.boxTypeId || l.note || l.sticker || l.varieties.some((x) => x.productId));
