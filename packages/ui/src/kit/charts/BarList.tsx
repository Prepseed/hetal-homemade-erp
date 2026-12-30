import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatNumber } from "../../lib/format";
import { ChartHit } from "./ChartHit";
import { barPercent, percentOf, safeMax } from "./chartScale";
import { toneColour, type ChartTone } from "./chartTones";

export interface BarListItem {
  key: string;
  /** Shown on the row. A long one pushes the figure to the next line, and is truncated only if it is wider than the whole row (full text in `title`). */
  label: string;
  /** Decides the bar's length. */
  value: number;
  /** A second fact about the row, printed after the figure ("12 orders"). */
  detail?: string;
  tone?: ChartTone;
}

export interface BarListProps {
  items: readonly BarListItem[];
  /** What `value` counts ("orders"), for the spoken name. */
  valueLabel: string;
  /** Print each row's share of the total next to its value. */
  showShare?: boolean;
  /** Print the rank before each label. */
  ranked?: boolean;
  /** Makes each row a button. */
  onSelect?: (item: BarListItem) => void;
  /** Rows shown before "Show all". */
  maxRows?: number;
  formatValue?: (value: number) => string;
  /** Names the list and states what it shows ("Top sweets by weight, largest first"). */
  ariaLabel: string;
  emptyText?: string;
  className?: string;
}

/**
 * Horizontal bars, one row per category, for "which one has most" questions. Each row is a label, its figure (and share and detail) and a
 * thin bar; the whole row is the click target. The numbers are always printed, so colour carries nothing. Give the items in the order to show.
 */
export function BarList({ items, valueLabel, showShare = false, ranked = false, onSelect, maxRows = 8, formatValue = (v) => formatNumber(v), ariaLabel, emptyText, className }: BarListProps) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return <p className={cn("text-sm text-slate-600", className)}>{emptyText ?? "No data in this period."}</p>;

  const max = safeMax(items.map((item) => item.value));
  const whole = items.reduce((sum, item) => sum + Math.max(0, item.value), 0);
  const rows = expanded ? items : items.slice(0, maxRows);

  return (
    <div className={cn("min-w-0", className)}>
      <ul aria-label={ariaLabel} className="space-y-0.5">
        {rows.map((item, i) => {
          const share = showShare ? percentOf(item.value, whole) : null;
          // A row may have nothing to say about the measure itself (a sweet sold only by the piece): then only its detail is printed.
          const figure = formatValue(item.value);
          const spoken = [`${item.label}: ${figure ? `${figure} ${valueLabel}`.trim() : ""}`, share === null ? "" : `${share}% of the total`, item.detail ?? ""].filter(Boolean).join(", ");
          return (
            <li key={item.key}>
              <ChartHit onSelect={onSelect ? () => onSelect(item) : undefined} ariaLabel={spoken} title={item.label} className="px-2 py-0.5">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                  <span className="max-w-full min-w-0 truncate text-slate-800">
                    {ranked ? <span className="mr-1.5 inline-block w-4 text-right text-xs text-slate-500 tabular-nums">{i + 1}</span> : null}
                    {item.label}
                  </span>
                  <span className="ml-auto shrink-0 tabular-nums">
                    <span className="font-semibold text-slate-900">{figure}</span>
                    {share === null ? null : <span className="text-slate-500"> · {share}%</span>}
                    {item.detail ? <span className="text-slate-500">{figure ? " · " : ""}{item.detail}</span> : null}
                  </span>
                </span>
                <span aria-hidden="true" className="relative mt-0.5 block h-1 w-full overflow-hidden rounded-r bg-slate-100">
                  <span className="absolute inset-y-0 left-0 rounded-r" style={{ width: `${barPercent(item.value, max)}%`, backgroundColor: toneColour(item.tone) }} />
                </span>
              </ChartHit>
            </li>
          );
        })}
      </ul>
      {items.length > maxRows ? (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className="mt-1 flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-medium text-brand-700 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none"
        >
          {expanded ? "Show fewer" : `Show all ${items.length}`}
          {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
      ) : null}
    </div>
  );
}
