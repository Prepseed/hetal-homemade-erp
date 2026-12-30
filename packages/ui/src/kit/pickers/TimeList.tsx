import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "../../lib/cn";
import { formatTime, isTime, minutesToTime, timeToMinutes } from "./dateMath";

/**
 * The scrollable list of times shared by TimePicker and DateTimePicker. A listbox that owns keyboard focus and exposes its
 * highlighted row with `aria-activedescendant` (same model as the Combobox panel). The selected time is centred when the
 * list mounts; arrowing keeps the highlighted row visible by scrolling only the list, never the page.
 */

interface Row {
  value: string;
  label: string;
  disabled: boolean;
}

export interface TimeListProps {
  /** `HH:mm` or "" for nothing selected. */
  value: string;
  /** Minutes between rows. Default 15. */
  step: number;
  hour12: boolean;
  /** Earliest / latest selectable `HH:mm` (inclusive). */
  min?: string;
  max?: string;
  /** Accessible name of the list. */
  label: string;
  onSelect: (time: string) => void;
  /** Move keyboard focus onto the list when it mounts. */
  focusOnMount: boolean;
  className?: string;
  /** Cap on the list height in px (the list scrolls inside it). */
  maxHeight?: number;
  /** Row the highlight starts on when nothing is selected (`HH:mm`). Default 09:00. */
  fallbackStart?: string;
}

function buildRows(step: number, hour12: boolean, value: string, min: string | undefined, max: string | undefined): Row[] {
  const safeStep = Number.isFinite(step) && step >= 1 ? Math.floor(step) : 15;
  const lo = timeToMinutes(min) ?? 0;
  const hi = timeToMinutes(max) ?? 1439;
  const minutes: number[] = [];
  for (let at = 0; at < 1440; at += safeStep) minutes.push(at);
  // A stored value that is off the step grid (09:07 from the server) still has to be visible and selected.
  const current = timeToMinutes(value);
  if (current !== null && !minutes.includes(current)) {
    minutes.push(current);
    minutes.sort((a, b) => a - b);
  }
  return minutes.map((at) => {
    const time = minutesToTime(at);
    return { value: time, label: formatTime(time, hour12), disabled: at < lo || at > hi };
  });
}

export function TimeList({ value, step, hour12, min, max, label, onSelect, focusOnMount, className, maxHeight, fallbackStart = "09:00" }: TimeListProps) {
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => buildRows(step, hour12, isTime(value) ? value : "", min, max), [step, hour12, value, min, max]);

  // The highlight is remembered by TIME (not row index): rows are inserted / removed when an off-grid value changes, which
  // would shift an index onto a different time.
  const [activeValue, setActiveValue] = useState(() => {
    const selected = rows.find((row) => row.value === value && !row.disabled);
    if (selected) return selected.value;
    const start = rows.find((row) => row.value >= fallbackStart && !row.disabled);
    if (start) return start.value;
    return rows.findLast((row) => !row.disabled)?.value ?? rows[0]?.value ?? "";
  });
  const found = rows.findIndex((row) => row.value === activeValue);
  const active = found >= 0 ? found : 0;
  const centred = useRef(false);

  useEffect(() => {
    if (focusOnMount) listRef.current?.focus({ preventScroll: true });
  }, [focusOnMount]);

  // Centre the highlighted row on the first run; afterwards only scroll when it would leave the visible part.
  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!list || !item) return;
    if (!centred.current) {
      centred.current = true;
      list.scrollTop = item.offsetTop - list.clientHeight / 2 + item.offsetHeight / 2;
    } else if (item.offsetTop < list.scrollTop) {
      list.scrollTop = item.offsetTop;
    } else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
    }
  }, [active]);

  function highlight(index: number) {
    const row = rows[index];
    if (row) setActiveValue(row.value);
  }

  /** Index `count` enabled rows away from `from` in `direction` (stops at the end of the list). */
  function stepFrom(from: number, direction: 1 | -1, count = 1): number {
    let index = from;
    for (let moved = 0; moved < count; moved++) {
      let next = index + direction;
      while (next >= 0 && next < rows.length && rows[next]?.disabled) next += direction;
      if (next < 0 || next >= rows.length) break;
      index = next;
    }
    return index;
  }

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        highlight(stepFrom(active, 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        highlight(stepFrom(active, -1));
        break;
      case "PageDown":
        event.preventDefault();
        highlight(stepFrom(active, 1, 6));
        break;
      case "PageUp":
        event.preventDefault();
        highlight(stepFrom(active, -1, 6));
        break;
      case "Home":
        event.preventDefault();
        highlight(Math.max(0, rows.findIndex((row) => !row.disabled)));
        break;
      case "End":
        event.preventDefault();
        highlight(Math.max(0, rows.findLastIndex((row) => !row.disabled)));
        break;
      case "Enter":
      case " ": {
        // On keydown, not keyup: see Calendar - a Space keyup after the panel closed would re-click the trigger.
        event.preventDefault();
        const row = rows[active];
        if (row && !row.disabled) onSelect(row.value);
        break;
      }
      default:
        break;
    }
  }

  return (
    <ul
      ref={listRef}
      role="listbox"
      tabIndex={0}
      data-picker-focus=""
      aria-label={label}
      aria-activedescendant={`${listId}-${active}`}
      onKeyDown={onKeyDown}
      style={maxHeight === undefined ? undefined : { maxHeight }}
      // `relative` makes the list the offsetParent the scroll maths measures against.
      className={cn("relative overflow-y-auto rounded-lg p-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-inset", className)}
    >
      {rows.map((row, index) => {
        const selected = row.value === value;
        return (
          <li
            key={row.value}
            id={`${listId}-${index}`}
            data-index={index}
            role="option"
            aria-selected={selected}
            aria-disabled={row.disabled || undefined}
            onClick={() => {
              if (!row.disabled) onSelect(row.value);
            }}
            onMouseMove={() => {
              if (!row.disabled && index !== active) highlight(index);
            }}
            className={cn(
              "rounded-lg px-3 py-2 text-center text-sm tabular-nums pointer-coarse:py-2.5",
              row.disabled ? "cursor-not-allowed text-slate-300" : "cursor-pointer",
              selected ? "bg-brand-500 font-semibold text-ink" : !row.disabled && (index === active ? "bg-slate-100 text-slate-900" : "text-slate-700"),
            )}
          >
            {row.label}
          </li>
        );
      })}
    </ul>
  );
}
