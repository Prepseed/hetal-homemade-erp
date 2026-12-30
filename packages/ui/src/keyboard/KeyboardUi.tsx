import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Modal } from "../kit/Modal";
import { cn } from "../lib/cn";
import { combo, isMac, keyLabel, useActiveShortcuts } from "./shortcuts";

/**
 * Elsewhere an open dialog owns the keyboard. The two lists of commands are the exception: press a listed key and the
 * list closes and the command runs. Only F keys and Ctrl / Alt combinations, so typing is never taken for a command.
 */
function useKeysWhileListed(open: boolean, onClose: () => void, find: (pressed: string) => (() => void) | undefined) {
  const latest = useRef({ onClose, find });
  latest.current = { onClose, find };
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !event.key) return;
      const pressed = combo(event);
      if (!/^(f\d+|(ctrl|alt)\+.+)$/.test(pressed)) return;
      const run = latest.current.find(pressed);
      if (!run) return;
      event.preventDefault();
      latest.current.onClose();
      // Let the dialog close first, so focus is not stolen back from the screen being opened.
      setTimeout(run, 0);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open]);
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  // `:where` gives the default display no weight, so a caller's `hidden xl:inline-block` can hide the key where it has no room.
  return <kbd className={cn("[:where(&)]:inline-block rounded-md border border-border bg-surface px-1.5 font-sans text-[11px] leading-[18px] font-medium text-slate-500 shadow-2xs", className)}>{children}</kbd>;
}

/**
 * The strip along the bottom of the window: what the keys do on this screen. Each entry is also clickable.
 * Not shown where there is no keyboard to press them with: on a phone, or when the main pointer is a finger.
 */
export function ShortcutBar({ right }: { right?: ReactNode }) {
  const shortcuts = useActiveShortcuts().filter((s) => s.bar);
  return (
    <footer className="no-print flex h-8 shrink-0 items-center gap-3 border-t border-border bg-surface px-3 text-xs max-2xl:gap-1 max-2xl:px-2 text-slate-500 max-sm:hidden pointer-coarse:hidden">
      {/* The keys scroll when a screen has many; what is on the right never moves off. */}
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
        {shortcuts.map((s) => (
          <button
            key={s.keys}
            type="button"
            tabIndex={-1}
            onClick={() => s.run(new KeyboardEvent("keydown"))}
            className="flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors max-2xl:gap-1 max-2xl:px-1 hover:bg-slate-100 hover:text-ink"
          >
            <Kbd>{keyLabel(s.keys)}</Kbd>
            {s.label}
          </button>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-3">{right}</div>
    </footer>
  );
}

export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const shortcuts = useActiveShortcuts();
  const groups = useMemo(() => {
    // One row per command, listing every key that runs it.
    const map = new Map<string, Map<string, string[]>>();
    for (const s of shortcuts) {
      const rows = map.get(s.group) ?? new Map<string, string[]>();
      map.set(s.group, rows.set(s.label, [...(rows.get(s.label) ?? []), s.keys]));
    }
    return [...map.entries()].map(([group, rows]) => [group, [...rows.entries()]] as const);
  }, [shortcuts]);
  useKeysWhileListed(open, onClose, (pressed) => {
    const found = shortcuts.find((s) => s.keys === pressed);
    // The key that opened this sheet closes it again.
    return found && (() => (found.label === "Help" ? undefined : found.run(new KeyboardEvent("keydown"))));
  });
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" size="lg">
      <p className="mb-4 text-sm text-slate-600">
        In any form, <Kbd>{keyLabel("enter")}</Kbd> goes to the next field and <Kbd>{keyLabel("shift+enter")}</Kbd> goes back.
        {isMac ? " On a Mac keyboard, hold fn for the F keys." : null}
      </p>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {groups.map(([group, items]) => (
          <section key={group}>
            <h3 className="mb-1.5 text-overline font-semibold text-slate-500 uppercase">{group}</h3>
            <ul className="space-y-1">
              {items.map(([label, keys]) => (
                <li key={label} className="flex items-center justify-between gap-3 text-sm">
                  <span>{label}</span>
                  <span className="flex gap-1">
                    {keys.map((k) => (
                      <Kbd key={k}>{keyLabel(k)}</Kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}

export interface Command {
  id: string;
  label: string;
  detail?: string;
  keys?: string;
  run: () => void;
}

/** Ctrl+K (⌘K on a Mac): type a screen, an action, an order number, a name or a mobile number. */
export function CommandPalette({ open, onClose, commands, search }: { open: boolean; onClose: () => void; commands: Command[]; search?: (term: string) => Promise<Command[]> }) {
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Command[]>([]);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    setTerm("");
    setFound([]);
    setActive(0);
  }, [open]);

  useEffect(() => {
    setActive(0);
    if (!search || term.trim().length < 2) {
      setFound([]);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      search(term.trim())
        .then((rows) => !stale && setFound(rows))
        .catch(() => !stale && setFound([]));
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [term, search]);

  const words = term.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = [...commands.filter((c) => words.every((w) => c.label.toLowerCase().includes(w))), ...found];

  const pick = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    // Let the dialog close first, so focus is not stolen back from the screen we are opening.
    setTimeout(command.run, 0);
  };

  // The cursor stays in the textbox while the list is open: arrows and Enter work the list, everything else is typing.
  // Listened for on the window, so they still do after a click on the title or an empty part of the dialog.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => {});
  onKey.current = (event) => {
    const input = inputRef.current;
    if (!input || event.defaultPrevented || event.isComposing) return;
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    // The only button that can be focused is the one that closes the dialog, and it keeps Enter and Space.
    const onButton = document.activeElement instanceof HTMLButtonElement;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !modified && !event.shiftKey) {
      event.preventDefault();
      input.focus();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => Math.max(0, Math.min(rows.length - 1, i + step)));
    } else if (event.key === "Enter" && !onButton) {
      event.preventDefault();
      // A key still held from opening the list runs nothing.
      if (!event.repeat) pick(rows[active]);
    } else if (!modified && !(onButton && event.key === " ") && (event.key.length === 1 || event.key === "Backspace" || event.key === "Delete")) {
      input.focus();
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => onKey.current(event);
    // Not on a touch screen, where taking the cursor back would bring the on-screen keyboard straight back up.
    const onFocus = (event: FocusEvent) => {
      const input = inputRef.current;
      const on = event.target;
      const emptyPart = on instanceof HTMLElement && on.matches('[role="dialog"], [role="presentation"]') && on.contains(input);
      if (emptyPart && window.matchMedia("(pointer: fine)").matches) input?.focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocus);
    inputRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const shortcuts = useActiveShortcuts();
  useKeysWhileListed(open, onClose, (pressed) => {
    const listed = commands.find((c) => c.keys === pressed);
    if (listed) return listed.run;
    // A command's other key (Ctrl+N for New order). The key that opened this list closes it again.
    const other = shortcuts.find((s) => s.keys === pressed && (s.group === "Anywhere" || s.group === "Go to"));
    return other && (() => (other.label === "Find" ? undefined : other.run(new KeyboardEvent("keydown"))));
  });

  return (
    // From the top on a phone: the on-screen keyboard covers the bottom, where the results would be.
    <Modal open={open} onClose={onClose} title="Search or run a command" size="md" phone="top">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500" />
        <input
          ref={inputRef}
          autoFocus
          role="combobox"
          aria-label="Search or run a command"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
          className="input pl-9"
          enterKeyHint="search"
          placeholder="Order number, name, mobile, or a command…"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      </div>
      <ul ref={listRef} id={listId} role="listbox" tabIndex={-1} className="mt-3 max-h-[55dvh] overflow-y-auto sm:max-h-80">
        {rows.map((c, i) => (
          <li key={c.id} role="presentation">
            <button
              type="button"
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              data-active={i === active}
              // On movement only: a list scrolling under a resting pointer must not take the mark from the arrow keys.
              onMouseMove={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(c)}
              className={cn("flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm pointer-coarse:min-h-11", i === active && "bg-brand-100")}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{c.label}</span>
                {c.detail ? <span className="block truncate text-xs text-slate-500">{c.detail}</span> : null}
              </span>
              {c.keys ? <Kbd className="shrink-0 pointer-coarse:hidden">{keyLabel(c.keys)}</Kbd> : null}
            </button>
          </li>
        ))}
        {rows.length === 0 ? <li className="px-3 py-6 text-center text-sm text-slate-500">Nothing matches</li> : null}
      </ul>
    </Modal>
  );
}
