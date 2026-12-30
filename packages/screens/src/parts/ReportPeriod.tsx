/** Choosing a report's period: nine choices as chips that wrap on a phone, a key for each, and two dates for "Custom". */
import { useRef } from "react";
import { todayIso, type ReportQuery } from "@hetal/core";
import { Kbd, Picker, cn, useShortcuts } from "@hetal/ui";
import { useRemembered, type Query } from "../context";
import { PRESETS, presetRange, rangeProblem, type Preset } from "./period";

export interface ReportPeriod extends ReportQuery {
  preset: Preset;
  /** Why the chosen dates cannot be shown, or null. */
  problem: string | null;
  choose(next: Preset): void;
  /** Two dates of the person's own: switches to "Custom". */
  setRange(range: ReportQuery): void;
}

/** The chosen period, remembered while the app is open. */
export function useReportPeriod(initial: Preset): ReportPeriod {
  const today = todayIso();
  const [preset, setPreset] = useRemembered<Preset>("report-period", initial);
  const [customFrom, setFrom] = useRemembered("report-from", today);
  const [customTo, setTo] = useRemembered("report-to", today);
  const range = preset === "custom" ? { from: customFrom, to: customTo } : presetRange(preset, today);

  return {
    ...range,
    preset,
    problem: rangeProblem(range),
    /** Picking "Custom" starts from the period already on screen. */
    choose(next) {
      if (next === "custom" && preset !== "custom") {
        setFrom(range.from);
        setTo(range.to);
      }
      setPreset(next);
    },
    setRange(next) {
      setFrom(next.from);
      setTo(next.to);
      setPreset("custom");
    },
  };
}

const shortcutLabel = (option: (typeof PRESETS)[number]) => (option.value === "fy" ? "Show this financial year" : option.value === "custom" ? "Choose your own dates" : `Show ${option.label.toLowerCase()}`);

export function ReportPeriodBar({ period }: { period: ReportPeriod }) {
  useShortcuts(PRESETS.map((option, i) => ({ keys: String(i + 1), label: shortcutLabel(option), group: "Reports", run: () => period.choose(option.value) })));

  return (
    <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
      <div role="group" aria-label="Period" className="flex max-w-full flex-wrap gap-0.5 rounded-control bg-slate-200/60 p-0.5">
        {PRESETS.map((option, i) => {
          const active = period.preset === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              title={`${option.label} (${i + 1})`}
              onClick={() => period.choose(option.value)}
              className={cn(
                "inline-flex min-h-8 items-center gap-1.5 rounded-[calc(var(--radius-control)-0.125rem)] px-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-(--motion-fast) pointer-coarse:min-h-10 sm:px-3",
                active ? "bg-surface text-ink shadow-sm ring-1 ring-border" : "text-slate-600 hover:text-slate-900",
              )}
            >
              {option.label}
              <Kbd className="hidden xl:inline-block">{i + 1}</Kbd>
            </button>
          );
        })}
      </div>
      {period.preset === "custom" ? (
        <Picker
          range
          aria-label="Period"
          className="w-full sm:w-72"
          presets={false}
          clearable={false}
          from={period.from}
          to={period.to}
          onChange={({ from, to }) => {
            if (from && to) period.setRange({ from, to });
          }}
        />
      ) : null}
    </div>
  );
}

/** While the next period loads, the last one stays on screen, dimmed: no jumping. */
export function useSteady<T>(query: Query<T | null>, wanted: boolean): { data: T | null; stale: boolean } {
  const last = useRef<T | null>(null);
  if (query.data) last.current = query.data;
  const data = wanted ? (query.data ?? (query.error ? null : last.current)) : null;
  return { data, stale: data !== null && !query.data };
}
