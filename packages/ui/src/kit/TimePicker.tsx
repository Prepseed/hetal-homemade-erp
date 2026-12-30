import { useId } from "react";
import { Button } from "./Button";
import { FloatingPanel } from "./FloatingPanel";
import { PanelFooter } from "./pickers/PanelFooter";
import { PickerField, type PickerFieldCommonProps } from "./pickers/PickerField";
import { TimeList } from "./pickers/TimeList";
import { formatTime, isTime, parseTypedTime } from "./pickers/dateMath";
import { usePickerPanel } from "./pickers/usePickerPanel";

export interface TimePickerProps extends PickerFieldCommonProps {
  /** `HH:mm` (24-hour, even when shown as 12-hour), or "" when empty. */
  value: string;
  /** Receives the new `HH:mm` ("" when cleared). */
  onChange: (value: string) => void;
  /** Minutes between the rows of the list. Default 15. A stored value off the grid (09:07) still shows and stays selected. */
  step?: number;
  /** Show 9:30 AM instead of 09:30. Default true (India). The value stays 24-hour either way. */
  hour12?: boolean;
  /** Earliest / latest selectable time, `HH:mm` (inclusive). Typed times outside them are rejected too. */
  min?: string;
  max?: string;
}

const LIST_MAX = 256;
const FOOTER_HEIGHT = 52;

/**
 * Time field with our own list instead of the browser's `<input type="time">`. The value is the same 24-hour `HH:mm`
 * string. The box is a real text input too: `930`, `9:30`, `9.30`, `9:30 pm`, `9pm` and `21:30` are all read on blur /
 * Enter (a bare hour or no am / pm means the 24-hour clock); anything unreadable or outside `min` / `max` is dropped and the
 * last good value comes back with the field marked invalid (no message).
 *
 * ```tsx
 * <TimePicker label="Shift starts" value={start} onChange={setStart} step={30} />
 * ```
 *
 * Keyboard: ArrowDown or the clock button opens and moves into the list (ArrowUp / ArrowDown, PageUp / PageDown, Home / End
 * move the highlight, Enter / Space picks, Escape closes).
 */
export function TimePicker({
  value,
  onChange,
  step = 15,
  hour12 = true,
  min,
  max,
  name,
  required,
  clearable = true,
  disabled,
  placeholder = "Select time",
  ...field
}: TimePickerProps) {
  const dialogId = useId();
  const panel = usePickerPanel({ disabled, width: "anchor", minWidth: 176, preferredHeight: 340 });
  const current = isTime(value) ? value : "";
  const canClear = clearable && !required;
  const maxHeight = panel.floating.position?.maxHeight;

  function pick(time: string) {
    if (time !== current) onChange(time);
    panel.closePanel("origin");
  }

  return (
    <PickerField
      {...field}
      panel={panel}
      typed
      icon="clock"
      text={formatTime(current, hour12)}
      value={current}
      placeholder={placeholder}
      disabled={disabled}
      required={required}
      canClear={canClear}
      triggerLabel="Choose time"
      dialogId={dialogId}
      parse={(text) => {
        const time = parseTypedTime(text);
        return time && (!min || time >= min) && (!max || time <= max) ? time : null;
      }}
      onTypedCommit={onChange}
    >
      {name ? <input type="hidden" name={name} value={current} disabled={disabled} /> : null}
      {panel.open ? (
        <FloatingPanel
          floating={panel.floating}
          id={dialogId}
          role="dialog"
          aria-label={field.label ? `${field.label}: choose time` : "Choose time"}
          onEscape={() => panel.closePanel("origin")}
          onKeyDown={panel.onPanelKeyDown}
        >
          <div className="p-1.5">
            <TimeList
              value={current}
              step={step}
              hour12={hour12}
              min={min}
              max={max}
              label={field.label ? `${field.label} times` : "Times"}
              focusOnMount={panel.focusOnMount}
              maxHeight={Math.max(96, Math.min(LIST_MAX, (maxHeight ?? LIST_MAX) - (canClear ? FOOTER_HEIGHT : 12)))}
              onSelect={pick}
            />
            <PanelFooter
              className="mx-1.5"
              right={
                canClear ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!current}
                    onClick={() => {
                      if (current) onChange("");
                      panel.closePanel("origin");
                    }}
                  >
                    Clear
                  </Button>
                ) : null
              }
            />
          </div>
        </FloatingPanel>
      ) : null}
    </PickerField>
  );
}
