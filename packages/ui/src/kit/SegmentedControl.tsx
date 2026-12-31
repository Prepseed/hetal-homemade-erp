"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { formatNumber } from "../lib/format";

export interface SegmentOption<V extends string = string> {
  value: V;
  label: ReactNode;
  /** Leading glyph, as an element (`<List size={16} />`). */
  icon?: ReactNode;
  /** Small count after the label. */
  count?: number;
  disabled?: boolean;
  /** Accessible name when `label` is not text (an icon-only segment). */
  ariaLabel?: string;
}

export interface SegmentedControlProps<V extends string = string> {
  /** Accessible name of the group, e.g. "View". Required: the segments alone do not say what they choose. */
  label: string;
  /** 2 to 5 segments. More than that is a `Select`. */
  options: readonly SegmentOption<V>[];
  value: V;
  /** Called with the NEXT value (not an event). */
  onChange: (value: V) => void;
  /** "sm" is 32 px tall, "md" (default) 36 px; both grow to 44 px on a touch screen. */
  size?: "sm" | "md";
  /** Stretches to the width of its container and shares it between the segments. */
  fullWidth?: boolean;
  /** Goes onto a second line when the segments do not fit, rather than scrolling. */
  wrap?: boolean;
  /** Form field name for a plain `<form>` post. Defaults to a generated one, unique per control. */
  name?: string;
  disabled?: boolean;
  className?: string;
}

const SIZES = {
  sm: "min-h-7 px-2.5 py-1 text-xs",
  md: "min-h-8 px-3 py-1.5 text-sm",
} as const;

/**
 * A compact choice between 2-5 values or views: "List | Calendar", "Month | Year", "All | Mine". A `role="radiogroup"` of real (visually hidden) radio
 * inputs sharing one `name`, so Tab enters the control once and the arrow keys move AND choose (roving focus, wrapping) with no script. The chosen
 * segment is a raised white chip on a quiet track, so it reads without colour; the chip is ONE element that glides to the next choice (transform only).
 * Until it has been measured the chosen segment draws the same chip itself. Focus shows a 2 px brand ring on the segment. Each segment is at least 44 px
 * tall on a touch screen.
 *
 * Use it for a VALUE or a mode of one view. When each choice swaps a whole panel of content with its own heading, use `Tabs` (it has the tab / tabpanel
 * semantics for that); for a question with explanations, `RadioGroup`.
 */
export function SegmentedControl<V extends string = string>({ label, options, value, onChange, size = "md", fullWidth = false, wrap = false, name, disabled = false, className }: SegmentedControlProps<V>) {
  const autoId = useId();
  const groupName = name ?? `${autoId}-segments`;
  const track = useRef<HTMLDivElement>(null);
  // Where the chosen segment is. Null until measured (server render, first paint, a hidden control): the segment then draws its own chip.
  const [chip, setChip] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  // No glide on the first placement: the chip appears where it belongs.
  const [glide, setGlide] = useState(false);

  useLayoutEffect(() => {
    const root = track.current;
    const chosen = root?.querySelector("input:checked")?.parentElement;
    if (!root || !chosen) {
      setChip(null);
      return;
    }
    const measure = () => {
      const next = { x: chosen.offsetLeft, y: chosen.offsetTop, w: chosen.offsetWidth, h: chosen.offsetHeight };
      if (!next.w) return setChip(null);
      setChip((prev) => (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next));
    };
    measure();
    const frame = requestAnimationFrame(() => setGlide(true));
    // Where it does not fit, the track scrolls: keep the chosen segment in it (the page itself never moves).
    if (chosen.offsetLeft < root.scrollLeft) root.scrollLeft = chosen.offsetLeft;
    else if (chosen.offsetLeft + chosen.offsetWidth > root.scrollLeft + root.clientWidth) root.scrollLeft = chosen.offsetLeft + chosen.offsetWidth - root.clientWidth;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(root);
    observer?.observe(chosen);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [value, options]);

  return (
    <div
      ref={track}
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn("relative max-w-full min-w-0 gap-0.5 rounded-control bg-slate-200/60 p-0.5", wrap ? "flex-wrap" : "overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]", fullWidth ? "flex w-full" : "inline-flex", className)}
    >
      {chip ? (
        <span
          aria-hidden="true"
          className={cn("pointer-events-none absolute top-0 left-0 rounded-[calc(var(--radius-control)-0.125rem)] bg-surface shadow-sm ring-1 ring-border", glide && "transition-transform duration-(--motion-base) ease-(--ease-emphasized)")}
          style={{ width: chip.w, height: chip.h, transform: `translate(${chip.x}px, ${chip.y}px)` }}
        />
      ) : null}
      {options.map((option) => (
        <label key={option.value} className={cn("relative flex shrink-0", fullWidth && "min-w-fit flex-1", disabled || option.disabled ? "cursor-not-allowed" : "cursor-pointer")}>
          <input
            type="radio"
            className="peer sr-only"
            name={groupName}
            value={option.value}
            checked={value === option.value}
            disabled={disabled || option.disabled}
            aria-label={option.ariaLabel}
            onChange={() => onChange(option.value)}
          />
          <span
            className={cn(
              "flex w-full items-center justify-center gap-1.5 rounded-[calc(var(--radius-control)-0.125rem)] font-medium whitespace-nowrap text-slate-600 transition-[background-color,color,box-shadow] duration-(--motion-fast) ease-(--ease-standard) pointer-coarse:min-h-10",
              SIZES[size],
              "peer-checked:text-ink",
              !chip && "peer-checked:bg-surface peer-checked:shadow-sm peer-checked:ring-1 peer-checked:ring-border",
              // Drawn inside the segment: the scrolling track would clip a ring outside it.
              "hover:text-slate-900 peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-brand-600 peer-disabled:text-slate-400",
              "[&>svg]:shrink-0",
            )}
          >
            {option.icon}
            {option.label}
            {typeof option.count === "number" ? <span className="rounded-full bg-slate-100 px-1.5 text-[11px] tabular-nums">{formatNumber(option.count)}</span> : null}
          </span>
        </label>
      ))}
    </div>
  );
}
