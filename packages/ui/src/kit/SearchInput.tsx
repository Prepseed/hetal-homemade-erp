"use client";

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Search, X } from "lucide-react";
import { cn } from "../lib/cn";

export interface SearchInputProps {
  /** Committed search value (e.g. from the URL / query state). Changing it externally resets the box. */
  value: string;
  /** Fires `delay` ms after typing stops, and immediately on Enter or clear. */
  onChange: (value: string) => void;
  /** Debounce in ms. Defaults to 350. */
  delay?: number;
  /** Defaults to "Search…". */
  placeholder?: string;
  /** Accessible name. Defaults to the placeholder. */
  label?: string;
  /** Accessible name of the clear button. Defaults to "Clear search". */
  clearLabel?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
}

/**
 * Debounced search box with a leading icon and a clear button. The text is held locally so typing is instant and a
 * server round-trip only happens once the user pauses (or presses Enter). Esc clears a non-empty box.
 * Needs a client boundary (it takes `onChange`).
 */
export function SearchInput({ value, onChange, delay = 350, placeholder = "Search…", label, clearLabel = "Clear search", disabled, autoFocus, className }: SearchInputProps) {
  const [draft, setDraft] = useState(value);
  // The `value` prop we last reconciled with, and the last value we reported through `onChange`. Together they tell an
  // external change (reset button, URL navigation) from the parent merely echoing back what we just sent.
  const [seenValue, setSeenValue] = useState(value);
  const [reported, setReported] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Mirror of `draft` for the timer callback, which must not fire a stale value after an external reset.
  const draftRef = useRef(value);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Render-phase reconciliation (the documented alternative to a setState-in-effect): adopt the prop only when it
  // differs from what we reported, so a parent echoing "ab" back while the user has already typed "abc" can't eat a keystroke.
  if (value !== seenValue) {
    setSeenValue(value);
    if (value !== reported) {
      setDraft(value);
      setReported(value);
    }
  }

  function report(next: string) {
    setReported(next);
    onChange(next);
  }

  function schedule(next: string) {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      // Skip if an external reset changed the box while this was pending.
      if (draftRef.current === next) report(next);
    }, delay);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.value;
    setDraft(next);
    if (next === "") {
      // Emptying the box by hand is treated like clear: no reason to make the user wait to see the unfiltered list.
      clearTimeout(timer.current);
      report("");
    } else {
      schedule(next);
    }
  }

  function clear() {
    clearTimeout(timer.current);
    setDraft("");
    report("");
    inputRef.current?.focus();
  }

  // Leaving the box commits what was typed at once, so a button pressed right after typing (a filter sheet's Apply) never beats the debounce.
  function handleBlur() {
    if (draft === reported) return;
    clearTimeout(timer.current);
    report(draft);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return; // Enter/Esc while an IME is composing belong to the IME
    if (event.key === "Enter") {
      clearTimeout(timer.current);
      report(draft);
    } else if (event.key === "Escape" && draft !== "") {
      event.stopPropagation(); // don't also close an enclosing Modal/Drawer
      clear();
    }
  }

  return (
    <div className={cn("relative", className)}>
      <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500" />
      <input
        ref={inputRef}
        // type="search" gives the searchbox role and a mobile "search" keyboard action; the browser's own clear
        // glyph is hidden because we render ours (consistent look, and it reports through onChange).
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        value={draft}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        className="input pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
      />
      {draft !== "" && !disabled ? (
        <button
          type="button"
          onClick={clear}
          aria-label={clearLabel}
          title={clearLabel}
          className="absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md before:absolute before:-inset-2.5 before:content-[''] text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none"
        >
          <X size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
