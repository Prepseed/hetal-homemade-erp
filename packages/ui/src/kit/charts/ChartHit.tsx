import type { ReactNode } from "react";
import Link from "../link";
import { cn } from "../../lib/cn";

export interface ChartHitProps {
  /** Goes to an address: a real `<a>` (opens in a new tab, shows its address, works without script). */
  href?: string;
  /** Acts in place (a filter, a dialog): a real `<button>`. Ignored when `href` is set. */
  onSelect?: () => void;
  /** This row is the active filter: highlighted, and announced (`aria-current` on a link, `aria-pressed` on a button). */
  selected?: boolean;
  /** Spoken name of the whole row (links and buttons only; a plain row is read as its text). Leave it out when the visible text already reads well. */
  ariaLabel?: string;
  /** Tooltip (the full text of a truncated label). */
  title?: string;
  /** How the row lays its content out: "block" (default, full width, stacked content), "row" (full width, one flex line, vertically centred) or "chip" (inline, one flex line). */
  layout?: "block" | "row" | "chip";
  className?: string;
  children: ReactNode;
}

const BASE = "min-w-0 rounded-lg text-left";
const LAYOUT = { block: "block w-full", row: "flex w-full items-center", chip: "inline-flex items-center" } as const;
const INTERACTIVE =
  "cursor-pointer transition-colors duration-(--motion-fast) hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 focus-visible:outline-none";
const SELECTED = "bg-brand-50 ring-1 ring-brand-200";

/**
 * The hit area of one chart row, one legend entry or one funnel stage: a real link or a real button around the WHOLE row (so the target is the row's height,
 * not the thin bar inside it), with a visible brand focus ring. Without `href` or `onSelect` it is a plain `<div>`. Internal to the chart kit.
 */
export function ChartHit({ href, onSelect, selected = false, ariaLabel, title, layout = "block", className, children }: ChartHitProps) {
  const base = cn(BASE, LAYOUT[layout]);
  if (href) {
    return (
      <Link href={href} aria-label={ariaLabel} aria-current={selected ? "true" : undefined} title={title} className={cn(base, INTERACTIVE, selected && SELECTED, className)}>
        {children}
      </Link>
    );
  }
  if (onSelect) {
    return (
      <button type="button" onClick={onSelect} aria-label={ariaLabel} aria-pressed={selected} title={title} className={cn(base, INTERACTIVE, selected && SELECTED, className)}>
        {children}
      </button>
    );
  }
  return (
    <div title={title} className={cn(base, selected && SELECTED, className)}>
      {children}
    </div>
  );
}
