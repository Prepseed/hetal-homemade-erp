/** The period of a list: today, 7, 15 or 30 days, or your own dates (and "all" where history is wanted). Digits choose. */
import { addDays, todayIso } from "@hetal/core";
import { Kbd, Picker, SegmentedControl, useShortcuts } from "@hetal/ui";
import { useRemembered } from "../context";
import { longDate, rangeProblem } from "./period";

export type Span = "all" | "today" | "7d" | "15d" | "30d" | "custom";

const SPANS: { value: Span; short: string; long: string; days?: number }[] = [
  { value: "all", short: "All", long: "All" },
  { value: "today", short: "Today", long: "Today", days: 1 },
  { value: "7d", short: "7d", long: "7 days", days: 7 },
  { value: "15d", short: "15d", long: "15 days", days: 15 },
  { value: "30d", short: "30d", long: "30 days", days: 30 },
  { value: "custom", short: "Custom", long: "Custom" },
];

export function useListPeriod(key: string, initial: Span) {
  const today = todayIso();
  const [span, setSpan] = useRemembered<Span>(`${key}-span`, initial);
  const [customFrom, setFrom] = useRemembered(`${key}-from`, addDays(today, -29));
  const [customTo, setTo] = useRemembered(`${key}-to`, today);
  const days = SPANS.find((s) => s.value === span)?.days;
  /** Both empty for "all". */
  const from = span === "custom" ? customFrom : days ? addDays(today, 1 - days) : "";
  const to = span === "custom" ? customTo : days ? today : "";
  const problem = span === "all" ? null : rangeProblem({ from, to });
  const label = span === "all" ? "All time" : span === "today" ? "Today" : problem ? "" : from === to ? longDate(from) : `${longDate(from)} to ${longDate(to)}`;

  return {
    span,
    from,
    to,
    problem,
    label,
    setRange(nextFrom: string, nextTo: string) {
      setFrom(nextFrom);
      setTo(nextTo);
    },
    /** Choosing "Custom" starts from the period already on screen. */
    choose(next: Span) {
      if (next === "custom" && span !== "custom" && from) {
        setFrom(from);
        setTo(to);
      }
      setSpan(next);
    },
  };
}

export type ListPeriod = ReturnType<typeof useListPeriod>;

export function PeriodBar({ period, withAll, group }: { period: ListPeriod; withAll?: boolean; group: string }) {
  const spans = SPANS.filter((s) => withAll || s.value !== "all");
  useShortcuts(spans.map((s, i) => ({ keys: String(i + 1), label: s.value === "custom" ? "Choose your own dates" : `Show ${s.long.toLowerCase()}`, group, run: () => period.choose(s.value) })));
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <SegmentedControl
        label="Period"
        size="sm"
        fullWidth
        className="sm:inline-flex sm:w-auto"
        value={period.span}
        onChange={period.choose}
        options={spans.map((s, i) => ({
          value: s.value,
          label: (
            <>
              <span className="sm:hidden">{s.short}</span>
              <span className="hidden sm:inline">{s.long}</span>
              <Kbd className="hidden xl:inline-block">{i + 1}</Kbd>
            </>
          ),
        }))}
      />
      {period.span === "custom" ? (
        <Picker
          range
          aria-label="Period dates"
          className="w-full sm:w-72"
          presets={false}
          clearable={false}
          from={period.from}
          to={period.to}
          onChange={({ from, to }) => from && to && period.setRange(from, to)}
        />
      ) : null}
    </div>
  );
}
