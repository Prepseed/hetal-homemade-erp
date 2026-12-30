import { useMemo } from "react";
import { cn } from "../../lib/cn";
import { formatNumber } from "../../lib/format";
import { niceTicks, safeMax } from "./chartScale";
import { ChartTooltip } from "./ChartTooltip";
import { toneColour, type ChartTone } from "./chartTones";
import { useRoving } from "./useRoving";

export interface ScatterPoint {
  key: string;
  label: string;
  x: number;
  y: number;
  tone?: ChartTone;
}

export interface ScatterPlotProps {
  points: readonly ScatterPoint[];
  /** What runs left to right ("Orders") and bottom to top ("Sales value"). */
  xLabel: string;
  yLabel: string;
  formatX?: (value: number) => string;
  formatY?: (value: number) => string;
  /** Short form for the value axis ("₹12 K"). */
  formatYShort?: (value: number) => string;
  /** Opens the record behind a point. */
  onSelect?: (point: ScatterPoint) => void;
  height?: number;
  /** States what the chart shows. */
  ariaLabel: string;
  emptyText?: string;
  className?: string;
}

/**
 * Two figures against each other, one dot per thing: who orders often and who spends a lot, what sells in numbers and what earns. Plain HTML
 * placed by percentage, so it fits any width. One Tab stop; arrows move from dot to dot, left to right. The highest dot is named.
 */
export function ScatterPlot({ points, xLabel, yLabel, formatX = (v) => formatNumber(v), formatY = (v) => formatNumber(v), formatYShort, onSelect, height = 260, ariaLabel, emptyText, className }: ScatterPlotProps) {
  const sorted = useMemo(() => [...points].sort((a, b) => a.x - b.x || a.y - b.y), [points]);
  const roving = useRoving(sorted, onSelect);
  if (!points.length) {
    return (
      <div className={cn("flex items-center justify-center rounded-lg bg-slate-50 px-4 text-center text-sm text-slate-600", className)} style={{ height }}>
        {emptyText ?? "No data in this period."}
      </div>
    );
  }

  const xTicks = niceTicks(safeMax(points.map((p) => p.x)), 4);
  const yTicks = niceTicks(safeMax(points.map((p) => p.y)), 4);
  const xMax = xTicks[xTicks.length - 1] || 1;
  const yMax = yTicks[yTicks.length - 1] || 1;
  const short = formatYShort ?? formatY;
  const axisWidth = Math.max(28, Math.ceil(Math.max(...yTicks.map((t) => short(t).length)) * 6.6) + 4);
  const top = sorted.reduce((best, p) => (p.y > best.y ? p : best), sorted[0]!);
  const { active } = roving;
  const at = (p: ScatterPoint) => ({ x: (p.x / xMax) * 100, y: (p.y / yMax) * 100 });

  return (
    <div className={cn("min-w-0", className)}>
      <p aria-hidden="true" className="mb-1 text-xs text-slate-600">
        ↑ {yLabel}
      </p>
      <div className="flex gap-2">
        <div aria-hidden="true" className="relative shrink-0" style={{ width: axisWidth, height }}>
          <div className="absolute inset-x-0 top-2 bottom-2">
            {yTicks.map((tick) => (
              <span key={tick} className="absolute right-0 translate-y-1/2 text-[11px] leading-none whitespace-nowrap text-slate-500" style={{ bottom: `${(tick / yMax) * 100}%` }}>
                {short(tick)}
              </span>
            ))}
          </div>
        </div>
        <div role="group" aria-label={`${ariaLabel}. Use the arrow keys to move between points.`} className="relative min-w-0 flex-1" style={{ height }} onPointerLeave={roving.clear}>
          <div className="absolute inset-x-2 top-2 bottom-2">
            {yTicks.map((tick) => (
              <span key={tick} aria-hidden="true" className={cn("pointer-events-none absolute -right-2 -left-2 border-t", tick === 0 ? "border-slate-300" : "border-slate-200")} style={{ bottom: `${(tick / yMax) * 100}%` }} />
            ))}
            {sorted.map((p, i) => (
              <button
                key={p.key}
                {...roving.mark(p, i, { x: 1, y: -1 })}
                aria-label={`${p.label}: ${xLabel} ${formatX(p.x)}, ${yLabel} ${formatY(p.y)}`}
                className={cn("group absolute grid size-6 -translate-x-1/2 translate-y-1/2 place-content-center rounded-full focus-visible:outline-2 focus-visible:outline-brand-600", !onSelect && "cursor-default")}
                style={{ left: `${at(p).x}%`, bottom: `${at(p).y}%` }}
              >
                <span aria-hidden="true" className={cn("block size-2.5 rounded-full ring-2 ring-surface transition-transform group-hover:scale-150", active?.key === p.key && "scale-150")} style={{ backgroundColor: toneColour(p.tone) }} />
              </button>
            ))}
            {!active && points.length > 2 ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute max-w-[45%] translate-y-1/2 truncate text-[11px] font-medium text-slate-700"
                style={at(top).x > 50 ? { right: `calc(${100 - at(top).x}% + 10px)`, bottom: `${at(top).y}%` } : { left: `calc(${at(top).x}% + 10px)`, bottom: `${at(top).y}%` }}
              >
                {top.label}
              </span>
            ) : null}
            {active ? (
              <div
                className="pointer-events-none absolute z-10"
                style={{
                  ...(at(active).x > 50 ? { right: `calc(${100 - at(active).x}% + 10px)` } : { left: `calc(${at(active).x}% + 10px)` }),
                  ...(at(active).y > 50 ? { top: `${100 - at(active).y}%` } : { bottom: `${at(active).y}%` }),
                }}
              >
                <ChartTooltip
                  title={active.label}
                  rows={[
                    { key: "y", name: yLabel, value: formatY(active.y), tone: active.tone },
                    { key: "x", name: xLabel, value: formatX(active.x), tone: active.tone },
                  ]}
                  hint={onSelect ? "Click to open" : undefined}
                  className="w-max"
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="relative mt-1 h-4" style={{ marginLeft: axisWidth + 16, marginRight: 8 }}>
        {xTicks.map((tick) => (
          <span key={tick} className="absolute -translate-x-1/2 text-[11px] text-slate-500" style={{ left: `${(tick / xMax) * 100}%` }}>
            {formatX(tick)}
          </span>
        ))}
      </div>
      <p aria-hidden="true" className="text-right text-xs text-slate-600">
        {xLabel} →
      </p>
    </div>
  );
}
