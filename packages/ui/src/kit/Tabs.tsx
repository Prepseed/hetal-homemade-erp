"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { formatNumber } from "../lib/format";

export interface TabItem {
  key: string;
  label: ReactNode;
  /** Small count pill after the label. */
  count?: number;
  disabled?: boolean;
}

export interface TabsProps {
  tabs: TabItem[];
  /** `key` of the selected tab. */
  value: string;
  onChange: (key: string) => void;
  /** Accessible name of the tab list, e.g. "Order sections". */
  label?: string;
  /**
   * When set, each tab gets `id="{idPrefix}-tab-{key}"` and `aria-controls="{idPrefix}-panel-{key}"`. Give your content
   * `<div role="tabpanel" id="{idPrefix}-panel-{key}" aria-labelledby="{idPrefix}-tab-{key}">` to complete the pairing.
   */
  idPrefix?: string;
  className?: string;
}

/**
 * Controlled underline tabs (`role="tablist"`). Roving tabindex: only the selected tab is in the Tab order; Left/Right
 * arrows (and Home/End) move between enabled tabs, wrapping, and select as they go (automatic activation).
 * The underline is ONE element that slides to the selected tab (transform + width, 200 ms): the tab is measured once per change and on resize.
 * Until the first measurement (the server render and the first client render) the selected tab draws its own 2 px border, so there is no
 * blank frame. Needs a client boundary (it takes `onChange`).
 */
export function Tabs({ tabs, value, onChange, label, idPrefix, className }: TabsProps) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const scroller = useRef<HTMLDivElement | null>(null);
  // null until measured. `animate` stays false for the first paint of the bar so it appears in place instead of sliding in from 0.
  const [bar, setBar] = useState<{ x: number; w: number } | null>(null);
  const [animate, setAnimate] = useState(false);

  const enabled = tabs.filter((tab) => !tab.disabled);
  // If `value` points at a disabled/unknown tab, fall back to the first enabled one so the group stays reachable by Tab.
  const tabStopKey = enabled.some((tab) => tab.key === value) ? value : enabled[0]?.key;

  useLayoutEffect(() => {
    const root = scroller.current;
    const node = buttons.current.get(value);
    if (!root || !node || node.disabled) {
      // A value that matches no enabled tab: no bar (the border fallback would also be absent, as before).
      setBar(null);
      return;
    }
    const measure = () => {
      const x = node.offsetLeft;
      const w = node.offsetWidth;
      setBar((prev) => (prev && prev.x === x && prev.w === w ? prev : { x, w }));
    };
    measure();
    // On a narrow screen the row scrolls: bring the chosen tab into it (only this row moves, never the page).
    const left = node.offsetLeft;
    const right = left + node.offsetWidth;
    if (left < root.scrollLeft) root.scrollLeft = left;
    else if (right > root.scrollLeft + root.clientWidth) root.scrollLeft = right - root.clientWidth;
    const frame = requestAnimationFrame(() => setAnimate(true));
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    observer?.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [value, tabs]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (enabled.length === 0) return;
    const currentIndex = enabled.findIndex((tab) => tab.key === value);
    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = currentIndex + 1;
        break;
      case "ArrowLeft":
        next = currentIndex - 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = enabled.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = enabled[(next + enabled.length) % enabled.length];
    if (!target) return;
    onChange(target.key);
    buttons.current.get(target.key)?.focus();
  }

  return (
    // Two layers on purpose. The OUTER div draws the 1px bottom border. The INNER scroller sits 1px lower (-mb-px) so each tab's 2px
    // underline covers that border and the active one replaces it. Doing this with a negative margin on the tabs themselves made the
    // single scrolling element overflow by 1px, and because `overflow-x: auto` turns the other axis into `auto` too, a vertical scrollbar
    // appeared (visible wherever the OS shows classic scrollbars). Here the tabs fit the scroller exactly and `overflow-y-hidden` forbids it.
    <div className={cn("max-w-full min-w-0 border-b border-border", className)}>
      {/* Swiped sideways when the tabs do not fit; no scrollbar over the underline. */}
      <div ref={scroller} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="relative -mb-px flex gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]">
      {tabs.map((tab) => {
        const selected = tab.key === value;
        return (
          <button
            key={tab.key}
            ref={(node) => {
              if (node) buttons.current.set(tab.key, node);
              else buttons.current.delete(tab.key);
            }}
            id={idPrefix ? `${idPrefix}-tab-${tab.key}` : undefined}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={idPrefix ? `${idPrefix}-panel-${tab.key}` : undefined}
            tabIndex={tab.key === tabStopKey ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => onChange(tab.key)}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 rounded-t-lg border-b-2 px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors duration-(--motion-fast) pointer-coarse:min-h-11",
              "focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-inset focus-visible:outline-none",
              "disabled:cursor-not-allowed disabled:opacity-50",
              // Once the sliding bar is measured it draws the underline; the border of the selected tab is only the first-paint fallback.
              selected ? cn("text-ink", bar ? "border-transparent" : "border-brand-600") : "border-transparent text-slate-500 hover:bg-slate-100 hover:text-ink",
            )}
          >
            {tab.label}
            {typeof tab.count === "number" ? (
              <span className={cn("rounded-full px-2 py-0.5 text-xs tabular-nums", selected ? "bg-brand-100 text-brand-800" : "bg-slate-200/60 text-slate-600")}>
                {formatNumber(tab.count)}
              </span>
            ) : null}
          </button>
        );
      })}
        {bar ? (
          <span
            aria-hidden="true"
            className={cn("pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-brand-600", animate && "transition-[transform,width] duration-(--motion-base) ease-(--ease-emphasized)")}
            style={{ width: bar.w, transform: `translateX(${bar.x}px)` }}
          />
        ) : null}
      </div>
    </div>
  );
}
