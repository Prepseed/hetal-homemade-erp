import { cn } from "../../lib/cn";
import { safeMax } from "./chartScale";
import { toneColour, type ChartTone } from "./chartTones";

export interface SparklineProps {
  /** Oldest first. Two or more numbers; fewer draws nothing. */
  values: readonly number[];
  /** States what the trend is in words ("Applications per week, last 8 weeks: 4, 6, 5, 9"). Required: the picture alone says nothing to a screen reader. */
  label: string;
  tone?: ChartTone;
  className?: string;
}

const WIDTH = 100;
const HEIGHT = 28;
const PAD_X = 4;
const PAD_Y = 4;

/**
 * A tiny trend line for inside a `StatTile` (`spark` prop) or beside a figure: no axes, no gridlines, a 2 px line from a zero baseline and a dot on the latest
 * value. It stretches to the width of its container (it is a picture, not a reading: the exact figures belong in the number beside it) and carries a text
 * alternative. The line is SVG with a constant stroke width; the dot is a plain element, so it stays round however wide the tile is. Server-component compatible.
 */
export function Sparkline({ values, label, tone = "primary", className }: SparklineProps) {
  if (values.length < 2) return null;
  const max = safeMax(values) || 1;
  const stepX = (WIDTH - PAD_X * 2) / (values.length - 1);
  const coords = values.map((value, index) => ({ x: PAD_X + index * stepX, y: HEIGHT - PAD_Y - (Math.max(0, value) / max) * (HEIGHT - PAD_Y * 2) }));
  const last = coords[coords.length - 1];
  if (!last) return null;
  const colour = toneColour(tone);

  return (
    <span role="img" aria-label={label} className={cn("relative block h-7 w-full", className)}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true" focusable="false" className="block size-full overflow-visible">
        <polyline points={coords.map((point) => `${point.x},${point.y}`).join(" ")} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" style={{ stroke: colour }} />
      </svg>
      <span
        aria-hidden="true"
        className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface"
        style={{ left: `${(last.x / WIDTH) * 100}%`, top: `${(last.y / HEIGHT) * 100}%`, backgroundColor: colour }}
      />
    </span>
  );
}
