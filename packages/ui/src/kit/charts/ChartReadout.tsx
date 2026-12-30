import { ArrowUpRight } from "lucide-react";

export interface ChartReadoutProps {
  /** The sentence for the armed mark ("Week of 8 Dec 2026: 14 applications, 2 hired"). Null hides the row. */
  text: string | null;
  /** The label of the button that opens the records ("Open 14 applications"). Without it there is no button (the chart is not clickable). */
  openLabel?: string;
  onOpen?: () => void;
}

/**
 * The line under a chart that says what a keyboard or touch person has landed on, and lets them open it: an `aria-live` text (a Recharts picture is read as one
 * image, so this is how a screen reader hears each period as the arrow keys move) and a 44 px "Open ..." button. Mouse people never need it (the tooltip and a
 * click do the job), so it stays out of their way. Internal to the chart kit.
 */
export function ChartReadout({ text, openLabel, onOpen }: ChartReadoutProps) {
  return (
    <div aria-live="polite" className="empty:hidden">
      {text ? (
        <div className="mt-2 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-slate-50 px-3 text-sm text-slate-800">
          <span className="min-w-0 flex-1">{text}</span>
          {openLabel && onOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className="inline-flex min-h-11 items-center gap-1 rounded-lg px-1 font-medium text-brand-700 hover:underline focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none"
            >
              {openLabel}
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
