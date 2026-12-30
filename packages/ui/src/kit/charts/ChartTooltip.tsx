import type { ReactNode } from "react";
import type { TooltipContentProps } from "recharts";
import { MousePointerClick } from "lucide-react";
import { cn } from "../../lib/cn";
import { toneColour, type ChartTone } from "./chartTones";

export interface ChartTooltipRow {
  key: string;
  name: string;
  /** Already formatted. */
  value: string;
  tone?: ChartTone;
}

export interface ChartTooltipProps {
  /** What the mark stands for ("Week of 8 Dec 2026"). */
  title: ReactNode;
  rows: readonly ChartTooltipRow[];
  total?: { label: string; value: string };
  /** "Click to open" when the mark opens records. */
  hint?: string;
  className?: string;
}

/** The card a chart shows on hover, focus and tap: a title, one row per series, an optional total. It adds to what is printed, never replaces it. */
export function ChartTooltip({ title, rows, total, hint, className }: ChartTooltipProps) {
  return (
    <div role="presentation" className={cn("pointer-events-none max-w-64 min-w-36 rounded-lg bg-surface-raised px-3 py-2 text-xs shadow-lg ring-1 ring-border", className)}>
      <p className="font-semibold text-slate-900">{title}</p>
      <ul className="mt-1.5 space-y-1">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: toneColour(row.tone) }} />
            <span className="min-w-0 flex-1 truncate text-slate-700">{row.name}</span>
            <span className="shrink-0 font-semibold text-slate-900 tabular-nums">{row.value}</span>
          </li>
        ))}
      </ul>
      {total ? (
        <p className="mt-1.5 flex items-center justify-between gap-3 border-t border-border pt-1.5">
          <span className="text-slate-700">{total.label}</span>
          <span className="font-semibold text-slate-900 tabular-nums">{total.value}</span>
        </p>
      ) : null}
      {hint ? (
        <p className="mt-1.5 flex items-center gap-1 text-slate-500">
          <MousePointerClick size={12} aria-hidden="true" className="shrink-0" />
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Turns a model builder into the `content` of a Recharts `<Tooltip>`: nothing while inactive, a `ChartTooltip` otherwise. */
export function rechartsTooltip(build: (datum: unknown) => ChartTooltipProps | null) {
  return function renderTooltip(props: TooltipContentProps): ReactNode {
    if (!props.active || !props.payload?.length) return null;
    const model = build(props.payload[0]?.payload);
    return model ? <ChartTooltip {...model} /> : null;
  };
}
