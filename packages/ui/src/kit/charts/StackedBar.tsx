import { cn } from "../../lib/cn";
import { formatNumber } from "../../lib/format";
import { percentOf } from "./chartScale";
import { seriesTone, toneColour, type ChartTone } from "./chartTones";

export interface StackedSegment {
  key: string;
  label: string;
  value: number;
  /** A second fact about the part, printed in the legend ("₹1,200"). */
  detail?: string;
  tone?: ChartTone;
}

export interface StackedBarProps {
  segments: readonly StackedSegment[];
  /** Writes a value with its unit ("6 orders"). */
  formatValue?: (value: number) => string;
  /** States what is split. */
  ariaLabel: string;
  emptyText?: string;
  className?: string;
}

/**
 * One whole split into parts: a segmented bar for the glance and, under it, a real text legend where each entry is the part's name, count
 * and share. The legend is the data, not a key to the colours: nothing depends on telling two colours apart. Up to about six parts.
 */
export function StackedBar({ segments, formatValue = (v) => formatNumber(v), ariaLabel, emptyText, className }: StackedBarProps) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  if (total === 0) return <p className={cn("text-sm text-slate-600", className)}>{emptyText ?? "No data in this period."}</p>;

  return (
    <div className={cn("min-w-0", className)}>
      <span aria-hidden="true" className="flex h-3 w-full gap-0.5 overflow-hidden rounded bg-slate-100">
        {segments.map((s, i) => (s.value > 0 ? <span key={s.key} className="block h-full min-w-[3px] rounded-sm" style={{ flexGrow: s.value, flexBasis: 0, backgroundColor: toneColour(s.tone ?? seriesTone(i)) }} /> : null))}
      </span>
      <ul aria-label={ariaLabel} className="mt-2 space-y-1">
        {segments.map((s, i) => (
          <li key={s.key} className="flex items-baseline gap-2 text-sm">
            <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: toneColour(s.tone ?? seriesTone(i)) }} />
            <span className="min-w-0 flex-1 truncate text-slate-800">{s.label}</span>
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold text-slate-900">{formatValue(s.value)}</span>
              <span className="text-slate-500"> · {percentOf(s.value, total)}%</span>
              {s.detail ? <span className="text-slate-500"> · {s.detail}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
