import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { cn } from "../../lib/cn";
import { highlight } from "./match";
import type { ComboboxOption } from "./types";

export interface ComboListProps<D> {
  id: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  options: readonly ComboboxOption<D>[];
  /** Highlighted row, -1 for none. */
  active: number;
  selected: string | null;
  /** What was typed, to mark the matching letters. */
  query: string;
  maxHeight: number;
  /** Dim the rows while newer ones are on the way. */
  stale: boolean;
  /** "Searching…", "No match" and the like. */
  note: string | null;
  /** Set when loading failed. */
  onRetry?: () => void;
  onActivate: (option: ComboboxOption<D>) => void;
  onChoose: (option: ComboboxOption<D>) => void;
}

/** The rows of the open panel and the line under them. */
export function ComboList<D>({ id, options, active, selected, query, maxHeight, stale, note, onRetry, onActivate, onChoose, ...aria }: ComboListProps<D>) {
  const list = useRef<HTMLUListElement>(null);

  // Keep the highlighted row in sight. By hand, so that only the list scrolls and never the page behind.
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!box || !row) return;
    const above = row.offsetTop - 4;
    const below = row.offsetTop + row.offsetHeight + 4 - box.clientHeight;
    if (box.scrollTop > above) box.scrollTop = above;
    else if (box.scrollTop < below) box.scrollTop = below;
  }, [active, options]);

  return (
    <>
      <ul ref={list} id={id} role="listbox" {...aria} style={{ maxHeight }} className={cn("relative overflow-y-auto transition-opacity duration-(--motion-fast)", options.length > 0 && "p-1", stale && "opacity-50")}>
        {options.map((option, index) => (
          <li
            key={option.value}
            id={`${id}-${index}`}
            data-index={index}
            role="option"
            aria-selected={option.value === selected}
            aria-disabled={option.disabled || undefined}
            // Move, not enter: a list scrolling under a resting pointer must not steal the highlight from the keyboard.
            onMouseMove={() => !option.disabled && index !== active && onActivate(option)}
            onClick={() => !option.disabled && onChoose(option)}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm text-slate-700 transition-colors duration-(--motion-fast) pointer-coarse:min-h-11",
              index === active && "bg-slate-100 text-ink",
              option.value === selected && "font-semibold text-ink",
              option.disabled && "cursor-not-allowed opacity-40",
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {option.code ? <span className="mr-1.5 rounded bg-slate-100 px-1 text-[11px] font-medium text-slate-600 tabular-nums">{option.code}</span> : null}
                {highlight(option.label, query).map((part, i) =>
                  part.match ? (
                    <mark key={i} className="bg-transparent font-semibold text-brand-700">
                      {part.text}
                    </mark>
                  ) : (
                    part.text
                  ),
                )}
              </span>
              {option.description ? <span className="block truncate text-xs font-normal text-slate-500">{option.description}</span> : null}
            </span>
            {option.hint ? <span className="shrink-0 text-xs font-normal text-slate-500 tabular-nums">{option.hint}</span> : null}
            {option.value === selected ? <Check size={15} aria-hidden="true" className="shrink-0 text-brand-700" /> : null}
          </li>
        ))}
      </ul>
      <div role="status">{note ? <p className="px-3.5 py-2.5 text-sm text-slate-500">{note}</p> : null}</div>
      {onRetry ? (
        <p role="alert" className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm text-status-error-fg">
          Could not load the list.
          <button type="button" tabIndex={-1} className="font-semibold underline" onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : null}
    </>
  );
}
