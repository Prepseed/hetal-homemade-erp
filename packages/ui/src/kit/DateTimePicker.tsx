import { useId, useState } from "react";
import { Button } from "./Button";
import { FloatingPanel } from "./FloatingPanel";
import { Calendar } from "./pickers/Calendar";
import { PanelFooter } from "./pickers/PanelFooter";
import { PickerField, type PickerFieldCommonProps } from "./pickers/PickerField";
import { TimeList } from "./pickers/TimeList";
import { clampIso, formatDisplayDateTime, isTime, joinDateTime, parseBound, parseTypedDateTime, splitDateTime, todayIso } from "./pickers/dateMath";
import { useMinWidth } from "./pickers/useMinWidth";
import { usePickerPanel } from "./pickers/usePickerPanel";

export interface DateTimePickerProps extends PickerFieldCommonProps {
  /** `YYYY-MM-DDTHH:mm` (wall clock, no zone), or "" when empty. */
  value: string;
  /** Receives the new `YYYY-MM-DDTHH:mm` ("" when cleared). Convert to an instant yourself, exactly as with `datetime-local`. */
  onChange: (value: string) => void;
  /** Earliest / latest selectable moment, `YYYY-MM-DDTHH:mm` (a bare `YYYY-MM-DD` also works). */
  min?: string;
  max?: string;
  /** Minutes between the rows of the time list. Default 15. */
  step?: number;
  /** Show 9:30 AM instead of 09:30. Default true. The value stays 24-hour. */
  hour12?: boolean;
  /** Extra days that cannot be picked. */
  isDateDisabled?: (iso: string) => boolean;
  /** Time given to a day picked while no time is set yet (`HH:mm`). Default "09:00". */
  defaultTime?: string;
}

const WIDE_WIDTH = 464;
const NARROW_WIDTH = 296;

/**
 * Date-time field with our own panel instead of `<input type="datetime-local">`: the calendar and the time list sit in ONE
 * panel (side by side when there is room, stacked on a phone) with a Done button. Picks apply immediately; Done just closes.
 * Choosing a day with no time yet gives it `defaultTime`; choosing a time with no day yet gives it today (clamped to
 * `min` / `max`). The box is a real text input: `04/11/2026 9:30 pm`, `4 Nov 2026, 21:30` or just a date (keeps the time).
 *
 * ```tsx
 * <DateTimePicker label="Interview at" value={at} onChange={setAt} min={nowLocal} />
 * ```
 */
export function DateTimePicker({
  value,
  onChange,
  min,
  max,
  step = 15,
  hour12 = true,
  isDateDisabled,
  defaultTime = "09:00",
  name,
  required,
  clearable = true,
  disabled,
  placeholder = "Select date and time",
  ...field
}: DateTimePickerProps) {
  const dialogId = useId();
  const wide = useMinWidth(560);
  const panel = usePickerPanel({ disabled, width: wide ? WIDE_WIDTH : NARROW_WIDTH, minWidth: 280, preferredHeight: wide ? 440 : 600 });
  const parts = splitDateTime(value);
  const current = parts.date && parts.time ? joinDateTime(parts.date, parts.time) : parts.date ? joinDateTime(parts.date, "00:00") : "";
  const canClear = clearable && !required;
  const fallbackTime = isTime(defaultTime) ? defaultTime : "09:00";
  const minBound = parseBound(min);
  const maxBound = parseBound(max);

  const dayBlocked = (iso: string): boolean => Boolean((minBound && iso < minBound.date) || (maxBound && iso > maxBound.date) || isDateDisabled?.(iso));

  /** Pulls a time into the window the min / max leave open on that particular day. */
  function timeWithin(date: string, time: string): string {
    let next = time;
    if (minBound?.time && minBound.date === date && next < minBound.time) next = minBound.time;
    if (maxBound?.time && maxBound.date === date && next > maxBound.time) next = maxBound.time;
    return next;
  }

  function commit(date: string, time: string) {
    const next = joinDateTime(date, timeWithin(date, time));
    if (next !== current) onChange(next);
  }

  function pickDate(iso: string) {
    commit(iso, parts.time || fallbackTime);
  }

  function pickTime(time: string) {
    commit(parts.date || clampIso(todayIso(), minBound?.date, maxBound?.date), time);
  }

  return (
    <PickerField
      {...field}
      panel={panel}
      typed
      icon="calendar"
      text={formatDisplayDateTime(current, hour12)}
      value={current}
      placeholder={placeholder}
      disabled={disabled}
      required={required}
      canClear={canClear}
      triggerLabel="Choose date and time"
      dialogId={dialogId}
      parse={(text) => {
        const next = parseTypedDateTime(text, parts.time || fallbackTime);
        if (!next) return null;
        const typed = splitDateTime(next);
        return !dayBlocked(typed.date) && timeWithin(typed.date, typed.time) === typed.time ? next : null;
      }}
      onTypedCommit={onChange}
    >
      {name ? <input type="hidden" name={name} value={current} disabled={disabled} /> : null}
      {panel.open ? (
        <FloatingPanel
          floating={panel.floating}
          id={dialogId}
          role="dialog"
          aria-label={field.label ? `${field.label}: choose date and time` : "Choose date and time"}
          onEscape={() => panel.closePanel("origin")}
          onKeyDown={panel.onPanelKeyDown}
        >
          <DateTimePanel
            date={parts.date}
            time={parts.time}
            minTime={minBound && minBound.date === parts.date ? minBound.time || undefined : undefined}
            maxTime={maxBound && maxBound.date === parts.date ? maxBound.time || undefined : undefined}
            dayBlocked={dayBlocked}
            minDate={minBound?.date}
            maxDate={maxBound?.date}
            isDateDisabled={isDateDisabled}
            step={step}
            hour12={hour12}
            wide={wide}
            focusOnMount={panel.focusOnMount}
            canClear={canClear}
            label={field.label}
            maxHeight={panel.floating.position?.maxHeight}
            onPickDate={pickDate}
            onPickTime={pickTime}
            onClear={() => {
              if (current) onChange("");
              panel.closePanel("origin");
            }}
            onDone={() => panel.closePanel("origin")}
          />
        </FloatingPanel>
      ) : null}
    </PickerField>
  );
}

interface DateTimePanelProps {
  date: string;
  time: string;
  minTime?: string;
  maxTime?: string;
  minDate?: string;
  maxDate?: string;
  dayBlocked: (iso: string) => boolean;
  isDateDisabled?: (iso: string) => boolean;
  step: number;
  hour12: boolean;
  wide: boolean;
  focusOnMount: boolean;
  canClear: boolean;
  label?: string;
  maxHeight?: number;
  onPickDate: (iso: string) => void;
  onPickTime: (time: string) => void;
  onClear: () => void;
  onDone: () => void;
}

function DateTimePanel({ date, time, minTime, maxTime, minDate, maxDate, dayBlocked, isDateDisabled, step, hour12, wide, focusOnMount, canClear, label, maxHeight, onPickDate, onPickTime, onClear, onDone }: DateTimePanelProps) {
  const [today] = useState(() => todayIso());

  const timeColumn = (
    <div className={wide ? "flex w-36 shrink-0 flex-col border-l border-slate-100 pl-3" : "mt-2 border-t border-slate-100 pt-2"}>
      <p className="mb-2 flex h-8 items-center px-1 text-sm font-semibold text-slate-900">Time</p>
      <TimeList
        value={time}
        step={step}
        hour12={hour12}
        min={minTime}
        max={maxTime}
        label={label ? `${label} time` : "Time"}
        // The calendar day takes focus first; Tab reaches this list next.
        focusOnMount={false}
        className={wide ? "h-61" : "h-40"}
        onSelect={onPickTime}
      />
    </div>
  );

  return (
    <div className="overflow-y-auto p-3" style={{ maxHeight }}>
      <div className={wide ? "flex gap-3" : undefined}>
        <div className="min-w-0 flex-1">
          <Calendar
            mode="single"
            months={1}
            value={date}
            min={minDate}
            max={maxDate}
            isDateDisabled={isDateDisabled}
            today={today}
            initialDate={date || undefined}
            focusOnMount={focusOnMount}
            onSelect={onPickDate}
          />
        </div>
        {timeColumn}
      </div>
      <PanelFooter
        left={
          <Button size="sm" variant="ghost" disabled={dayBlocked(today)} onClick={() => onPickDate(today)}>
            Today
          </Button>
        }
        right={
          <>
            {canClear ? (
              <Button size="sm" variant="ghost" disabled={!date} onClick={onClear}>
                Clear
              </Button>
            ) : null}
            <Button size="sm" onClick={onDone}>
              Done
            </Button>
          </>
        }
      />
    </div>
  );
}
