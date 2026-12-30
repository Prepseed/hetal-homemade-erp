// Change against a previous period, stated twice: as a signed figure ("+12%") and in words ("up 12%"), with a tone by what the change MEANS (more hires is
// good, more waiting time is bad, a head count is neither). Pure: usable from a server module and from the tooltip and `StatTile` alike.

/** Which direction is good news: "up" (hires, response rate), "down" (time to hire, waiting), "none" (a count that is neither good nor bad). */
export type DeltaGoodWhen = "up" | "down" | "none";
export type DeltaTone = "good" | "bad" | "neutral";
export type DeltaDirection = "up" | "down" | "flat";

export interface ChartDelta {
  direction: DeltaDirection;
  /** The signed whole percentage, or null when the previous figure is 0 (there is no base to take a percentage of). */
  percent: number | null;
  /** current - previous. */
  change: number;
  tone: DeltaTone;
  /** "+12%", or "+3" when there is no percentage. A real minus sign (U+2212) for decreases. */
  short: string;
  /** "up 12%", "down 4%", "up 3 from 0", "no change": for the eyes and the ear. */
  words: string;
}

export interface DescribeDeltaOptions {
  goodWhen?: DeltaGoodWhen;
  /** Decimals of the percentage. Defaults to 0. */
  digits?: number;
  /** Formats an absolute change when there is no percentage ("up 3 from 0"). Defaults to `String`. */
  formatChange?: (change: number) => string;
}

const MINUS = "−";

function toneFor(direction: DeltaDirection, goodWhen: DeltaGoodWhen): DeltaTone {
  if (direction === "flat" || goodWhen === "none") return "neutral";
  return direction === goodWhen ? "good" : "bad";
}

/**
 * The change from `previous` to `current`, or null when either is missing (no comparison to draw). A drop to or from 0 has no percentage: it reads "up 3 from 0".
 *
 * ```ts
 * describeDelta(14, 12, { goodWhen: "up" })  // { direction: "up", percent: 17, tone: "good", short: "+17%", words: "up 17%", change: 2 }
 * ```
 */
export function describeDelta(current: number | null | undefined, previous: number | null | undefined, options: DescribeDeltaOptions = {}): ChartDelta | null {
  if (typeof current !== "number" || typeof previous !== "number" || !Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const { goodWhen = "none", digits = 0, formatChange = String } = options;
  const change = current - previous;
  const factor = 10 ** digits;
  const percent = previous === 0 ? null : Math.round(((current - previous) / Math.abs(previous)) * 100 * factor) / factor;
  const flat = change === 0 || percent === 0;
  const direction: DeltaDirection = flat ? "flat" : change > 0 ? "up" : "down";
  const tone = toneFor(direction, goodWhen);
  if (direction === "flat") return { direction, percent: percent === null ? null : 0, change, tone, short: "0%", words: "no change" };
  const sign = direction === "up" ? "+" : MINUS;
  const size = Math.abs(change);
  if (percent === null) return { direction, percent, change, tone, short: `${sign}${formatChange(size)}`, words: `${direction} ${formatChange(size)} from 0` };
  const absolute = Math.abs(percent);
  return { direction, percent, change, tone, short: `${sign}${absolute}%`, words: `${direction} ${absolute}%` };
}
