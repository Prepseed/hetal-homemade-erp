"use client";

/**
 * The one dropdown and type-to-pick of the app, built for the keyboard. Three faces, one engine:
 *
 *   mode="select" (default)  a button that opens a list. A search box appears only for a long or a server list.
 *   mode="type"              a text box: type a few letters ("cas", or initials "co" for Cashew Orange), press Enter and
 *                            the cursor is already on the next field. Leaving with a partial word takes the best match.
 *   mode="suggest"           a text box whose value is whatever is typed; the list only offers to fill it in.
 *
 * The list is either `options` (searched here) or `loadOptions` (searched by the server).
 *
 * Keys: ↑ ↓ PageUp PageDown move, Enter chooses and goes on to the next field, Tab chooses and goes on, Esc closes. Enter
 * on a closed list belongs to the form around it (see keyboard/enterAdvance).
 */
import { useCallback, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { ChevronDown, Search } from "lucide-react";
import { focusSibling } from "../keyboard/enterAdvance";
import { cn } from "../lib/cn";
import { ComboList } from "./combobox/ComboList";
import { filterOptions } from "./combobox/match";
import type { ComboboxOption, LoadOptions } from "./combobox/types";
import { useServerOptions } from "./combobox/useServerOptions";
import { useFieldControl } from "./fieldContext";
import { FloatingPanel, useFloatingPanel } from "./FloatingPanel";
import { Spinner } from "./Spinner";

export type { ComboboxOption, LoadOptions };

interface ComboboxBaseProps<D> {
  /** The static list. Ignored when `loadOptions` is given. */
  options?: readonly ComboboxOption<D>[];
  /** The server list: asked when the list opens and, debounced, as the user types. */
  loadOptions?: LoadOptions<D>;
  /** Server lists: the chosen row, so its label shows before the list has ever been loaded (editing a saved record). */
  selectedOption?: ComboboxOption<D>;
  /** Server lists: ask only once this many characters are typed. Default 0. */
  minChars?: number;
  /** Server lists: wait this long after the last keystroke. Default 250. */
  debounceMs?: number;
  placeholder?: string;
  searchPlaceholder?: string;
  /** Shown when nothing matches. */
  emptyText?: string;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  id?: string;
  /** For the outer element: width and layout. */
  className?: string;
  /** Needed unless a `<label htmlFor={id}>` names the control. */
  "aria-label"?: string;
  "aria-describedby"?: string;
}

export type ComboboxProps<D = unknown> = ComboboxBaseProps<D> &
  (
    | {
        mode?: "select";
        value: string | null;
        /** Called only when the choice changes. */
        onChange: (value: string, option: ComboboxOption<D>) => void;
        /** Force the search box on or off. Default: on for a server list or a long static one. */
        searchable?: boolean;
      }
    | { mode: "type"; value: string | null; onChange: (value: string, option: ComboboxOption<D>) => void }
    | {
        mode: "suggest";
        /** The text in the box. */
        value: string;
        onChange: (text: string) => void;
        /** A suggestion was chosen. `onChange` is not called for it: fill the box, and whatever else, from here. */
        onPick: (option: ComboboxOption<D>) => void;
      }
  );

/** A static list longer than this gets a search box; three fixed choices do not need one. */
const SEARCH_FROM = 8;
const SEARCH_HEIGHT = 44;
const LIST_HEIGHT = 272;
const TYPEAHEAD_MS = 700;
const NONE: never[] = [];

export function Combobox<D = unknown>(props: ComboboxProps<D>) {
  const {
    options = NONE,
    loadOptions,
    selectedOption,
    minChars = 0,
    debounceMs = 250,
    placeholder,
    searchPlaceholder = "Search…",
    emptyText = "No match",
    disabled = false,
    invalid,
    autoFocus,
    id,
    className,
    "aria-label": ariaLabel,
    "aria-describedby": describedBy,
  } = props;
  const mode = props.mode ?? "select";
  const searchable = props.mode === "type" || props.mode === "suggest" ? false : (props.searchable ?? (Boolean(loadOptions) || options.length > SEARCH_FROM));

  const aria = useFieldControl({ invalid, "aria-describedby": describedBy });
  const autoId = useId();
  const controlId = id ?? `${autoId}-control`;
  const listId = `${autoId}-list`;

  // What has been typed since the list opened (null = nothing). Mirrored in a ref because choosing and leaving can happen
  // within one keystroke, and the blur that follows must already see that the typing has been dealt with.
  const [term, setTermState] = useState<string | null>(null);
  const typed = useRef<string | null>(null);
  const setTerm = useCallback((next: string | null) => {
    typed.current = next;
    setTermState(next);
  }, []);
  /** The highlighted row, by value so that it survives the list changing under it. */
  const [activeValue, setActiveValue] = useState<string | null>(null);
  /** The highlight was moved by hand, so Tab means it. */
  const moved = useRef(false);
  const [picked, setPicked] = useState<ComboboxOption<D>>();
  const control = useRef<HTMLElement | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const typeahead = useRef({ text: "", at: 0 });

  const server = useServerOptions(loadOptions, debounceMs);
  const { reset: resetServer } = server;
  const query = term?.trim() ?? "";
  const rows = loadOptions ? server.list.options : filterOptions(options, query);
  const loading = Boolean(loadOptions) && server.list.loading;
  const failed = Boolean(loadOptions) && server.list.failed;
  /** The rows answer what is in the box (always so for a static list). */
  const current = !loadOptions || (!loading && server.list.query === query);

  const forget = useCallback(() => {
    setTerm(null);
    setActiveValue(null);
    moved.current = false;
  }, [setTerm]);

  // A press outside. A text box deals with it on blur, where the typed word is still needed.
  const dismiss = useCallback(() => {
    if (mode !== "select") return;
    forget();
    resetServer();
  }, [mode, forget, resetServer]);

  const longest = options.reduce((most, o) => Math.max(most, o.label.length + (o.hint ? o.hint.length + 3 : 0) + (o.code ? o.code.length + 2 : 0)), 0);
  const floating = useFloatingPanel<HTMLDivElement>({
    minWidth: mode === "select" ? Math.min(360, Math.max(searchable ? 232 : 136, longest * 7.5 + 68)) : 288,
    preferredHeight: Math.min(LIST_HEIGHT + SEARCH_HEIGHT, (loadOptions ? 6 : options.length) * 38 + (searchable ? SEARCH_HEIGHT : 0) + 12),
    // A box that is typed into must stay in sight; a button may be covered on a small screen.
    mayCover: mode === "select",
    onDismiss: dismiss,
  });
  const open = floating.open && !disabled;

  const value = props.mode === "suggest" ? null : props.value;
  const selected =
    value === null || value === undefined
      ? undefined
      : (options.find((o) => o.value === value) ?? rows.find((o) => o.value === value) ?? [picked, selectedOption].find((o) => o?.value === value));

  // Until the user moves: the chosen row, else the best match. Suggestions start with none, so Enter keeps what was typed.
  let active = -1;
  if (open) {
    if (activeValue !== null) active = rows.findIndex((o) => o.value === activeValue && !o.disabled);
    if (active < 0 && mode !== "suggest") {
      if (!query && selected) active = rows.findIndex((o) => o.value === selected.value && !o.disabled);
      if (active < 0) active = rows.findIndex((o) => !o.disabled);
    }
  }

  function load(text: string, wait?: number) {
    if (!loadOptions) return;
    if (text.trim().length >= minChars) server.search(text.trim(), wait);
    else server.reset();
  }

  function openList(search: string | null = null) {
    if (disabled) return;
    forget();
    setTerm(search);
    floating.show();
    load(search ?? "", search ? undefined : 0);
  }

  function close() {
    typeahead.current.text = "";
    floating.hide();
    forget();
    server.reset();
  }

  function commit(option: ComboboxOption<D>) {
    setPicked(option);
    close();
    if (props.mode === "suggest") props.onPick(option);
    else if (option.value !== props.value) props.onChange(option.value, option);
  }

  /** Something was typed, in the box itself or in the search box of the panel. */
  function write(text: string) {
    setActiveValue(null);
    moved.current = false;
    if (props.mode === "suggest") {
      props.onChange(text);
      if (text.trim().length < Math.max(1, minChars)) return close();
    }
    setTerm(text);
    if (!floating.open) floating.show();
    load(text);
  }

  function focusControl() {
    control.current?.focus({ preventScroll: true });
  }

  function goOn(step: 1 | -1) {
    focusControl();
    // After the re-render: which field comes next can depend on what was just chosen.
    window.setTimeout(() => control.current && focusSibling(control.current, step), 0);
  }

  function move(by: number) {
    const enabled = rows.flatMap((o, i) => (o.disabled ? [] : [i]));
    const at = enabled.indexOf(active);
    const next = at < 0 ? (by > 0 ? 0 : enabled.length - 1) : at + by;
    // Arrowing up past the first suggestion goes back to what was typed.
    if (mode === "suggest" && at >= 0 && next < 0) {
      setActiveValue(null);
      moved.current = false;
      return;
    }
    const row = rows[enabled[Math.max(0, Math.min(enabled.length - 1, next))] ?? -1];
    if (!row) return;
    setActiveValue(row.value);
    moved.current = true;
  }

  /** Letters on a closed or search-less list jump to the best match; the same letter again goes to the next one. */
  function typeAhead(key: string): ComboboxOption<D> | undefined {
    const state = typeahead.current;
    const now = Date.now();
    state.text = (now - state.at > TYPEAHEAD_MS ? "" : state.text) + key;
    state.at = now;
    const repeated = state.text.length > 1 && state.text.split("").every((char) => char === state.text[0]);
    const matches = filterOptions(options, repeated ? key : state.text).filter((o) => !o.disabled);
    const after = repeated ? matches.findIndex((o) => o.value === (activeValue ?? value)) + 1 : 0;
    return matches[after % (matches.length || 1)];
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Enter during IME composition (Gujarati / Hindi input) confirms the composed text; it must not pick a row.
    if (event.nativeEvent.isComposing || disabled) return;
    const { key } = event;
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    const onButton = mode === "select" && event.target === control.current;
    const step = event.shiftKey ? -1 : 1;

    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (open) move(key === "ArrowDown" ? 1 : -1);
      else if (props.mode !== "suggest") openList();
      else if (props.value.trim().length >= Math.max(1, minChars)) openList(props.value);
    } else if (open && (key === "PageDown" || key === "PageUp")) {
      event.preventDefault();
      move(key === "PageDown" ? 8 : -8);
    } else if (open && onButton && (key === "Home" || key === "End")) {
      event.preventDefault();
      move(key === "Home" ? -rows.length : rows.length);
    } else if (open && key === "Escape") {
      // Closes the list only, not the dialog or the form around it.
      event.preventDefault();
      event.stopPropagation();
      close();
      focusControl();
    } else if (open && key === "Tab") {
      const row = rows[active];
      if (row && (moved.current || (mode !== "suggest" && query && current))) commit(row);
      else close();
      // The panel hangs off <body>: Tab has to carry on from the control, not from there.
      focusControl();
    } else if (key === "Enter" && !modified) {
      // Rows that still answer an older term are not taken unless the user went to one.
      const row = current || moved.current ? rows[active] : undefined;
      if (row) {
        event.preventDefault();
        commit(row);
        goOn(step);
      } else if (open && mode !== "suggest" && (failed || loading)) {
        event.preventDefault();
        if (failed) load(query, 0);
      } else if (mode === "type") {
        event.preventDefault();
        // Nothing chosen yet: stay and show the list rather than leave the line empty.
        if (selected || step < 0) goOn(step);
        else if (!open) openList();
      } else if (open && mode === "suggest") {
        // The typed name stands, and the form's handler moves on.
        close();
      } else if (open) {
        event.preventDefault();
        close();
      }
      // A closed button: in a form Enter moves on (enterAdvance), elsewhere the button's own click opens the list.
    } else if (onButton && !modified && (key === " " || /^[\p{L}\p{N}]$/u.test(key))) {
      event.preventDefault();
      const typing = typeahead.current.text !== "" && Date.now() - typeahead.current.at <= TYPEAHEAD_MS;
      if (searchable) {
        if (!open) openList(key === " " ? null : key);
      } else if (key === " " && !typing) {
        const row = rows[active];
        if (row) commit(row);
        else openList();
      } else {
        const match = typeAhead(key);
        if (!open) openList();
        if (!match) return;
        setActiveValue(match.value);
        moved.current = true;
      }
    }
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (next instanceof Node && (floating.anchorRef.current?.contains(next) || floating.panelRef.current?.contains(next))) return;
    const best = rows.find((o) => !o.disabled);
    // Leaving with a partial word takes the best match, as in desktop billing software.
    if (mode === "type" && typed.current?.trim() && current && best) commit(best);
    // A button that loses focus to nothing (another window) keeps its list open; a press outside closes it.
    else if (mode !== "select" || next) close();
  }

  useEffect(() => {
    if (open && searchable) searchBox.current?.focus({ preventScroll: true });
  }, [open, searchable]);

  const activeId = active >= 0 ? `${listId}-${active}` : undefined;
  const belowMin = Boolean(loadOptions) && query.length < minChars;
  const note = failed
    ? null
    : belowMin
      ? `Type ${minChars} or more letters`
      : loading
        ? rows.length
          ? null
          : "Searching…"
        : rows.length
          ? null
          : emptyText;
  const shared = {
    id: controlId,
    disabled,
    autoFocus,
    role: "combobox",
    "aria-label": ariaLabel,
    "aria-describedby": aria["aria-describedby"],
    "aria-invalid": aria["aria-invalid"],
    "aria-haspopup": "listbox",
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": searchable ? undefined : activeId,
  } as const;
  const chevron = <ChevronDown aria-hidden="true" size={15} className={cn("shrink-0 text-slate-400 transition-transform duration-(--motion-base) ease-(--ease-standard)", open && "rotate-180")} />;
  const box = floating.position;

  return (
    <div ref={floating.anchorRef} className={cn("relative min-w-0", className)} onKeyDown={onKeyDown} onBlur={onBlur}>
      {mode === "select" ? (
        <button
          {...shared}
          ref={(node) => {
            control.current = node;
          }}
          type="button"
          data-enter-stop
          onClick={() => (open ? close() : openList())}
          // Space is handled on the way down; without this its way up would click and undo it.
          onKeyUp={(event) => event.key === " " && event.preventDefault()}
          className={cn("input flex items-center justify-between gap-2 text-left", open && "border-brand-600 ring-4 ring-brand-100")}
        >
          <span className={cn("min-w-0 truncate", !selected && "text-slate-400")}>{selected?.label ?? placeholder ?? "Choose…"}</span>
          {chevron}
        </button>
      ) : (
        <>
          <input
            {...shared}
            ref={(node) => {
              control.current = node;
            }}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            className="input pr-8"
            placeholder={placeholder}
            value={props.mode === "suggest" ? props.value : (term ?? selected?.label ?? "")}
            onChange={(event) => write(event.target.value)}
            onClick={() => mode === "type" && !open && openList()}
            onFocus={(event) => mode === "type" && event.target.select()}
          />
          <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center">
            {loading ? <Spinner size="xs" label={false} className="text-slate-400" /> : mode === "type" ? chevron : null}
          </span>
        </>
      )}

      {open && box ? (
        <FloatingPanel floating={floating}>
          {searchable ? (
            <div className="flex items-center gap-2 border-b border-slate-100 px-3" style={{ height: SEARCH_HEIGHT }}>
              <Search size={15} aria-hidden="true" className="shrink-0 text-slate-400" />
              <input
                ref={searchBox}
                role="combobox"
                aria-label={searchPlaceholder}
                aria-expanded
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={activeId}
                autoComplete="off"
                spellCheck={false}
                placeholder={searchPlaceholder}
                value={term ?? ""}
                onChange={(event) => write(event.target.value)}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400 focus-visible:outline-none pointer-coarse:text-base"
              />
              {loading ? <Spinner size="xs" label={false} className="shrink-0 text-slate-400" /> : null}
            </div>
          ) : null}
          <ComboList
            id={listId}
            aria-label={ariaLabel}
            aria-labelledby={ariaLabel ? undefined : controlId}
            options={rows}
            active={active}
            selected={value ?? null}
            query={loadOptions ? server.list.query : query}
            maxHeight={Math.max(96, Math.min(LIST_HEIGHT, box.maxHeight - (searchable ? SEARCH_HEIGHT : 0)))}
            stale={loading && rows.length > 0}
            note={note}
            onRetry={failed ? () => load(query, 0) : undefined}
            onActivate={(option) => setActiveValue(option.value)}
            onChoose={(option) => {
              commit(option);
              focusControl();
            }}
          />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
