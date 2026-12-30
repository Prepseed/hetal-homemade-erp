import { Suspense, lazy } from "react";
import { Skeleton } from "../Skeleton";
import { TREND_HEIGHT } from "./chartTheme";
import type { ChartTone } from "./chartTones";

export interface TrendPoint {
  /** Stable id of the period ("2026-12-08"). */
  key: string;
  /** Short x-axis text ("8 Dec"). The full wording goes in `readout`. */
  label: string;
  /** The single series. Leave out when the chart is given `series`. */
  value?: number;
  /** The full wording of the period, for the tooltip and the readout ("Week of 8 Dec 2026"). */
  readout?: string;
  /** Values by `TrendSeries.key`, when the chart is given `series`. A missing key counts as 0. */
  values?: Readonly<Record<string, number>>;
}

export type TrendKind = "columns" | "stacked-columns" | "area" | "lines";

export interface TrendSeries {
  key: string;
  label: string;
  /** Defaults to the n-th categorical colour. */
  tone?: ChartTone;
  /** Draws this one series as a line over the columns of the others ("money received" over "sales"). Same axis, same unit. */
  mark?: "line";
}

export interface TrendChartProps {
  /** Oldest first (or in the categories' natural order), with zeros included. */
  points: readonly TrendPoint[];
  kind?: TrendKind;
  /** What `value` counts ("Sales value"). */
  valueLabel: string;
  /** Several series on the SAME value axis (a second unit gets its own chart). */
  series?: readonly TrendSeries[];
  /** A dashed line at the mean, its figure written above the plot. */
  average?: boolean;
  /** Values printed on the marks: every one, or only the highest. */
  labels?: "all" | "peak" | "none";
  formatValue?: (value: number) => string;
  /** Short form for the value axis and the printed labels ("₹12 K"). Defaults to `formatValue` for labels. */
  formatShort?: (value: number) => string;
  /** Opens the records behind a period: click, or arrow keys then Enter. */
  onSelect?: (point: TrendPoint) => void;
  /** Text of the open button under the chart ("Open 8 Dec in the order book"). */
  selectLabel?: (point: TrendPoint) => string;
  height?: number;
  /** States what the chart shows. */
  ariaLabel: string;
  emptyText?: string;
  className?: string;
}

// The library is loaded on demand: the page paints first, the chart follows in a skeleton of the same height.
const TrendChartImpl = lazy(() => import("./TrendChartImpl").then((module) => ({ default: module.TrendChartImpl })));

/**
 * A time series (or ordered categories) on one value axis: area, columns, stacked columns, lines, or columns with a line over them, with a
 * tooltip, printed values, an average line and a legend that hides and shows each series. Every mark can open its records.
 * Printed values and the average need one figure per period: they are left out when several series stand side by side.
 */
export function TrendChart(props: TrendChartProps) {
  return (
    <Suspense fallback={<Skeleton className="w-full" style={{ height: props.height ?? TREND_HEIGHT }} />}>
      <TrendChartImpl {...props} />
    </Suspense>
  );
}
