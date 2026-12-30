import { useSyncExternalStore } from "react";

// Motion is reduced when the person chose "Reduce" in Preferences (`data-motion="reduce"` on <html>), or the device asks for it and the person did not choose "Full".
// The same rule as usePresence.ts, read as an external store so a change takes effect without a reload.
function reducedNow(): boolean {
  const choice = document.documentElement.getAttribute("data-motion");
  if (choice === "reduce") return true;
  if (choice === "full") return false;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  const query = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  query?.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    query?.removeEventListener("change", onChange);
  };
}

/** True when a chart must not animate (draw it at once). Charts pass `isAnimationActive={!reduced}` to every Recharts mark. The server snapshot is "reduced": nothing animates before hydration. */
export function useChartReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, reducedNow, () => true);
}

/** Duration of a chart's entrance animation in ms (0 never used: pass `isAnimationActive={false}` instead). */
export const CHART_ANIMATION_MS = 400;
