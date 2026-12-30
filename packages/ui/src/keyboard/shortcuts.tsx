/**
 * One keyboard registry for the whole app. Screens declare what keys they answer; the bottom key bar and the F1
 * help list are built from the same declarations, so they can never drift apart.
 *
 *   useShortcuts([{ keys: "f2", label: "New order", group: "Go", bar: true, run: () => go("/orders/new") }]);
 *
 * Later registrations win, so a screen may override a global key. Plain letters never fire while typing.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export interface Shortcut {
  /** "f2", "ctrl+s", "alt+arrowleft", "k", "?" ... */
  keys: string;
  label: string;
  group: string;
  run: (event: KeyboardEvent) => void;
  /** Show in the bottom key bar. */
  bar?: boolean;
  disabled?: boolean;
  /** An app-wide default for a key: any screen's own shortcut on the same key beats it, whenever either was registered. */
  fallback?: boolean;
}

interface Registry {
  add(get: () => Shortcut[]): () => void;
  touch(): void;
  list(): Shortcut[];
}

const ShortcutContext = createContext<Registry | null>(null);
const VersionContext = createContext(0);

/** A Mac (or an iPad with a keyboard): the keys are written with its symbols, and Cmd does what Ctrl does. */
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/** The key as shortcuts are written: "f2", "alt+a", "ctrl+shift+s". */
export function combo(event: KeyboardEvent): string {
  let key = event.key.toLowerCase();
  if (key === " ") key = "space";
  if (key === "escape") key = "esc";
  // Option+H on a Mac types "˙", not "h" (as Alt does under some layouts): take the letter from the key itself.
  if (event.altKey && !/^[a-z0-9]$/.test(key) && /^(Key[A-Z]|Digit\d)$/.test(event.code)) key = event.code.slice(-1).toLowerCase();
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("ctrl");
  if (event.altKey) parts.push("alt");
  // Shift changes the character itself for symbols ("?"), so only keep it for letters and named keys.
  if (event.shiftKey && (key.length > 1 || /[a-z]/.test(key))) parts.push("shift");
  parts.push(key);
  return parts.join("+");
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  return el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit"].includes((el as HTMLInputElement).type);
}

/** The registration that answers a key: the latest one, a screen's own beating an app-wide default. */
function answering(list: Shortcut[], keys: string): Shortcut | undefined {
  const live = list.filter((s) => !s.disabled && s.keys === keys).reverse();
  return live.find((s) => !s.fallback) ?? live[0];
}

export function ShortcutProvider({ children }: { children: ReactNode }) {
  const sources = useRef<(() => Shortcut[])[]>([]);
  const [version, setVersion] = useState(0);

  const registry = useMemo<Registry>(
    () => ({
      add(get) {
        sources.current.push(get);
        setVersion((v) => v + 1);
        return () => {
          sources.current = sources.current.filter((s) => s !== get);
          setVersion((v) => v + 1);
        };
      },
      touch: () => setVersion((v) => v + 1),
      list: () => sources.current.flatMap((get) => get()),
    }),
    [],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Browsers auto-filling a password send a "keydown" with no key at all.
      if (event.defaultPrevented || event.isComposing || !event.key) return;
      const pressed = combo(event);
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !/^f\d+$/.test(event.key.toLowerCase());
      // An open dialog owns the keyboard.
      const dialogOpen = document.querySelector('[aria-modal="true"]') !== null;
      if (dialogOpen) return;
      if (plain && pressed !== "esc" && isTyping(event.target)) return;
      // Enter / Space on a focused button or link must keep doing what that control does.
      const el = event.target as HTMLElement | null;
      if (plain && (pressed === "enter" || pressed === "space") && el?.closest?.("button, a, input")) return;

      const match = answering(registry.list(), pressed);
      if (!match) return;
      event.preventDefault();
      match.run(event);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [registry]);

  return (
    <ShortcutContext.Provider value={registry}>
      <VersionContext.Provider value={version}>{children}</VersionContext.Provider>
    </ShortcutContext.Provider>
  );
}

export function useShortcuts(shortcuts: Shortcut[]): void {
  const registry = useContext(ShortcutContext);
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  const signature = shortcuts.map((s) => `${s.keys}|${s.label}|${s.disabled ? 1 : 0}|${s.bar ? 1 : 0}`).join(";");
  const getter = useRef(() => latest.current);

  useEffect(() => registry?.add(getter.current), [registry]);
  useEffect(() => registry?.touch(), [registry, signature]);
}

/** The shortcuts live right now, one per key (the winning registration), for the key bar and help. */
export function useActiveShortcuts(): Shortcut[] {
  const registry = useContext(ShortcutContext);
  const version = useContext(VersionContext);
  return useMemo(() => {
    const byKey = new Map<string, Shortcut>();
    for (const s of registry?.list() ?? []) {
      const held = byKey.get(s.keys);
      if (held && s.fallback && !held.fallback && !held.disabled) continue;
      byKey.set(s.keys, s);
    }
    // This list is read again only when keys or labels change, so the actions in it hold what a screen held back then (an
    // order's lines as they were when it opened). Running one therefore looks the key up again.
    return [...byKey.values()]
      .filter((s) => !s.disabled)
      .map((s) => ({ ...s, run: (event: KeyboardEvent) => answering(registry!.list(), s.keys)?.run(event) }));
  }, [registry, version]);
}

const NAMES: Record<string, string> = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", esc: "Esc", enter: "Enter", arrowleft: "←", arrowright: "→", arrowup: "↑", arrowdown: "↓", space: "Space" };
const MAC_NAMES: Record<string, string> = { ...NAMES, ctrl: "⌘", alt: "⌥", shift: "⇧", enter: "↩" };

/** "ctrl+s" as it is printed on this computer: "Ctrl+S", or "⌘S" on a Mac. */
export function keyLabel(keys: string): string {
  const names = isMac ? MAC_NAMES : NAMES;
  return keys
    .split("+")
    .map((k) => names[k] ?? (k.length === 1 ? k.toUpperCase() : k.replace(/^f(\d+)$/, "F$1")))
    .join(isMac ? "" : "+");
}
