"use client";

import { useId, useState } from "react";
import { Button } from "./Button";
import { FloatingPanel } from "./FloatingPanel";
import { Calendar } from "./pickers/Calendar";
import { PanelFooter } from "./pickers/PanelFooter";
import { PickerField, type PickerFieldCommonProps } from "./pickers/PickerField";
import { formatDisplayDate, isIsoDate, parseTypedDate, todayIso } from "./pickers/dateMath";
import { usePickerPanel } from "./pickers/usePickerPanel";

export interface DatePickerProps extends PickerFieldCommonProps {
  /** `YYYY-MM-DD`, or "" when empty. */
  value: string;
  /** Receives the new `YYYY-MM-DD` ("" when cleared). */
  onChange: (value: string) => void;
  /** Earliest / latest selectable day, `YYYY-MM-DD` (inclusive). Typed dates outside them are rejected too. */
  min?: string;
  max?: string;
  /** Extra days that cannot be picked (holidays, already booked...). */
  isDateDisabled?: (iso: string) => boolean;
}

const PANEL_WIDTH = 296;

/**
 * Date field with our own calendar instead of the browser's `<input type="date">`. The value is the same plain
 * `YYYY-MM-DD` string; "today" is Asia/Kolkata whatever the browser's zone. The box is a real text input too: type
 * `04/11/2026`, `4-11-26`, `04112026` or `4 Nov 2026` (day first) and it is read on blur / Enter; anything unreadable or
 * outside `min` / `max` is dropped and the last good value comes back with the field marked invalid (no message).
 *
 * ```tsx
 * <DatePicker label="Joining date" value={joined} onChange={setJoined} max={today} required />
 * ```
 *
 * Keyboard: ArrowDown or the calendar button opens and moves into the calendar (arrows = day / week, PageUp / PageDown =
 * month, Shift+PageUp / PageDown = year, Home / End = start / end of week, Enter / Space picks, Escape closes). Inside a
 * Modal the panel floats above it and Escape closes only the panel.
 */
export function DatePicker({
  value,
  onChange,
  min,
  max,
  isDateDisabled,
  name,
  required,
  clearable = true,
  disabled,
  placeholder = "Select date",
  ...field
}: DatePickerProps) {
  const dialogId = useId();
  const panel = usePickerPanel({ disabled, width: PANEL_WIDTH, minWidth: 280, preferredHeight: 400 });
  const current = isIsoDate(value) ? value : "";
  const canClear = clearable && !required;
  const blocked = (iso: string): boolean => Boolean((min && iso < min) || (max && iso > max) || isDateDisabled?.(iso));

  function pick(iso: string) {
    if (iso !== current) onChange(iso);
    panel.closePanel("origin");
  }

  return (
    <PickerField
      {...field}
      panel={panel}
      typed
      icon="calendar"
      text={formatDisplayDate(current)}
      value={current}
      placeholder={placeholder}
      disabled={disabled}
      required={required}
      canClear={canClear}
      inputMode="numeric"
      triggerLabel="Choose date"
      dialogId={dialogId}
      parse={(text) => {
        const iso = parseTypedDate(text);
        return iso && !blocked(iso) ? iso : null;
      }}
      onTypedCommit={onChange}
    >
      {name ? <input type="hidden" name={name} value={current} disabled={disabled} /> : null}
      {panel.open ? (
        <FloatingPanel
          floating={panel.floating}
          id={dialogId}
          role="dialog"
          aria-label={field.label ? `${field.label}: choose date` : "Choose date"}
          onEscape={() => panel.closePanel("origin")}
          onKeyDown={panel.onPanelKeyDown}
        >
          <DatePanel
            value={current}
            min={min}
            max={max}
            isDateDisabled={isDateDisabled}
            focusOnMount={panel.focusOnMount}
            canClear={canClear}
            maxHeight={panel.floating.position?.maxHeight}
            onPick={pick}
            onClear={() => {
              if (current) onChange("");
              panel.closePanel("origin");
            }}
          />
        </FloatingPanel>
      ) : null}
    </PickerField>
  );
}

interface DatePanelProps {
  value: string;
  min?: string;
  max?: string;
  isDateDisabled?: (iso: string) => boolean;
  focusOnMount: boolean;
  canClear: boolean;
  maxHeight?: number;
  onPick: (iso: string) => void;
  onClear: () => void;
}

// Mounted only while the panel is open, so `today` is read once per open (in an initializer: no impure call during render).
function DatePanel({ value, min, max, isDateDisabled, focusOnMount, canClear, maxHeight, onPick, onClear }: DatePanelProps) {
  const [today] = useState(() => todayIso());
  const todayBlocked = Boolean((min && today < min) || (max && today > max) || isDateDisabled?.(today));
  return (
    <div className="overflow-y-auto p-3" style={{ maxHeight }}>
      <Calendar mode="single" months={1} value={value} min={min} max={max} isDateDisabled={isDateDisabled} today={today} initialDate={value || undefined} focusOnMount={focusOnMount} onSelect={onPick} />
      <PanelFooter
        left={
          <Button size="sm" variant="ghost" disabled={todayBlocked} onClick={() => onPick(today)}>
            Today
          </Button>
        }
        right={
          canClear ? (
            <Button size="sm" variant="ghost" disabled={!value} onClick={onClear}>
              Clear
            </Button>
          ) : null
        }
      />
    </div>
  );
}
