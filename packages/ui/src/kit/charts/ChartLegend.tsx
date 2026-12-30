import { cn } from "../../lib/cn";
import { toneColour, type ChartTone } from "./chartTones";

export interface ChartLegendItem {
  key: string;
  /** Real text: it is the name of the colour. */
  label: string;
  tone: ChartTone;
  /** The swatch matches the mark: a short stroke for a line. */
  mark?: "line";
}

/** The legend of a chart: each entry is the series name beside its mark, and a button that hides or shows the series (struck through while hidden). */
export function ChartLegend({ items, hiddenKeys, onToggle }: { items: readonly ChartLegendItem[]; hiddenKeys: ReadonlySet<string>; onToggle: (key: string) => void }) {
  return (
    <ul aria-label="Series. Press a name to hide or show it." className="flex flex-wrap gap-x-1">
      {items.map((item) => {
        const hidden = hiddenKeys.has(item.key);
        return (
          <li key={item.key}>
            <button
              type="button"
              aria-pressed={!hidden}
              onClick={() => onToggle(item.key)}
              className={cn(
                "inline-flex min-h-7 items-center gap-1.5 rounded-lg px-2 text-xs text-slate-700 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none",
                hidden && "text-slate-500",
              )}
            >
              <span aria-hidden="true" className={cn("inline-block shrink-0", item.mark === "line" ? "h-0.5 w-3.5 rounded-full" : "size-2.5 rounded-sm")} style={{ backgroundColor: toneColour(item.tone) }} />
              <span className={cn(hidden && "line-through")}>{item.label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
