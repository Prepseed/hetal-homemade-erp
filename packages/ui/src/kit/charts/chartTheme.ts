// How a Recharts-backed chart is dressed: text, grid and surface colours as theme variables. No React, no recharts import.
import { formatNumber } from "../../lib/format";

/** Axis tick text: 11 px, the app's secondary-text grey. */
export const AXIS_TICK = { fill: "var(--color-slate-500)", fontSize: 11 } as const;
/** Gridlines are hairlines. */
export const GRID_STROKE = "var(--color-slate-200)";
/** The zero baseline. */
export const AXIS_STROKE = "var(--color-slate-300)";
/** The card surface: the 2 px ring of a marker, the 2 px gap between touching fills. */
export const SURFACE = "var(--color-surface)";
/** Text drawn inside a chart (value labels) in the primary text grey. */
export const LABEL_FILL = "var(--color-slate-700)";
/** Hover cursor behind a column band / line crosshair. */
export const CURSOR_BAND = { fill: "var(--color-slate-100)", fillOpacity: 0.7 } as const;
export const CURSOR_LINE = { stroke: "var(--color-slate-400)", strokeWidth: 1 } as const;

/** Stroke width of a line series. */
export const LINE_WIDTH = 2;
/** Default plot height of a time series. */
export const TREND_HEIGHT = 168;

export const formatCount = (value: number): string => formatNumber(value);

/** A compact tick label: whole under 10,000, "12K" / "1.2L" above (Indian compact notation). */
export function compactTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) < 10_000) return String(Math.round(value * 100) / 100);
  return new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

/** Pixel width of a value axis whose widest tick label is formatted like `format(max)`: measured from the data, because "auto" clips. */
export function valueAxisWidth(max: number, format: (value: number) => string = compactTick): number {
  const widest = format(Math.ceil(Math.max(1, max) * 1.25)).length;
  return Math.max(30, Math.ceil(widest * 6.6) + 14);
}
