// Pure helpers for the chart kit. No React, no DOM.

/** The largest finite, non-negative value of the list; 0 for an empty list. Never NaN or negative. */
export function safeMax(values: readonly (number | null | undefined)[]): number {
  let max = 0;
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && value > max) max = value;
  }
  return max;
}

/**
 * Axis ticks from zero at round steps (1, 2, 2.5 or 5 times a power of ten), the last one at or above `max`. The step never goes
 * below 1: `niceTicks(47)` is 0, 20, 40, 60.
 */
export function niceTicks(max: number, gridlines = 3): number[] {
  const raw = Math.max(1, max) / gridlines;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, magnitude * ([1, 2, 2.5, 5, 10].find((s) => s * magnitude >= raw) ?? 10));
  return Array.from({ length: Math.ceil(Math.max(1, max) / step) + 1 }, (_, i) => i * step);
}

/** `part` as a whole-number share of `whole`, 0 to 100. 0 when `whole` is 0. */
export function percentOf(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.round((part / whole) * 100);
}

/** Width of a bar as a CSS percentage against `max`; a positive value always gets at least `minPercent` so a small count is not invisible. */
export function barPercent(value: number, max: number, minPercent = 1.5): number {
  if (!Number.isFinite(value) || value <= 0 || max <= 0) return 0;
  return Math.min(100, Math.max(minPercent, (value / max) * 100));
}
