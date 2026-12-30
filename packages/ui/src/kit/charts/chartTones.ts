// The colour of a chart mark, by role. The values are the `--chart-*` variables of theme/tokens.css, so a chart never names a hex.
//
//  - CATEGORICAL ("primary", "series-2" ... "series-5"): identity. A single series is always "primary" (Hetal orange, deepened so it
//    reads on white). With several series, each ENTITY keeps its own slot. A sixth category folds into "neutral" ("Other").
//  - "neutral" is also "context": de-emphasised marks.

export type ChartTone = "primary" | "series-2" | "series-3" | "series-4" | "series-5" | "neutral";

const TONE_COLOUR: Record<ChartTone, string> = {
  primary: "var(--chart-1)",
  "series-2": "var(--chart-2)",
  "series-3": "var(--chart-3)",
  "series-4": "var(--chart-4)",
  "series-5": "var(--chart-5)",
  neutral: "var(--chart-neutral)",
};

/** Slots in their fixed order, for assigning a colour to the n-th entity of a categorical chart. */
export const CHART_SERIES: readonly ChartTone[] = ["primary", "series-2", "series-3", "series-4", "series-5"];

/** The CSS colour (a `var(--chart-...)`) of a tone. */
export function toneColour(tone: ChartTone | undefined): string {
  return TONE_COLOUR[tone ?? "primary"];
}

/** The tone of the n-th category (0-based): slots 1 to 5, then "neutral" for the tail. */
export function seriesTone(index: number): ChartTone {
  return CHART_SERIES[index] ?? "neutral";
}
