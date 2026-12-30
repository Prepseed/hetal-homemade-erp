"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  MONTHS_LONG,
  MONTHS_SHORT,
  WEEKDAYS_LONG,
  WEEKDAYS_MIN,
  WEEK_START,
  addDays,
  addMonths,
  clampIso,
  daysInMonth,
  endOfMonth,
  endOfWeek,
  formatAriaDate,
  isIsoDate,
  maxIso,
  minIso,
  monthDiff,
  monthMatrix,
  parseIso,
  startOfMonth,
  startOfWeek,
  toIso,
} from "./dateMath";

/**
 * The calendar panel shared by DatePicker, DateRangePicker and DateTimePicker: month grid(s) with the ARIA grid keyboard
 * pattern (roving tabindex), a month / year jump view behind the title, and range banding with a hover preview.
 *
 * Mounted only while its panel is open, so every open is a fresh mount and the initial state needs no reset logic. State is
 * set only from event handlers; DOM focus follows the keyboard cursor through an effect that touches no state.
 */

// On a touch screen the hit area of the 32 px header buttons grows to 44 px with an invisible ::after (the layout does not move).
const NAV_BUTTON =
  "relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-[''] text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 " +
  "focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none focus-visible:ring-inset " +
  "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent motion-reduce:transition-none";

const TITLE_BUTTON =
  "relative inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-lg px-2 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:inset-x-0 pointer-coarse:after:content-[''] text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100 " +
  "focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none";

// Same height as the weekday row + six day rows, so switching to the month / year view does not make the panel jump.
const BODY_HEIGHT = "h-61";

type PaneKind = "days" | "months" | "years";

interface Pane {
  kind: PaneKind;
  /** Year shown by the months view, or any year of the page shown by the years view. */
  year: number;
  /** Whether keyboard focus should move into the new view (it was inside the calendar when the view was switched). */
  focus: boolean;
}

export interface CalendarProps {
  mode: "single" | "range";
  /** Months side by side. */
  months: 1 | 2;
  /** `single`: the selected day. */
  value?: string;
  /** `range`: the committed range; either end may be empty. */
  from?: string;
  to?: string;
  /** `range`: the first click has been made and the end is awaited (draws the hover preview from here). */
  anchor?: string | null;
  min?: string;
  max?: string;
  isDateDisabled?: (iso: string) => boolean;
  /** Today in Asia/Kolkata, `YYYY-MM-DD`. */
  today: string;
  /** Day the keyboard cursor and the first visible month start from (default: today). */
  initialDate?: string;
  /** Move keyboard focus onto the cursor day when the calendar mounts. */
  focusOnMount: boolean;
  /** A (not disabled) day was chosen by click, Enter or Space. */
  onSelect: (iso: string) => void;
}

/** First visible month so that `target` is visible in a window of `months` months starting at `view`. */
function ensureVisible(view: string, target: string, months: number): string {
  const diff = monthDiff(view, target);
  if (diff < 0) return startOfMonth(target);
  if (diff >= months) return addMonths(startOfMonth(target), -(months - 1));
  return view;
}

export function Calendar({ mode, months, value, from, to, anchor, min, max, isDateDisabled, today, initialDate, focusOnMount, onSelect }: CalendarProps) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  const [cursor, setCursor] = useState(() => clampIso(initialDate && isIsoDate(initialDate) ? initialDate : today, min, max));
  const [view, setView] = useState(() => startOfMonth(cursor));
  const [pane, setPane] = useState<Pane>({ kind: "days", year: Number(cursor.slice(0, 4)), focus: false });
  const [hover, setHover] = useState<string | null>(null);
  // Set from handlers when focus should land on the (new) cursor day after the next render.
  const focusDay = useRef(focusOnMount);

  useEffect(() => {
    if (pane.kind !== "days" || !focusDay.current) return;
    focusDay.current = false;
    rootRef.current?.querySelector<HTMLElement>("[data-cursor='true']")?.focus({ preventScroll: true });
  }, [cursor, view, pane.kind]);

  const focusWithin = (): boolean => rootRef.current?.contains(document.activeElement) ?? false;
  // Focus on a day button (not on a header button): only then should focus follow the cursor to a re-rendered day.
  const focusInGrid = (): boolean => {
    const active = document.activeElement;
    return Boolean(active && rootRef.current?.contains(active) && active.closest("[role='grid']"));
  };

  const blocked = (iso: string): boolean => Boolean((min && iso < min) || (max && iso > max) || isDateDisabled?.(iso));

  function moveCursor(next: string) {
    const target = clampIso(next, min, max);
    focusDay.current = true;
    setCursor(target);
    setView((current) => ensureVisible(current, target, months));
  }

  function shiftMonths(delta: number) {
    const nextView = addMonths(view, delta);
    const nextCursor = clampIso(addMonths(cursor, delta), min, max);
    if (focusInGrid()) focusDay.current = true;
    setCursor(nextCursor);
    setView(ensureVisible(nextView, nextCursor, months));
  }

  function pick(iso: string) {
    if (blocked(iso)) return;
    if (focusInGrid()) focusDay.current = true;
    setCursor(iso);
    onSelect(iso);
  }

  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let next: string;
    switch (event.key) {
      case "ArrowLeft":
        next = addDays(cursor, -1);
        break;
      case "ArrowRight":
        next = addDays(cursor, 1);
        break;
      case "ArrowUp":
        next = addDays(cursor, -7);
        break;
      case "ArrowDown":
        next = addDays(cursor, 7);
        break;
      case "PageUp":
        next = addMonths(cursor, event.shiftKey ? -12 : -1);
        break;
      case "PageDown":
        next = addMonths(cursor, event.shiftKey ? 12 : 1);
        break;
      case "Home":
        next = startOfWeek(cursor);
        break;
      case "End":
        next = endOfWeek(cursor);
        break;
      case "Enter":
      case " ":
        // Handled on keydown (not left to the button's click-on-keyup): the panel closes on select, and a Space keyup that
        // then lands on the trigger would otherwise click it and re-open the panel.
        event.preventDefault();
        pick(cursor);
        return;
      default:
        return;
    }
    event.preventDefault();
    moveCursor(next);
  }

  const canGoPrev = !min || endOfMonth(addMonths(view, -1)) >= min;
  const canGoNext = !max || startOfMonth(addMonths(view, months)) <= max;

  /* ------------------------------------------------------------------------------------- month / year views */

  if (pane.kind !== "days") {
    const isMonths = pane.kind === "months";
    const pageStart = pane.year - (((pane.year % 12) + 12) % 12);
    const minYear = min ? Number(min.slice(0, 4)) : -Infinity;
    const maxYear = max ? Number(max.slice(0, 4)) : Infinity;
    const viewParts = parseIso(view);

    const items = isMonths
      ? MONTHS_SHORT.map((label, index) => {
          const monthStart = toIso(pane.year, index + 1, 1);
          return {
            label,
            value: index + 1,
            disabled: Boolean((min && endOfMonth(monthStart) < min) || (max && monthStart > max)),
            selected: viewParts?.y === pane.year && viewParts.m === index + 1,
          };
        })
      : Array.from({ length: 12 }, (_, index) => {
          const year = pageStart + index;
          return { label: String(year), value: year, disabled: year < minYear || year > maxYear, selected: viewParts?.y === year };
        });

    const title = isMonths ? String(pane.year) : `${pageStart} - ${pageStart + 11}`;
    const step = isMonths ? 1 : 12;

    return (
      <div ref={rootRef} className="w-full">
        <div className="mb-2 flex items-center justify-between gap-1">
          <button
            type="button"
            aria-label={isMonths ? "Previous year" : "Previous years"}
            disabled={(isMonths ? pane.year : pageStart) - step < (isMonths ? minYear : minYear - 11)}
            onClick={() => setPane({ ...pane, year: pane.year - step, focus: false })}
            className={NAV_BUTTON}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          {isMonths ? (
            <button type="button" onClick={() => setPane({ kind: "years", year: pane.year, focus: focusWithin() })} aria-label={`${title}, choose year`} className={TITLE_BUTTON}>
              {title}
              <ChevronDown size={14} aria-hidden="true" className="text-slate-400" />
            </button>
          ) : (
            <span className="px-2 text-sm font-semibold text-slate-900">{title}</span>
          )}
          <button
            type="button"
            aria-label={isMonths ? "Next year" : "Next years"}
            disabled={(isMonths ? pane.year : pageStart + 11) + step > (isMonths ? maxYear : maxYear + 11)}
            onClick={() => setPane({ ...pane, year: pane.year + step, focus: false })}
            className={NAV_BUTTON}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
        <JumpGrid
          key={pane.kind}
          label={isMonths ? `Months of ${pane.year}` : `Years ${title}`}
          items={items}
          autoFocus={pane.focus}
          onPick={(picked) => {
            if (isMonths) {
              const day = parseIso(cursor)?.d ?? 1;
              const nextCursor = clampIso(toIso(pane.year, picked, Math.min(day, daysInMonth(pane.year, picked))), min, max);
              if (pane.focus || focusWithin()) focusDay.current = true;
              setCursor(nextCursor);
              setView(startOfMonth(nextCursor));
              setPane({ kind: "days", year: pane.year, focus: false });
            } else {
              setPane({ kind: "months", year: picked, focus: pane.focus || focusWithin() });
            }
          }}
        />
      </div>
    );
  }

  /* ------------------------------------------------------------------------------------------------ day view */

  // The band of a range: the committed one, or (while the end is awaited) anchor -> hovered / cursor day.
  let rangeStart = "";
  let rangeEnd = "";
  if (mode === "range") {
    if (anchor) {
      const other = hover ?? cursor;
      rangeStart = minIso(anchor, other);
      rangeEnd = maxIso(anchor, other);
    } else if (from && to) {
      rangeStart = minIso(from, to);
      rangeEnd = maxIso(from, to);
    } else if (from || to) {
      rangeStart = rangeEnd = from || to || "";
    }
  }

  const shown = Array.from({ length: months }, (_, index) => addMonths(view, index));

  return (
    <div ref={rootRef} className="w-full">
      <div className={cn("flex gap-6", months === 1 && "flex-col")}>
        {shown.map((monthStart, monthIndex) => {
          const parts = parseIso(monthStart);
          if (!parts) return null;
          const isFirst = monthIndex === 0;
          const isLast = monthIndex === shown.length - 1;
          const monthName = `${MONTHS_LONG[parts.m - 1]} ${parts.y}`;
          const gridId = `${titleId}-${monthIndex}`;
          const rows = monthMatrix(monthStart);
          const total = daysInMonth(parts.y, parts.m);

          return (
            // Keyed by slot, not by month: the header buttons keep keyboard focus while the month changes under them.
            <div key={monthIndex} className="min-w-0 flex-1">
              <div className="mb-2 flex items-center justify-between gap-1">
                {isFirst ? (
                  <button type="button" aria-label="Previous month" disabled={!canGoPrev} onClick={() => shiftMonths(-1)} className={NAV_BUTTON}>
                    <ChevronLeft size={16} aria-hidden="true" />
                  </button>
                ) : (
                  <span className="h-8 w-8 shrink-0" />
                )}
                {isFirst ? (
                  <button type="button" onClick={() => setPane({ kind: "months", year: parts.y, focus: focusWithin() })} aria-label={`${monthName}, choose month and year`} className={TITLE_BUTTON}>
                    <span id={gridId} aria-live="polite" className="truncate">
                      {monthName}
                    </span>
                    <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-slate-400" />
                  </button>
                ) : (
                  <span id={gridId} aria-live="polite" className="truncate px-2 text-sm font-semibold text-slate-900">
                    {monthName}
                  </span>
                )}
                {isLast ? (
                  <button type="button" aria-label="Next month" disabled={!canGoNext} onClick={() => shiftMonths(1)} className={NAV_BUTTON}>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                ) : (
                  <span className="h-8 w-8 shrink-0" />
                )}
              </div>

              <div role="grid" aria-labelledby={gridId} onKeyDown={onGridKeyDown} onMouseLeave={() => setHover(null)}>
                <div role="row" className="grid grid-cols-7">
                  {Array.from({ length: 7 }, (_, column) => {
                    const weekday = (WEEK_START + column) % 7;
                    return (
                      <div key={weekday} role="columnheader" className="flex h-7 items-center justify-center text-xs font-medium text-slate-500">
                        <span aria-hidden="true">{WEEKDAYS_MIN[weekday]}</span>
                        <span className="sr-only">{WEEKDAYS_LONG[weekday]}</span>
                      </div>
                    );
                  })}
                </div>
                {rows.map((row, rowIndex) => (
                  <div key={rowIndex} role="row" className="grid grid-cols-7">
                    {row.map((iso, column) => {
                      if (!iso) return <div key={column} role="gridcell" aria-hidden="true" className="h-9 pointer-coarse:h-10" />;
                      const day = Number(iso.slice(8));
                      const isCursor = iso === cursor;
                      const isToday = iso === today;
                      const disabled = blocked(iso);
                      const isStart = mode === "range" && iso === rangeStart;
                      const isEnd = mode === "range" && iso === rangeEnd;
                      const selected = mode === "single" ? iso === value : isStart || isEnd;
                      const banded = mode === "range" && rangeStart !== rangeEnd && iso >= rangeStart && iso <= rangeEnd && rangeStart !== "";
                      const label =
                        formatAriaDate(iso) +
                        (isToday ? ", today" : "") +
                        (mode === "single" ? (selected ? ", selected" : "") : isStart && isEnd ? ", selected" : isStart ? ", range start" : isEnd ? ", range end" : banded ? ", in selected range" : "");
                      return (
                        <div
                          key={iso}
                          role="gridcell"
                          className={cn(
                            "flex h-9 items-center justify-center pointer-coarse:h-10",
                            banded && "bg-brand-50",
                            banded && (iso === rangeStart || column === 0 || day === 1) && "rounded-l-full",
                            banded && (iso === rangeEnd || column === 6 || day === total) && "rounded-r-full",
                          )}
                        >
                          <button
                            type="button"
                            tabIndex={isCursor ? 0 : -1}
                            data-iso={iso}
                            data-cursor={isCursor ? "true" : undefined}
                            data-picker-focus={isCursor ? "" : undefined}
                            aria-label={label}
                            aria-current={isToday ? "date" : undefined}
                            aria-disabled={disabled || undefined}
                            onClick={() => pick(iso)}
                            onMouseEnter={anchor ? () => setHover(iso) : undefined}
                            className={cn(
                              "flex h-9 w-9 items-center justify-center rounded-full text-sm tabular-nums transition-colors motion-reduce:transition-none pointer-coarse:size-10 pointer-coarse:max-w-full",
                              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600",
                              // One exclusive text / background choice per state (no two utilities of the same property).
                              selected
                                ? "bg-brand-500 font-semibold text-ink"
                                : disabled
                                  ? cn("cursor-not-allowed text-slate-300", isToday && "ring-1 ring-slate-300 ring-inset")
                                  : cn(
                                      banded ? "hover:bg-brand-100" : "hover:bg-slate-100",
                                      isToday ? "font-semibold text-brand-700 ring-1 ring-brand-600 ring-inset" : banded ? "text-slate-900" : "text-slate-700",
                                    ),
                            )}
                          >
                            {day}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------------------------- month / year grid */

interface JumpItem {
  label: string;
  value: number;
  disabled: boolean;
  selected: boolean;
}

/** 3 x 4 grid of months or years with a roving tabindex: arrows move, Home / End jump, Enter / Space pick. */
function JumpGrid({ items, label, autoFocus, onPick }: { items: JumpItem[]; label: string; autoFocus: boolean; onPick: (value: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(() => {
    const selected = items.findIndex((item) => item.selected && !item.disabled);
    if (selected >= 0) return selected;
    const firstEnabled = items.findIndex((item) => !item.disabled);
    return firstEnabled >= 0 ? firstEnabled : 0;
  });
  const focusNext = useRef(autoFocus);

  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    ref.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus({ preventScroll: true });
  }, [active]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next = active;
    switch (event.key) {
      case "ArrowLeft":
        next = active - 1;
        break;
      case "ArrowRight":
        next = active + 1;
        break;
      case "ArrowUp":
        next = active - 3;
        break;
      case "ArrowDown":
        next = active + 3;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = items.length - 1;
        break;
      case "Enter":
      case " ": {
        event.preventDefault();
        const item = items[active];
        if (item && !item.disabled) onPick(item.value);
        return;
      }
      default:
        return;
    }
    event.preventDefault();
    focusNext.current = true;
    setActive(Math.max(0, Math.min(items.length - 1, next)));
  }

  return (
    <div ref={ref} role="group" aria-label={label} onKeyDown={onKeyDown} className={cn("grid grid-cols-3 grid-rows-4 gap-1", BODY_HEIGHT)}>
      {items.map((item, index) => (
        <button
          // Index keys: the same DOM buttons are reused when the page of years changes, so focus is not lost.
          key={index}
          type="button"
          tabIndex={index === active ? 0 : -1}
          data-picker-focus={index === active ? "" : undefined}
          aria-pressed={item.selected}
          aria-disabled={item.disabled || undefined}
          onClick={() => {
            if (!item.disabled) onPick(item.value);
          }}
          className={cn(
            "rounded-xl text-sm transition-colors motion-reduce:transition-none",
            "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600",
            item.selected ? "bg-brand-500 font-semibold text-ink" : item.disabled ? "cursor-not-allowed text-slate-300" : "text-slate-700 hover:bg-slate-100",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
