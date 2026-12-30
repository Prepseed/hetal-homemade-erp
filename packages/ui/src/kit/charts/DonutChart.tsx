import { useState } from "react";
import { cn } from "../../lib/cn";
import { formatNumber } from "../../lib/format";
import { ChartHit } from "./ChartHit";
import { percentOf } from "./chartScale";
import { seriesTone, toneColour, type ChartTone } from "./chartTones";

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  /** A second fact about the part, printed under its name ("12 payments"). */
  detail?: string;
  /** Give each thing its own slot, so it keeps its colour when the order or the period changes. */
  tone?: ChartTone;
}

export interface DonutChartProps {
  segments: readonly DonutSegment[];
  /** Writes a value with its unit. */
  formatValue?: (value: number) => string;
  /** Short form for the middle of the ring ("₹1.2 L"). Defaults to `formatValue`. */
  formatShort?: (value: number) => string;
  /** Under the total in the middle ("received"). */
  totalLabel?: string;
  /** States what is split. */
  ariaLabel: string;
  emptyText?: string;
  /** Makes each part a button (in the ring and in the list). */
  onSelect?: (segment: DonutSegment) => void;
  className?: string;
}

/** More slices than this cannot be told apart: the tail becomes "Other". */
const MAX_SLICES = 6;
const RADIUS = 40;
const AROUND = 2 * Math.PI * RADIUS;
/** The 2 px gap between parts, in the units of the 100 x 100 picture. */
const GAP = 1.2;

function folded(segments: readonly DonutSegment[]): DonutSegment[] {
  if (segments.length <= MAX_SLICES) return [...segments];
  const tail = segments.slice(MAX_SLICES - 1);
  return [...segments.slice(0, MAX_SLICES - 1), { key: "__other", label: `Other (${tail.length})`, value: tail.reduce((sum, s) => sum + s.value, 0), tone: "neutral" }];
}

/**
 * A ring for "how does one whole split", with the total in the middle and, beside it (under it when narrow), every part's name, value and share
 * as real text. The list is the data: nothing depends on telling two colours apart. Pointing at a part, or at its row, lifts it out.
 */
export function DonutChart({ segments, formatValue = (v) => formatNumber(v), formatShort, totalLabel, ariaLabel, emptyText, onSelect, className }: DonutChartProps) {
  const [active, setActive] = useState<string | null>(null);
  const parts = folded(segments).map((s, i) => ({ ...s, value: Math.max(0, s.value), tone: s.tone ?? seriesTone(i) }));
  const total = parts.reduce((sum, s) => sum + s.value, 0);
  if (total === 0) return <p className={cn("flex min-h-24 items-center justify-center rounded-lg bg-slate-50 px-4 text-center text-sm text-slate-600", className)}>{emptyText ?? "No data in this period."}</p>;

  const drawn = parts.filter((s) => s.value > 0);
  let run = 0;
  const arcs = drawn.map((s) => {
    const whole = (s.value / total) * AROUND;
    const arc = { ...s, start: run, length: Math.max(0.6, whole - (drawn.length > 1 ? GAP : 0)) };
    run += whole;
    return arc;
  });
  const lifted = parts.find((s) => s.key === active);
  const middle = formatShort ?? formatValue;

  return (
    <div className={cn("flex min-w-0 flex-wrap items-center justify-center gap-x-4 gap-y-2", className)}>
      <div className="relative size-28 shrink-0">
        <svg viewBox="0 0 100 100" className="size-full" role="img" aria-label={`${ariaLabel}: ${parts.map((s) => `${s.label} ${formatValue(s.value)}, ${percentOf(s.value, total)}%`).join("; ")}`}>
          <g transform="rotate(-90 50 50)">
            {arcs.map((arc) => (
              <circle
                key={arc.key}
                cx="50"
                cy="50"
                r={RADIUS}
                fill="none"
                strokeWidth={active === arc.key ? 17 : 13}
                strokeDasharray={`${arc.length} ${AROUND - arc.length}`}
                strokeDashoffset={-arc.start}
                style={{ stroke: toneColour(arc.tone) }}
                className={cn("transition-[stroke-width,opacity] duration-(--motion-base)", active && active !== arc.key && "opacity-40", onSelect && "cursor-pointer")}
                onPointerEnter={() => setActive(arc.key)}
                onPointerLeave={() => setActive(null)}
                onClick={onSelect && arc.key !== "__other" ? () => onSelect(arc) : undefined}
              />
            ))}
          </g>
        </svg>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-content-center px-6 text-center">
          <span className="text-lg leading-6 font-semibold tracking-tight text-ink tabular-nums">{lifted ? `${percentOf(lifted.value, total)}%` : middle(total)}</span>
          <span className="mx-auto max-w-20 truncate text-[11px] leading-4 text-slate-500">{lifted ? lifted.label : (totalLabel ?? "total")}</span>
        </div>
      </div>
      <ul aria-label={ariaLabel} className="min-w-[min(12rem,100%)] flex-1 space-y-0.5">
        {parts.map((s) => (
          <li key={s.key} onPointerEnter={() => setActive(s.key)} onPointerLeave={() => setActive(null)}>
            <ChartHit
              layout="row"
              onSelect={onSelect && s.key !== "__other" ? () => onSelect(s) : undefined}
              ariaLabel={`${s.label}: ${formatValue(s.value)}, ${percentOf(s.value, total)}% of the total${s.detail ? `, ${s.detail}` : ""}`}
              className="gap-2 px-2 py-0.5 text-sm"
            >
              <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: toneColour(s.tone) }} />
              <span className="min-w-0 flex-1 truncate text-slate-800" title={s.detail ? `${s.label}, ${s.detail}` : s.label}>
                {s.label}
                {s.detail ? <span className="ml-1.5 text-xs text-slate-500">{s.detail}</span> : null}
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="font-semibold text-slate-900">{formatValue(s.value)}</span>
                <span className="ml-1.5 text-xs text-slate-500">{percentOf(s.value, total)}%</span>
              </span>
            </ChartHit>
          </li>
        ))}
      </ul>
    </div>
  );
}
