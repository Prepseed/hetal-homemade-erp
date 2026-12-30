/**
 * The order's required date: type it the way you say it (`t` today, `tm` tomorrow, `+3`, `25`, `25/12`) or pick it from
 * the calendar. The full weekday is printed underneath, so a misread date is obvious before saving.
 */
import { DatePicker } from "../kit/DatePicker";

/** No year: the box above already shows it, and without it the line fits under the field. */
const long = (value: string) =>
  new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

export function DateInput({ value, min, onChange, "aria-label": ariaLabel }: { value: string; min?: string; onChange: (value: string) => void; "aria-label": string }) {
  return (
    <div>
      <DatePicker aria-label={ariaLabel} value={value} min={min} onChange={onChange} placeholder="25/12, tm, +3" />
      {value ? <p className="mt-0.5 text-xs font-medium text-slate-600">{long(value)}</p> : null}
    </div>
  );
}
