"use client";

import { useEffect, useState } from "react";

/** How long an overlay stays mounted after it is closed, so its exit animation can finish (half of the 200 ms entrance: `--motion-fast` is 120 ms). */
export const PRESENCE_EXIT_MS = 120;

/**
 * The exit delay to use right now: `ms`, or 0 when motion is reduced (the person chose "Reduce" in Preferences, or the device asks for less motion and
 * the person did not choose "Full"). With no animation there is nothing to wait for, so the overlay is removed at once, exactly as before motion existed.
 */
export function presenceExitMs(ms: number = PRESENCE_EXIT_MS): number {
  if (typeof document === "undefined") return 0;
  const choice = document.documentElement.getAttribute("data-motion");
  if (choice === "reduce") return 0;
  if (choice !== "full" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  return ms;
}

export interface Presence {
  /** Render the overlay while this is true: from the moment `open` becomes true until the exit animation has finished. */
  mounted: boolean;
  /** "open" while `open`, "closed" during the exit. Put it on the element as `data-state` and let CSS animate each state. */
  state: "open" | "closed";
}

/**
 * Keeps a closing overlay mounted for its exit animation (a component that returns `null` the moment `open` is false has no exit at all).
 *
 *   const { mounted, state } = usePresence(open);
 *   if (!mounted) return null;
 *   return <div data-state={state} className="modal-panel">...</div>;     // CSS: `[data-state="closed"] { animation: ... forwards }`
 *
 * While `state` is "closed" the element is still in the DOM: give it `pointer-events: none` (the `.modal-backdrop` / `.modal-panel` classes do), release
 * anything that must stop at once (scroll lock, focus trap, listeners) on `state === "closed"`, not on unmount.
 */
export function usePresence(open: boolean, exitMs: number = PRESENCE_EXIT_MS): Presence {
  // `held` only has to remember "this overlay was on screen and is leaving": derived during render when `open` turns true, cleared by the timer.
  const [held, setHeld] = useState(open);
  if (open && !held) setHeld(true);

  useEffect(() => {
    if (open || !held) return undefined;
    const timer = window.setTimeout(() => setHeld(false), presenceExitMs(exitMs));
    return () => window.clearTimeout(timer);
  }, [open, held, exitMs]);

  return { mounted: open || held, state: open ? "open" : "closed" };
}
