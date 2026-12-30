import { useCallback, useSyncExternalStore } from "react";

/**
 * `true` while the viewport is at least `px` wide. `useSyncExternalStore` (not state + effect) so it is hydration-safe: the
 * server and the first client render both say `false`, then the real value takes over. Used to pick how many months /
 * which layout a picker panel opens with; a live resize across the breakpoint simply re-renders.
 */
export function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
