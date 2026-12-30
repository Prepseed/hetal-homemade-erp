import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

/**
 * A chart of many small marks (dots, day cells) is ONE stop for the Tab key: arrows move between the marks and each mark says itself in a
 * readout. With a finger the first tap only shows a mark and the second opens it; a mouse or Enter opens at once. Internal to the chart kit.
 */
export function useRoving<T extends { key: string }>(items: readonly T[], onSelect?: (item: T) => void) {
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const marks = useRef(new Map<string, HTMLButtonElement>());
  const touch = useRef(false);
  const wasActive = useRef(false);

  // The one mark in the Tab order: the last one focused, else the first.
  const stop = items.some((item) => item.key === focusKey) ? focusKey : items[0]?.key;
  const active = items.find((item) => item.key === activeKey) ?? null;

  const moveTo = (index: number) => {
    const next = items[Math.max(0, Math.min(items.length - 1, index))];
    if (next) marks.current.get(next.key)?.focus();
  };

  return {
    active,
    clear: () => setActiveKey(null),
    /** Spread on each mark's `<button>`. `steps` says how far each arrow key goes, in places of `items`. */
    mark: (item: T, index: number, steps: { x: number; y: number }) => ({
      type: "button" as const,
      ref: (node: HTMLButtonElement | null) => {
        if (node) marks.current.set(item.key, node);
        else marks.current.delete(item.key);
      },
      tabIndex: item.key === stop ? 0 : -1,
      onFocus: () => {
        setFocusKey(item.key);
        setActiveKey(item.key);
      },
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType !== "touch") setActiveKey(item.key);
      },
      onPointerDown: (event: PointerEvent) => {
        touch.current = event.pointerType === "touch";
        wasActive.current = activeKey === item.key;
      },
      onClick: (event: MouseEvent) => {
        setActiveKey(item.key);
        // `detail` is 0 for a click made with the keyboard.
        if (touch.current && !wasActive.current && event.detail !== 0) return;
        onSelect?.(item);
      },
      onKeyDown: (event: KeyboardEvent) => {
        touch.current = false;
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const step = { ArrowLeft: -steps.x, ArrowRight: steps.x, ArrowUp: -steps.y, ArrowDown: steps.y }[event.key];
        if (step === undefined && event.key !== "Home" && event.key !== "End" && event.key !== "Escape") return;
        // The screen's own arrow keys must not move too.
        event.preventDefault();
        if (event.key === "Escape") setActiveKey(null);
        else moveTo(event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index + step!);
      },
    }),
  };
}
