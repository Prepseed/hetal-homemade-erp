/** The shop's usual pack weights (Settings), offered wherever something is sold by weight. */
import { formatWeight } from "@hetal/core";
import { cn } from "@hetal/ui";

/** ↑ and ↓ in a weight box: the next usual size up or down. `sizes` are smallest first. */
export function stepSize(sizes: readonly number[], grams: number | null | undefined, up: boolean): number | null {
  if (!grams) return sizes[0] ?? null;
  return (up ? sizes.find((size) => size > grams) : [...sizes].reverse().find((size) => size < grams)) ?? grams;
}

/** The sizes to press. Left out of the Tab order: from the keyboard, ↑ and ↓ in the weight box step through them. */
export function SizeChips({ sizes, grams, onPick, className }: { sizes: readonly number[]; grams: number | null | undefined; onPick: (grams: number) => void; className?: string }) {
  if (!sizes.length) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)} role="group" aria-label="Usual pack sizes">
      {sizes.map((size) => (
        <button
          key={size}
          type="button"
          tabIndex={-1}
          aria-pressed={size === grams}
          onClick={() => onPick(size)}
          className={cn("rounded-full border px-2 py-0.5 text-xs tabular-nums pointer-coarse:min-h-10 pointer-coarse:px-3", size === grams ? "border-brand-600 bg-brand-200 font-semibold" : "border-border-control bg-surface hover:bg-brand-50")}
        >
          {formatWeight(size)}
        </button>
      ))}
      <span className="ml-1 text-xs text-slate-500 pointer-coarse:hidden">↑ ↓ in the weight box</span>
    </div>
  );
}
