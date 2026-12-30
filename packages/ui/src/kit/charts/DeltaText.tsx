import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";
import { cn } from "../../lib/cn";
import type { ChartDelta, DeltaTone } from "./chartDelta";

const TONE_CLASS: Record<DeltaTone, string> = {
  good: "text-status-success-fg",
  bad: "text-status-error-fg",
  neutral: "text-slate-600",
};

const ICON = { up: ArrowUp, down: ArrowDown, flat: ArrowRight } as const;

export interface DeltaTextProps {
  delta: ChartDelta;
  /** What it is compared with ("last month", "the previous 4 weeks"): "up 12% vs last month". */
  versus?: string;
  /** Show the signed figure ("+12%") instead of the words. The words are always in the accessible name. */
  compact?: boolean;
  className?: string;
}

/**
 * A change against a previous period: an arrow AND words ("up 12% vs last month"), coloured by what the change means (green good, red bad, grey neutral).
 * Never colour alone: the arrow gives the direction, the words give the size, the tone is the third carrier. Server-component compatible.
 */
export function DeltaText({ delta, versus, compact = false, className }: DeltaTextProps) {
  const Icon = ICON[delta.direction];
  const spoken = versus ? `${delta.words} vs ${versus}` : delta.words;
  return (
    <span className={cn("inline-flex items-center gap-1 font-medium tabular-nums", TONE_CLASS[delta.tone], className)}>
      <Icon size={13} aria-hidden="true" className="shrink-0" />
      <span aria-hidden={compact || undefined}>{spoken}</span>
      {compact ? (
        <>
          <span aria-hidden="true">{delta.short}</span>
          <span className="sr-only">{spoken}</span>
        </>
      ) : null}
    </span>
  );
}
