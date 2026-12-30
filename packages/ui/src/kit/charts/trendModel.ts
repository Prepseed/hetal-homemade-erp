// The pure half of TrendChart: turns the public props into the flat rows Recharts draws. No React, no recharts import.
import { seriesTone, type ChartTone } from "./chartTones";
import type { TrendPoint, TrendSeries } from "./TrendChart";

export interface ResolvedSeries {
  /** The public key ("value", or `TrendSeries.key`). */
  key: string;
  /** The key on a row ("s0", "s1", ...). */
  dataKey: string;
  label: string;
  tone: ChartTone;
  mark?: "line";
}

export interface TrendRow {
  key: string;
  label: string;
  readout: string;
  /** Sum of every series: what a stacked column adds up to. */
  total: number;
  /** The value printed on this column or point, when it gets one. */
  tag?: string;
  [series: `s${number}`]: number;
}

/** The series to draw: the explicit `series`, or the single `value` of each point. Tones follow the position. */
export function resolveSeries(valueLabel: string, series?: readonly TrendSeries[]): ResolvedSeries[] {
  if (!series?.length) return [{ key: "value", dataKey: "s0", label: valueLabel, tone: "primary" }];
  return series.map((s, index) => ({ key: s.key, dataKey: `s${index}`, label: s.label, tone: s.tone ?? seriesTone(index), mark: s.mark }));
}

export function numberAt(row: TrendRow, dataKey: string): number {
  const value = (row as unknown as Record<string, unknown>)[dataKey];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export interface BuildRowsOptions {
  series: readonly ResolvedSeries[];
  labels: "all" | "peak" | "none";
  format: (value: number) => string;
}

/** One row per point, with the printed value where the point gets one: every point ("all") or only the highest ("peak"), so a long series is never a wall of numbers. */
export function buildRows(points: readonly TrendPoint[], { series, labels, format }: BuildRowsOptions): TrendRow[] {
  const rows = points.map((point) => {
    const row: TrendRow = { key: point.key, label: point.label, readout: point.readout ?? point.label, total: 0 };
    series.forEach((s, i) => {
      const value = point.values?.[s.key] ?? (s.key === "value" ? (point.value ?? 0) : 0);
      row[`s${i}`] = value;
      row.total += value;
    });
    return row;
  });
  if (labels === "none") return rows;

  const peak = rows.reduce((best, row, i) => (row.total > (rows[best]?.total ?? 0) ? i : best), 0);
  rows.forEach((row, i) => {
    if ((labels === "all" || i === peak) && row.total > 0) row.tag = format(row.total);
  });
  return rows;
}
