import { useCallback, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement } from "react";
import { useActiveTooltipLabel, useXAxisInverseDataSnapScale, type MouseHandlerDataParam } from "recharts";
import { ChartReadout } from "./ChartReadout";

// One rule for "a mark opens its records" across every Recharts-backed chart, so a chart never has to think about input devices:
//  - mouse / pen: a click opens at once (the tooltip already showed what it is, and said "Click to open");
//  - touch: the first tap only shows the tooltip and arms the mark (a readout line with a 44 px "Open ..." button appears under the chart), the second tap on the
//    same mark, or the button, opens;
//  - keyboard: the chart is focusable, Left / Right / Home / End move between marks (Recharts), the readout line speaks the mark in an `aria-live` region, Enter opens.
// Internal to the chart kit (it imports recharts, so it must only be used from a lazily loaded `*Impl` file).

type InputMode = "pointer" | "touch" | "keyboard";

export interface ChartSelectOptions<T extends { key: string }> {
  /** The marks that can be opened, by their `key` (the x key of a point, the key of a sector). */
  items: readonly T[];
  /** Opens the records behind a mark. Without it the chart is not clickable (the readout still speaks for keyboard and touch). */
  onSelect?: (item: T) => void;
  /** The sentence the readout says for a mark ("Week of 8 Dec 2026: 14 applications, 2 hired"). */
  describe: (item: T) => string;
  /** Label of the readout's open button ("Open 14 applications"). Defaults to "Open these records". */
  openLabel?: (item: T) => string;
}

export interface ChartSelect<T extends { key: string }> {
  /** Spread on the element that wraps the chart AND the readout. */
  wrapperProps: {
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
    onBlur: (event: FocusEvent<HTMLElement>) => void;
  };
  /** Render inside the Recharts chart: tells the hook which mark the tooltip is on (needed for Enter). */
  probe: ReactElement;
  /** `onClick` of a cartesian chart: finds the mark by the active x key (by the touch position on a touch screen). */
  onChartClick: (state: MouseHandlerDataParam, event?: MouseEvent<SVGGraphicsElement>) => void;
  /** Applies the click rule to a mark you found yourself (a pie sector, a scatter point). */
  activate: (item: T) => void;
  /** Render under the chart. */
  readout: ReactElement;
}

type Inverse = (pixel: number) => unknown;

function LabelProbe({ onLabel, onInverse }: { onLabel: (label: string | null) => void; onInverse: (inverse: Inverse | undefined) => void }) {
  const label = useActiveTooltipLabel();
  const inverse = useXAxisInverseDataSnapScale();
  useEffect(() => {
    onLabel(label === undefined ? null : String(label));
  }, [label, onLabel]);
  useEffect(() => {
    onInverse(inverse);
  }, [inverse, onInverse]);
  return null;
}

const KEYBOARD_NAV = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

export function useChartSelect<T extends { key: string }>({ items, onSelect, describe, openLabel }: ChartSelectOptions<T>): ChartSelect<T> {
  const modeRef = useRef<InputMode>("pointer");
  const activeKeyRef = useRef<string | null>(null);
  const armedRef = useRef<string | null>(null);
  const inverseRef = useRef<Inverse | undefined>(undefined);
  // Which pointer gesture armed the current mark: the click that ends that same gesture must not also open it.
  const gestureRef = useRef(0);
  const armedGestureRef = useRef(-1);
  const [armedKey, setArmedKey] = useState<string | null>(null);

  const arm = useCallback((key: string | null, gesture = -1) => {
    armedRef.current = key;
    armedGestureRef.current = gesture;
    setArmedKey(key);
  }, []);

  const itemOf = (key: string | null): T | null => (key === null ? null : (items.find((item) => item.key === key) ?? null));

  const onLabel = useCallback(
    (label: string | null) => {
      activeKeyRef.current = label;
      if (label === null) return;
      if (modeRef.current === "keyboard") arm(label);
      else if (modeRef.current === "touch" && armedRef.current !== label) arm(label, gestureRef.current);
    },
    [arm],
  );

  const setInverse = useCallback((inverse: Inverse | undefined) => {
    inverseRef.current = inverse;
  }, []);

  const activate = (item: T) => {
    if (modeRef.current === "touch" && armedRef.current !== item.key) {
      arm(item.key, gestureRef.current);
      return;
    }
    onSelect?.(item);
  };

  // A finger gives the chart no hover before its click, so on the first tap Recharts has no active mark yet: take the mark from the tooltip (the probe), and
  // never open in the gesture that only armed it.
  const markUnderFinger = (event: MouseEvent<SVGGraphicsElement> | undefined): string | null => {
    const inverse = inverseRef.current;
    const svg = event?.target instanceof Element ? event.target.closest("svg") : null;
    if (!inverse || !svg || !event) return null;
    const value = inverse(event.clientX - svg.getBoundingClientRect().left);
    return value === undefined || value === null ? null : String(value);
  };

  const onChartClick = (state: MouseHandlerDataParam, event?: MouseEvent<SVGGraphicsElement>) => {
    // The tooltip state at the moment of a touch click is the PREVIOUS tap's, so a finger's mark is read from where it landed.
    const fromTouch = modeRef.current === "touch" ? markUnderFinger(event) : null;
    const key = fromTouch ?? (state.activeLabel === undefined ? activeKeyRef.current : String(state.activeLabel));
    const item = itemOf(key);
    if (!item) return;
    if (modeRef.current !== "touch") {
      onSelect?.(item);
      return;
    }
    if (armedRef.current === item.key && armedGestureRef.current !== gestureRef.current) onSelect?.(item);
    else arm(item.key, gestureRef.current);
  };

  const wrapperProps: ChartSelect<T>["wrapperProps"] = {
    onPointerDownCapture: (event) => {
      gestureRef.current += 1;
      modeRef.current = event.pointerType === "touch" ? "touch" : "pointer";
      if (modeRef.current === "pointer" && armedRef.current !== null) arm(null);
    },
    onKeyDown: (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") {
        arm(null);
        return;
      }
      if (KEYBOARD_NAV.has(event.key)) {
        modeRef.current = "keyboard";
        return;
      }
      const onControl = event.target instanceof Element && event.target.closest("button, a") !== null;
      if ((event.key === "Enter" || event.key === " ") && !onControl) {
        modeRef.current = "keyboard";
        const item = itemOf(activeKeyRef.current);
        if (item && onSelect) {
          event.preventDefault();
          onSelect(item);
        }
      }
    },
    onBlur: (event) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      modeRef.current = "pointer";
      arm(null);
    },
  };

  const armed = itemOf(armedKey);
  const readout = (
    <ChartReadout
      text={armed ? describe(armed) : null}
      openLabel={armed && onSelect ? (openLabel ? openLabel(armed) : "Open these records") : undefined}
      onOpen={armed && onSelect ? () => onSelect(armed) : undefined}
    />
  );

  return { wrapperProps, probe: <LabelProbe onLabel={onLabel} onInverse={setInverse} />, onChartClick, activate, readout };
}
