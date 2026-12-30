import { cn } from "../../lib/cn";
import { formatNumber } from "../../lib/format";
import { safeMax } from "./chartScale";
import { ChartReadout } from "./ChartReadout";
import { useRoving } from "./useRoving";

export interface HeatDay {
  /** `YYYY-MM-DD`. */
  date: string;
  value: number;
  /** The whole sentence about the day ("Wed, 23 Dec 2026: ₹12,400 from 4 orders"). */
  readout: string;
}

export interface CalendarHeatProps {
  /** Every date of the period, oldest first, zeros included. */
  days: readonly HeatDay[];
  /** Writes a value for the key under the chart. */
  formatValue?: (value: number) => string;
  /** Opens the records of a day. */
  onSelect?: (day: HeatDay) => void;
  openLabel?: (day: HeatDay) => string;
  /** States what the colour shows. */
  ariaLabel: string;
  className?: string;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
/** Up to this many weeks the days are laid out as a calendar; beyond it, one narrow column per week. */
const CALENDAR_WEEKS = 8;
/** One hue, light to dark: nothing, then quarters of the best day. */
const SHADES = [
  "var(--color-slate-100)",
  "color-mix(in srgb, var(--chart-1) 22%, var(--color-surface))",
  "color-mix(in srgb, var(--chart-1) 45%, var(--color-surface))",
  "color-mix(in srgb, var(--chart-1) 70%, var(--color-surface))",
  "var(--chart-1)",
] as const;

/** 0 = Monday. */
const weekdayOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
const monthOf = (iso: string) => new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Which days are busy: a calendar coloured by one figure per day. Weekly habits and festival rushes show as rows and blocks. */
export function CalendarHeat({ days, formatValue = (v) => formatNumber(v), onSelect, openLabel, ariaLabel, className }: CalendarHeatProps) {
  const items = days.map((day) => ({ ...day, key: day.date }));
  const roving = useRoving(items, onSelect);
  if (!items.length) return <p className="text-sm text-slate-600">No data in this period.</p>;

  const max = safeMax(items.map((d) => d.value));
  const level = (value: number) => (value > 0 && max > 0 ? Math.min(4, Math.ceil((value / max) * 4)) : 0);
  const lead = weekdayOf(items[0]!.date);
  const weeks = Math.ceil((lead + items.length) / 7);
  const calendar = weeks <= CALENDAR_WEEKS;
  const blanks = Array.from({ length: lead }, (_, i) => <span key={`blank-${i}`} aria-hidden="true" />);
  const focus = "focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-1 focus-visible:outline-none";

  return (
    <div className={cn("min-w-0", className)}>
      {calendar ? (
        <div role="group" aria-label={ariaLabel} className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map((day) => (
            <span key={day} aria-hidden="true" className="text-center text-[11px] text-slate-500">
              {day}
            </span>
          ))}
          {blanks}
          {items.map((day, i) => (
            <button
              key={day.key}
              {...roving.mark(day, i, { x: 1, y: 7 })}
              aria-label={day.readout}
              title={day.readout}
              className={cn("flex h-9 flex-col items-center justify-center rounded-md text-xs text-ink tabular-nums sm:h-11", !day.value && "text-slate-500", focus)}
              style={{ backgroundColor: SHADES[level(day.value)] }}
            >
              <span aria-hidden="true">{Number(day.date.slice(8))}</span>
              {i === 0 || day.date.endsWith("-01") ? (
                <span aria-hidden="true" className="text-[10px] leading-3">
                  {monthOf(day.date)}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex gap-1.5">
          <div aria-hidden="true" className="grid shrink-0 grid-rows-[1rem_repeat(7,1rem)] gap-1 text-[10px] leading-4 text-slate-500">
            <span />
            {WEEKDAYS.map((day, i) => (
              <span key={day}>{i % 2 === 0 ? day : ""}</span>
            ))}
          </div>
          <div className="min-w-0 flex-1 overflow-x-auto pb-1">
            <div aria-hidden="true" className="grid gap-1 text-[10px] leading-4 text-slate-500" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0.75rem, 1.5rem))` }}>
              {Array.from({ length: weeks }, (_, week) => {
                const inWeek = items.slice(Math.max(0, week * 7 - lead), week * 7 - lead + 7);
                const first = week === 0 ? inWeek[0] : inWeek.find((d) => d.date.endsWith("-01"));
                // The opening month is named only when the next one does not follow at once, or the two names would collide.
                const crowded = week === 0 && items.slice(1, 15).some((d) => d.date.endsWith("-01"));
                return (
                  <span key={week} className="h-4 overflow-visible whitespace-nowrap">
                    {first && !crowded ? monthOf(first.date) : ""}
                  </span>
                );
              })}
            </div>
            <div role="group" aria-label={ariaLabel} className="mt-1 grid grid-flow-col grid-rows-[repeat(7,1rem)] gap-1" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0.75rem, 1.5rem))` }}>
              {blanks}
              {items.map((day, i) => (
                <button key={day.key} {...roving.mark(day, i, { x: 7, y: 1 })} aria-label={day.readout} title={day.readout} className={cn("rounded-sm", focus)} style={{ backgroundColor: SHADES[level(day.value)] }} />
              ))}
            </div>
          </div>
        </div>
      )}
      <ul aria-label="Colour key" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        {SHADES.map((shade, i) => (
          <li key={shade} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block size-3 rounded-sm" style={{ backgroundColor: shade }} />
            {i === 0 ? "Nothing" : max > 0 ? `up to ${formatValue(Math.ceil((max * i) / 4))}` : ""}
          </li>
        ))}
      </ul>
      <ChartReadout text={roving.active?.readout ?? null} openLabel={roving.active && onSelect ? (openLabel?.(roving.active) ?? "Open these records") : undefined} onOpen={roving.active && onSelect ? () => onSelect(roving.active!) : undefined} />
    </div>
  );
}
