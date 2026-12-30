import { useId, useState } from "react";
import { Button } from "./Button";
import { FloatingPanel } from "./FloatingPanel";
import { Calendar } from "./pickers/Calendar";
import { PanelFooter } from "./pickers/PanelFooter";
import { PickerField, type PickerFieldCommonProps } from "./pickers/PickerField";
import { TimeList } from "./pickers/TimeList";
import { formatDisplayDateTime, formatTime, joinDateTime, maxIso, minIso, splitDateTime, todayIso } from "./pickers/dateMath";
import type { DateRange } from "./pickers/types";
import { useMinWidth } from "./pickers/useMinWidth";
import { usePickerPanel } from "./pickers/usePickerPanel";

export interface SpanPickerProps extends Omit<PickerFieldCommonProps, "name"> {
  /** `time`: values are `HH:mm`. `datetime`: values are `YYYY-MM-DDTHH:mm`. */
  mode: "time" | "datetime";
  from: string;
  to: string;
  /** Receives the whole next range; both "" when cleared. */
  onChange: (range: DateRange) => void;
  /** Minutes between the rows of the time lists. Default 15. */
  step?: number;
  /** Show 9:30 AM instead of 09:30. Default true. The values stay 24-hour. */
  hour12?: boolean;
  /** Times given to a range picked before any time is chosen. Default 09:00 and 18:00. */
  defaultTimes?: [string, string];
}

/**
 * A time range ("9:00 AM to 1:00 PM") or a date-and-time range in one panel: for `datetime`, a calendar where the first
 * click is the start day and the second the end day, with a "From" and a "To" time list beside it. An end that would fall
 * before its start is pulled up to the start.
 */
export function SpanPicker({ mode, from, to, onChange, step = 15, hour12 = true, defaultTimes = ["09:00", "18:00"], required, clearable = true, disabled, placeholder, ...field }: SpanPickerProps) {
  const dialogId = useId();
  const dated = mode === "datetime";
  const wide = useMinWidth(720);
  const panel = usePickerPanel({ disabled, width: dated ? (wide ? 568 : 304) : 304, minWidth: 280, preferredHeight: dated && !wide ? 620 : 420 });
  const [anchor, setAnchor] = useState<string | null>(null);
  const [today] = useState(() => todayIso());

  const start = dated ? splitDateTime(from) : { date: "", time: from };
  const end = dated ? splitDateTime(to) : { date: "", time: to };
  const canClear = clearable && !required;
  const show = (value: string) => (!value ? "" : dated ? formatDisplayDateTime(value, hour12) : formatTime(value, hour12));
  const text = from || to ? `${show(from) || "…"} – ${show(to) || "…"}` : "";

  function commit(a: { date: string; time: string }, b: { date: string; time: string }) {
    const lo = dated ? joinDateTime(a.date, a.time) : a.time;
    const hi = dated ? joinDateTime(b.date, b.time) : b.time;
    const next = { from: lo, to: hi && lo && hi < lo ? lo : hi };
    if (next.from !== from || next.to !== to) onChange(next);
  }

  function pickDay(iso: string) {
    const times = { a: start.time || defaultTimes[0], b: end.time || defaultTimes[1] };
    if (anchor === null) {
      setAnchor(iso);
      commit({ date: iso, time: times.a }, { date: iso, time: times.b });
      return;
    }
    setAnchor(null);
    commit({ date: minIso(anchor, iso), time: times.a }, { date: maxIso(anchor, iso), time: times.b });
  }

  function pickTime(side: "from" | "to", time: string) {
    const day = start.date || end.date || today;
    const a = { date: start.date || day, time: side === "from" ? time : start.time || defaultTimes[0] };
    const b = { date: end.date || day, time: side === "to" ? time : end.time || defaultTimes[1] };
    commit(a, b);
  }

  const close = () => {
    setAnchor(null);
    panel.closePanel("origin");
  };

  const column = (side: "from" | "to", label: string, value: string) => (
    <div className="flex w-full min-w-0 flex-col">
      <p className="mb-1 px-1 text-sm font-semibold text-slate-900">{label}</p>
      <TimeList
        value={value}
        step={step}
        hour12={hour12}
        min={side === "to" && (!dated || start.date === end.date) ? start.time || undefined : undefined}
        label={field.label ? `${field.label} ${label.toLowerCase()}` : label}
        focusOnMount={!dated && side === "from" && panel.focusOnMount}
        className={dated && !wide ? "h-40" : "h-61"}
        onSelect={(time) => pickTime(side, time)}
      />
    </div>
  );

  return (
    <PickerField
      {...field}
      panel={panel}
      typed={false}
      icon={dated ? "calendar" : "clock"}
      text={text}
      value={`${from}/${to}`}
      placeholder={placeholder ?? (dated ? "Select date and time range" : "Select time range")}
      disabled={disabled}
      required={required}
      canClear={canClear}
      triggerLabel={dated ? "Choose date and time range" : "Choose time range"}
      dialogId={dialogId}
    >
      {panel.open ? (
        <FloatingPanel floating={panel.floating} id={dialogId} role="dialog" aria-label={field.label ?? (dated ? "Choose date and time range" : "Choose time range")} onEscape={close} onKeyDown={panel.onPanelKeyDown}>
          <div className="overflow-y-auto p-3" style={{ maxHeight: panel.floating.position?.maxHeight }}>
            <div className={dated && wide ? "flex gap-3" : "space-y-3"}>
              {dated ? (
                <div className="min-w-0 flex-1">
                  <Calendar mode="range" months={1} from={start.date} to={end.date} anchor={anchor} today={today} initialDate={start.date || undefined} focusOnMount={panel.focusOnMount} onSelect={pickDay} />
                </div>
              ) : null}
              <div className={dated && wide ? "flex w-60 shrink-0 gap-2 border-l border-border pl-3" : "flex gap-2"}>
                {column("from", "From", start.time)}
                {column("to", "To", end.time)}
              </div>
            </div>
            <PanelFooter
              left={dated ? <p className="truncate text-xs text-slate-500">{anchor ? "Now pick the end day" : "Pick the start day"}</p> : null}
              right={
                <>
                  {canClear ? (
                    <Button size="sm" variant="ghost" disabled={!from && !to} onClick={() => onChange({ from: "", to: "" })}>
                      Clear
                    </Button>
                  ) : null}
                  <Button size="sm" onClick={close}>
                    Done
                  </Button>
                </>
              }
            />
          </div>
        </FloatingPanel>
      ) : null}
    </PickerField>
  );
}
