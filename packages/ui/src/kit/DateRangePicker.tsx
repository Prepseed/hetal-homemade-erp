import { useId, useState } from "react";
import { Button } from "./Button";
import type { DateRange } from "./pickers/types";
import { FloatingPanel } from "./FloatingPanel";
import { Calendar } from "./pickers/Calendar";
import { PanelFooter } from "./pickers/PanelFooter";
import { PickerField, type PickerFieldCommonProps } from "./pickers/PickerField";
import { addDays, endOfMonth, fiscalYearBounds, formatRangeDisplay, isIsoDate, maxIso, minIso, startOfMonth, todayIso } from "./pickers/dateMath";
import { cn } from "../lib/cn";
import { useMinWidth } from "./pickers/useMinWidth";
import { usePickerPanel } from "./pickers/usePickerPanel";

export interface DateRangePreset {
  label: string;
  /** The range for a given "today" (Asia/Kolkata, `YYYY-MM-DD`). It is clamped to `min` / `max` and disabled when nothing is left. */
  range: (today: string) => DateRange;
}

/** Today, Yesterday, Last 7 days, Last 30 days, This month (1st to today), Last month, This financial year (1 Apr - 31 Mar). */
export const DEFAULT_DATE_RANGE_PRESETS: DateRangePreset[] = [
  { label: "Today", range: (today) => ({ from: today, to: today }) },
  { label: "Yesterday", range: (today) => ({ from: addDays(today, -1), to: addDays(today, -1) }) },
  { label: "Last 7 days", range: (today) => ({ from: addDays(today, -6), to: today }) },
  { label: "Last 30 days", range: (today) => ({ from: addDays(today, -29), to: today }) },
  { label: "This month", range: (today) => ({ from: startOfMonth(today), to: today }) },
  {
    label: "Last month",
    range: (today) => {
      const lastDay = addDays(startOfMonth(today), -1);
      return { from: startOfMonth(lastDay), to: endOfMonth(lastDay) };
    },
  },
  { label: "This financial year", range: (today) => fiscalYearBounds(today) },
];

export interface DateRangePickerProps extends Omit<PickerFieldCommonProps, "name"> {
  /** `YYYY-MM-DD` or "". Either end may be empty (an open-ended range coming from a URL); a pick always sets both. */
  from: string;
  to: string;
  /** Receives the whole next range, `{ from, to }`, both `YYYY-MM-DD` (both "" when cleared). */
  onChange: (range: DateRange) => void;
  /** Quick ranges. Default: `DEFAULT_DATE_RANGE_PRESETS`. `false` hides them; or pass your own list. */
  presets?: DateRangePreset[] | false;
  /** Earliest / latest selectable day for both ends, `YYYY-MM-DD` (inclusive). */
  min?: string;
  max?: string;
  /** Extra days that cannot be picked as an end. */
  isDateDisabled?: (iso: string) => boolean;
  /** Renders two hidden inputs, `{name}From` and `{name}To`, so a plain `<form>` post carries the range. */
  name?: string;
}

const WIDTH_WIDE_PRESETS = 704;
const WIDTH_WIDE = 560;
const WIDTH_NARROW = 304;

/**
 * Date-range field with our own panel: ONE trigger ("01 Nov - 07 Nov 2026"), a calendar with two months side by side when
 * the screen is wide (one month on a phone), a preset list, and a hover preview while choosing the end. First click sets the
 * start, second click the end (an earlier second click swaps them; the same day twice is a one-day range); nothing is sent
 * until the range is complete. For two separate boxes (e.g. a form with "From" / "To" labels) use `DateRangeFields`.
 *
 * ```tsx
 * <DateRangePicker label="Period" from={range.from} to={range.to} onChange={setRange} max={today} />
 * ```
 */
export function DateRangePicker({
  from,
  to,
  onChange,
  presets = DEFAULT_DATE_RANGE_PRESETS,
  min,
  max,
  isDateDisabled,
  name,
  required,
  clearable = true,
  disabled,
  placeholder = "Select date range",
  ...field
}: DateRangePickerProps) {
  const dialogId = useId();
  const wide = useMinWidth(760);
  const list = presets === false ? [] : presets;
  const width = wide ? (list.length > 0 ? WIDTH_WIDE_PRESETS : WIDTH_WIDE) : WIDTH_NARROW;
  const panel = usePickerPanel({ disabled, width, minWidth: 280, preferredHeight: wide ? 440 : 560 });
  const start = isIsoDate(from) ? from : "";
  const end = isIsoDate(to) ? to : "";
  const canClear = clearable && !required;

  function apply(range: DateRange) {
    if (range.from !== start || range.to !== end) onChange(range);
    panel.closePanel("origin");
  }

  return (
    <PickerField
      {...field}
      panel={panel}
      typed={false}
      icon="calendar"
      text={formatRangeDisplay(start, end)}
      value={`${start}/${end}`}
      placeholder={placeholder}
      disabled={disabled}
      required={required}
      canClear={canClear}
      triggerLabel="Choose date range"
      dialogId={dialogId}
    >
      {name ? (
        <>
          <input type="hidden" name={`${name}From`} value={start} disabled={disabled} />
          <input type="hidden" name={`${name}To`} value={end} disabled={disabled} />
        </>
      ) : null}
      {panel.open ? (
        <FloatingPanel
          floating={panel.floating}
          id={dialogId}
          role="dialog"
          aria-label={field.label ? `${field.label}: choose date range` : "Choose date range"}
          onEscape={() => panel.closePanel("origin")}
          onKeyDown={panel.onPanelKeyDown}
        >
          <RangePanel
            from={start}
            to={end}
            min={min}
            max={max}
            isDateDisabled={isDateDisabled}
            presets={list}
            wide={wide}
            focusOnMount={panel.focusOnMount}
            canClear={canClear}
            maxHeight={panel.floating.position?.maxHeight}
            onApply={apply}
          />
        </FloatingPanel>
      ) : null}
    </PickerField>
  );
}

interface RangePanelProps {
  from: string;
  to: string;
  min?: string;
  max?: string;
  isDateDisabled?: (iso: string) => boolean;
  presets: DateRangePreset[];
  wide: boolean;
  focusOnMount: boolean;
  canClear: boolean;
  maxHeight?: number;
  onApply: (range: DateRange) => void;
}

function RangePanel({ from, to, min, max, isDateDisabled, presets, wide, focusOnMount, canClear, maxHeight, onApply }: RangePanelProps) {
  const [today] = useState(() => todayIso());
  // First click made, end awaited. Lives here (mounted only while open) so closing the panel always forgets it.
  const [anchor, setAnchor] = useState<string | null>(null);

  const resolved = presets.map((preset) => {
    const raw = preset.range(today);
    let lo = raw.from;
    let hi = raw.to;
    if (min) lo = maxIso(lo, min);
    if (max) hi = minIso(hi, max);
    return { label: preset.label, range: { from: lo, to: hi }, usable: lo <= hi };
  });

  function select(iso: string) {
    if (anchor === null) {
      setAnchor(iso);
      return;
    }
    onApply({ from: minIso(anchor, iso), to: maxIso(anchor, iso) });
  }

  const presetButtons = resolved.map((preset) => {
    const active = preset.usable && preset.range.from === from && preset.range.to === to;
    return (
      <button
        key={preset.label}
        type="button"
        disabled={!preset.usable}
        aria-pressed={active}
        onClick={() => onApply(preset.range)}
        className={cn(
          "transition-colors focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none",
          wide ? "rounded-lg px-3 py-2 text-left text-sm pointer-coarse:min-h-11" : "rounded-full border px-2.5 py-1 text-xs pointer-coarse:min-h-11",
          active
            ? wide
              ? "bg-brand-50 font-semibold text-brand-700"
              : "border-brand-300 bg-brand-50 font-semibold text-brand-700"
            : wide
              ? "text-slate-700 hover:bg-slate-100"
              : "border-slate-300 text-slate-700 hover:bg-slate-50",
        )}
      >
        {preset.label}
      </button>
    );
  });

  const calendar = (
    <div className="min-w-0 flex-1 p-3">
      {!wide && presetButtons.length > 0 ? <div className="mb-3 flex flex-wrap gap-1.5">{presetButtons}</div> : null}
      <Calendar
        mode="range"
        months={wide ? 2 : 1}
        from={from}
        to={to}
        anchor={anchor}
        min={min}
        max={max}
        isDateDisabled={isDateDisabled}
        today={today}
        initialDate={from || to || undefined}
        focusOnMount={focusOnMount}
        onSelect={select}
      />
      <PanelFooter
        left={
          <p aria-live="polite" className="truncate text-xs text-slate-500">
            {anchor ? "Now pick the end date" : "Pick the start date"}
          </p>
        }
        right={
          canClear ? (
            <Button size="sm" variant="ghost" disabled={!from && !to} onClick={() => onApply({ from: "", to: "" })}>
              Clear
            </Button>
          ) : null
        }
      />
    </div>
  );

  return (
    <div className="flex overflow-y-auto" style={{ maxHeight }}>
      {wide && presetButtons.length > 0 ? <div className="flex w-40 shrink-0 flex-col gap-0.5 border-r border-slate-100 p-2">{presetButtons}</div> : null}
      {calendar}
    </div>
  );
}
