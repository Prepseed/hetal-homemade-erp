import { useMemo, useState } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "../../lib/cn";
import { AXIS_STROKE, AXIS_TICK, CURSOR_BAND, CURSOR_LINE, GRID_STROKE, LABEL_FILL, LINE_WIDTH, SURFACE, TREND_HEIGHT, compactTick, formatCount, valueAxisWidth } from "./chartTheme";
import { niceTicks } from "./chartScale";
import { toneColour } from "./chartTones";
import { ChartLegend } from "./ChartLegend";
import { rechartsTooltip } from "./ChartTooltip";
import type { TrendChartProps } from "./TrendChart";
import { buildRows, numberAt, resolveSeries, type ResolvedSeries, type TrendRow } from "./trendModel";
import { CHART_ANIMATION_MS, useChartReducedMotion } from "./useChartMotion";
import { useChartSelect } from "./useChartSelect";

const MARKER = 4;
const FOCUS_RING = "[&_svg]:rounded-lg [&_svg:focus-visible]:outline-2 [&_svg:focus-visible]:outline-offset-2 [&_svg:focus-visible]:outline-brand-600";
const TAG = { fill: LABEL_FILL, fontSize: 11, fontWeight: 600 } as const;

export function TrendChartImpl(props: TrendChartProps) {
  const { kind = "columns", valueLabel, series: seriesProp, average = false, labels = "none", onSelect, className } = props;
  const height = props.height ?? TREND_HEIGHT;
  const format = props.formatValue ?? formatCount;
  const short = props.formatShort ?? format;
  const reduced = useChartReducedMotion();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());

  const all = useMemo(() => resolveSeries(valueLabel, seriesProp), [valueLabel, seriesProp]);
  const visible = useMemo(() => all.filter((s) => !hidden.has(s.key)), [all, hidden]);
  const stacked = kind === "stacked-columns";
  const area = kind === "area";
  // A sum over series that stand side by side means nothing, so values are printed only where a period has one figure.
  const tags = stacked || all.length === 1 ? labels : "none";
  const rows = useMemo(() => buildRows(props.points, { series: visible, labels: tags, format: short }), [props.points, visible, tags, short]);
  const points = useMemo(() => new Map(props.points.map((p) => [p.key, p])), [props.points]);
  const isLine = (series: ResolvedSeries) => !area && (kind === "lines" || series.mark === "line");
  const columns = area ? [] : visible.filter((s) => !isLine(s));
  const lines = visible.filter(isLine);

  const tooltip = useMemo(
    () =>
      rechartsTooltip((datum) => {
        const row = datum as TrendRow | undefined;
        if (!row) return null;
        return {
          title: row.readout,
          rows: visible.map((s) => ({ key: s.key, name: s.label, tone: s.tone, value: format(numberAt(row, s.dataKey)) })),
          total: stacked && visible.length > 1 ? { label: "Total", value: format(row.total) } : undefined,
          hint: onSelect ? "Click to open" : undefined,
        };
      }),
    [visible, format, stacked, onSelect],
  );

  const select = useChartSelect<TrendRow>({
    items: rows,
    onSelect: onSelect
      ? (row) => {
          const point = points.get(row.key);
          if (point) onSelect(point);
        }
      : undefined,
    describe: (row) => `${row.readout}: ${visible.map((s) => `${format(numberAt(row, s.dataKey))} ${all.length > 1 ? s.label.toLowerCase() : ""}`.trim()).join(", ")}`,
    openLabel: (row) => {
      const point = points.get(row.key);
      return point && props.selectLabel ? props.selectLabel(point) : "Open these records";
    },
  });

  if (!props.points.some((p) => (p.value ?? 0) > 0 || Object.values(p.values ?? {}).some((v) => v > 0))) {
    return (
      <div className={cn("flex items-center justify-center rounded-lg bg-slate-50 px-4 text-center text-sm text-slate-600", className)} style={{ height }}>
        {props.emptyText ?? "No data in this period."}
      </div>
    );
  }

  const toggle = (key: string) =>
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      // The last visible series stays.
      else if (all.some((s) => s.key !== key && !next.has(s.key))) next.add(key);
      return next;
    });

  const max = Math.max(0, ...rows.map((r) => Math.max(stacked ? columns.reduce((sum, s) => sum + numberAt(r, s.dataKey), 0) : 0, ...visible.map((s) => numberAt(r, s.dataKey)))));
  const mean = average && all.length === 1 && rows.length ? rows.reduce((sum, r) => sum + r.total, 0) / rows.length : 0;
  const tagged = tags !== "none";
  const ticks = niceTicks(Math.max(max, mean));

  return (
    <div className={cn("min-w-0", className)} {...select.wrapperProps}>
      {all.length > 1 ? <ChartLegend items={kind === "lines" ? all.map((s) => ({ ...s, mark: "line" as const })) : all} hiddenKeys={hidden} onToggle={toggle} /> : null}
      {/* Written outside the plot: a label on the line itself runs into the data wherever the two cross. */}
      {mean > 0 ? (
        <p className="mb-1 flex items-center gap-2 text-xs text-slate-600">
          <span aria-hidden="true" className="inline-block w-5 border-t-2 border-dashed border-slate-500" />
          Average {short(Math.round(mean))}
        </p>
      ) : null}
      <div className={cn("w-full", FOCUS_RING, onSelect && "cursor-pointer")}>
        <ResponsiveContainer width="100%" height={height} initialDimension={{ width: 320, height }}>
          <ComposedChart
            data={rows}
            margin={{ top: tagged ? 18 : 8, right: area && tagged ? 28 : 8, bottom: 0, left: 0 }}
            barCategoryGap="20%"
            onClick={select.onChartClick}
            role="img"
            aria-label={props.ariaLabel}
            tabIndex={0}
          >
            <CartesianGrid vertical={false} stroke={GRID_STROKE} />
            <XAxis dataKey="key" tickFormatter={(key) => points.get(String(key))?.label ?? String(key)} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: AXIS_STROKE }} interval="preserveEnd" minTickGap={10} tickMargin={6} padding={columns.length || area ? undefined : { left: 8, right: 8 }} />
            <YAxis width={valueAxisWidth(max, props.formatShort ?? compactTick)} tick={AXIS_TICK} tickLine={false} axisLine={false} ticks={ticks} domain={[0, ticks[ticks.length - 1] ?? 1]} tickFormatter={props.formatShort ?? compactTick} />
            <Tooltip content={tooltip} cursor={columns.length ? CURSOR_BAND : CURSOR_LINE} isAnimationActive={false} wrapperStyle={{ zIndex: 20, outline: "none" }} />
            {area
              ? visible.map((series) => (
                  <Area
                    key={series.key}
                    dataKey={series.dataKey}
                    type="linear"
                    stroke={toneColour(series.tone)}
                    strokeWidth={LINE_WIDTH}
                    fill={toneColour(series.tone)}
                    fillOpacity={0.12}
                    dot={rows.length <= 14 ? { r: MARKER, fill: toneColour(series.tone), stroke: SURFACE, strokeWidth: 2 } : false}
                    activeDot={{ r: MARKER, fill: toneColour(series.tone), stroke: SURFACE, strokeWidth: 2 }}
                    isAnimationActive={!reduced}
                    animationDuration={CHART_ANIMATION_MS}
                  >
                    {tagged ? <LabelList dataKey="tag" position="top" offset={8} {...TAG} /> : null}
                  </Area>
                ))
              : null}
            {columns.map((series, i) => (
              <Bar
                key={series.key}
                dataKey={series.dataKey}
                fill={toneColour(series.tone)}
                radius={!stacked || i === columns.length - 1 ? [4, 4, 0, 0] : 0}
                maxBarSize={24}
                stackId={stacked ? "total" : undefined}
                stroke={stacked ? SURFACE : "none"}
                strokeWidth={stacked ? 1 : 0}
                isAnimationActive={!reduced}
                animationDuration={CHART_ANIMATION_MS}
              />
            ))}
            {lines.map((series) => (
              <Line
                key={series.key}
                dataKey={series.dataKey}
                type="linear"
                stroke={toneColour(series.tone)}
                strokeWidth={LINE_WIDTH}
                dot={rows.length <= 14 ? { r: MARKER, fill: toneColour(series.tone), stroke: SURFACE, strokeWidth: 2 } : false}
                activeDot={{ r: MARKER, fill: toneColour(series.tone), stroke: SURFACE, strokeWidth: 2 }}
                isAnimationActive={!reduced}
                animationDuration={CHART_ANIMATION_MS}
              />
            ))}
            {/* Column totals sit on an invisible line, so a stacked column is labelled once even when its top part is zero. */}
            {tagged && !area ? (
              <Line dataKey="total" stroke="none" dot={false} activeDot={false} isAnimationActive={false}>
                <LabelList dataKey="tag" position="top" offset={6} {...TAG} />
              </Line>
            ) : null}
            {mean > 0 ? <ReferenceLine y={mean} stroke="var(--color-slate-500)" strokeDasharray="6 4" strokeWidth={1.5} /> : null}
            {select.probe}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {select.readout}
    </div>
  );
}
