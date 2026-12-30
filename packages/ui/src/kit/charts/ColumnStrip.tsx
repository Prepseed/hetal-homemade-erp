import { cn } from "../../lib/cn";
import { barPercent, safeMax } from "./chartScale";
import { toneColour } from "./chartTones";

export interface ColumnStripItem {
  key: string;
  /** Under the column ("Today", "Fri 25"). */
  label: string;
  value: number;
  /** A second line under the label ("3 orders"). */
  detail?: string;
  /** Spoken name of the whole column. */
  spoken: string;
  /** Drawn with a tinted background (today). */
  current?: boolean;
}

/**
 * A short column chart whose columns are buttons: a week of days, each with its number on top, that opens the records behind it.
 * Plain HTML, so it needs no charting library, is tabbable, and prints every value.
 * On a narrow screen the columns keep a readable width and the strip scrolls sideways.
 */
export function ColumnStrip({ items, onSelect, ariaLabel, height = 84 }: { items: readonly ColumnStripItem[]; onSelect: (item: ColumnStripItem) => void; ariaLabel: string; height?: number }) {
  const max = safeMax(items.map((i) => i.value));
  return (
    <ul aria-label={ariaLabel} className="grid auto-cols-[minmax(3.75rem,1fr)] grid-flow-col gap-1 overflow-x-auto p-0.5">
      {items.map((item) => (
        <li key={item.key} className="min-w-0">
          <button
            type="button"
            aria-label={item.spoken}
            onClick={() => onSelect(item)}
            className={cn("block w-full rounded-lg pt-2 pb-1.5 text-center transition-colors hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none", item.current && "bg-brand-50")}
          >
            <span aria-hidden="true" className="flex flex-col items-center justify-end border-b border-border" style={{ height }}>
              <span className={cn("mb-1 text-sm font-semibold tabular-nums", item.value ? "text-slate-900" : "text-slate-500")}>{item.value}</span>
              {/* The number takes about 24 px of the height; the column gets the rest. */}
              <span className="grow-up w-8 max-w-full rounded-t-md" style={{ height: (barPercent(item.value, max, 3) / 100) * (height - 28), backgroundColor: toneColour("primary") }} />
            </span>
            <span className="mt-1 block truncate text-xs font-medium text-slate-700">{item.label}</span>
            {item.detail ? <span className="block truncate text-xs text-slate-500">{item.detail}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
