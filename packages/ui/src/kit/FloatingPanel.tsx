"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";

/**
 * The ONE place that knows how to float a panel next to a control: Combobox, Select and every date / time picker use it.
 * The panel is portaled to <body> (so a Modal's `overflow-y-auto` body can't clip it) and positioned with `position: fixed` from the
 * anchor's on-screen rect; it opens below the anchor and flips above when there is not enough room below. z-[60] floats above Modal's z-50.
 *
 *   const floating = useFloatingPanel<HTMLDivElement>({ width: 288, preferredHeight: 360 });
 *   <div ref={floating.anchorRef}><button onClick={floating.toggle} /></div>
 *   <FloatingPanel floating={floating} onEscape={...}>...</FloatingPanel>
 *
 * `floating.position` doubles as the open flag (null = closed) so position and visibility can never drift apart. It is only ever set from
 * event handlers / listener callbacks, never from an effect body.
 */

const EDGE = 8; // keep this far from the viewport edge
const GAP = 6; // space between anchor and panel

export interface FloatingOptions {
  /** Panel width in px, or "anchor" (as wide as the anchor). Default "anchor". */
  width?: number | "anchor";
  /** Never narrower than this (px). Default 160. */
  minWidth?: number;
  /** Height the content would like. With less free room than this below (and more above) the panel flips above. Default 240. */
  preferredHeight?: number;
  /** Which edge of the anchor the panel lines up with when it is wider than the anchor. Default "start". */
  align?: "start" | "end";
  /**
   * With too little room both below and above (a calendar on a small phone, a short laptop window), lie over the anchor to use
   * the whole height. Not for a panel that hangs off a box being typed into. Default false.
   */
  mayCover?: boolean;
}

export interface FloatingPosition {
  left: number;
  width: number;
  /** Exactly one of top/bottom is set: below the anchor normally, above it when there isn't room below. */
  top?: number;
  bottom?: number;
  /** Free vertical room on the chosen side: cap the panel's scrollable part with it (`style={{ maxHeight: position.maxHeight }}`). */
  maxHeight: number;
  placement: "below" | "above";
}

export function measureFloating(anchor: HTMLElement, options: FloatingOptions = {}): FloatingPosition {
  const { width: widthOption = "anchor", minWidth = 160, preferredHeight = 240, align = "start", mayCover = false } = options;
  const rect = anchor.getBoundingClientRect();
  const layoutHeight = document.documentElement.clientHeight;
  const viewportWidth = document.documentElement.clientWidth;
  // The part that can be seen: an on-screen keyboard takes the bottom of it.
  const view = window.visualViewport;
  const viewTop = view?.offsetTop ?? 0;
  const viewBottom = view ? viewTop + view.height : layoutHeight;
  const spaceBelow = viewBottom - rect.bottom - EDGE;
  const spaceAbove = rect.top - viewTop - EDGE;
  const above = spaceBelow < preferredHeight && spaceAbove > spaceBelow;
  const maxHeight = Math.max(120, (above ? spaceAbove : spaceBelow) - GAP);
  const wanted = widthOption === "anchor" ? rect.width : widthOption;
  const width = Math.min(Math.max(wanted, minWidth), viewportWidth - EDGE * 2);
  // Clamp horizontally so a control near the right edge doesn't push a wider panel off-screen.
  const preferredLeft = align === "end" ? rect.right - width : rect.left;
  const left = Math.max(EDGE, Math.min(preferredLeft, viewportWidth - width - EDGE));
  if (mayCover && Math.max(spaceBelow, spaceAbove) < preferredHeight * 0.75) {
    const height = Math.min(preferredHeight, viewBottom - viewTop - EDGE * 2);
    const top = Math.max(viewTop + EDGE, Math.min(rect.bottom + GAP, viewBottom - EDGE - height));
    return { left, width, top, maxHeight: viewBottom - EDGE - top, placement: "below" };
  }
  return above
    ? { left, width, bottom: layoutHeight - rect.top + GAP, maxHeight, placement: "above" }
    : { left, width, top: rect.bottom + GAP, maxHeight, placement: "below" };
}

function samePosition(a: FloatingPosition, b: FloatingPosition): boolean {
  return a.left === b.left && a.width === b.width && a.top === b.top && a.bottom === b.bottom && a.maxHeight === b.maxHeight && a.placement === b.placement;
}

export interface FloatingController<A extends HTMLElement = HTMLElement> {
  /** Put on the element the panel hangs off (the whole control, not only its button). */
  anchorRef: RefObject<A | null>;
  /** Handed to `<FloatingPanel floating={...}>`; exposed so a caller can focus inside the panel. */
  panelRef: RefObject<HTMLDivElement | null>;
  /** null = closed. */
  position: FloatingPosition | null;
  open: boolean;
  show: () => void;
  hide: () => void;
  toggle: () => void;
}

export interface UseFloatingPanelOptions extends FloatingOptions {
  /** Called when the panel closes because of a press OUTSIDE it (not for `hide()` calls). */
  onDismiss?: () => void;
}

export function useFloatingPanel<A extends HTMLElement = HTMLElement>(options: UseFloatingPanelOptions = {}): FloatingController<A> {
  const { width, minWidth, preferredHeight, align, mayCover, onDismiss } = options;
  const anchorRef = useRef<A>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<FloatingPosition | null>(null);
  const open = position !== null;

  const show = useCallback(() => {
    const anchor = anchorRef.current;
    if (anchor) setPosition(measureFloating(anchor, { width, minWidth, preferredHeight, align, mayCover }));
  }, [width, minWidth, preferredHeight, align, mayCover]);

  const hide = useCallback(() => setPosition(null), []);

  const toggle = useCallback(() => {
    if (position) setPosition(null);
    else show();
  }, [position, show]);

  useEffect(() => {
    if (!open) return undefined;

    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setPosition(null);
      onDismiss?.();
    }

    function reposition(event?: Event) {
      // Scrolling something INSIDE the panel (an option list) fires a captured scroll event too; that must not re-measure.
      if (event?.target instanceof Node && panelRef.current?.contains(event.target)) return;
      const anchor = anchorRef.current;
      if (!anchor) return;
      setPosition((previous) => {
        if (!previous) return previous;
        const next = measureFloating(anchor, { width, minWidth, preferredHeight, align, mayCover });
        return samePosition(previous, next) ? previous : next;
      });
    }

    const view = window.visualViewport;
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", reposition);
    // Capture phase: scroll doesn't bubble, and the anchor may sit inside any scrollable ancestor (e.g. a modal body).
    window.addEventListener("scroll", reposition, true);
    // The on-screen keyboard coming and going.
    view?.addEventListener("resize", reposition);
    view?.addEventListener("scroll", reposition);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      view?.removeEventListener("resize", reposition);
      view?.removeEventListener("scroll", reposition);
    };
  }, [open, width, minWidth, preferredHeight, align, mayCover, onDismiss]);

  return { anchorRef, panelRef, position, open, show, hide, toggle };
}

export interface FloatingPanelProps {
  floating: FloatingController<HTMLElement>;
  children: ReactNode;
  className?: string;
  id?: string;
  role?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /**
   * Escape pressed while focus is inside the panel. The event is consumed here (so an enclosing Modal / Drawer doesn't also close);
   * the caller closes the panel and puts focus back on its trigger.
   */
  onEscape?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  /** Keep a press inside the panel from pulling focus off the element that owns keyboard handling. Defaults to true; inputs inside still work. */
  keepFocus?: boolean;
}

export function FloatingPanel({ floating, children, className, onEscape, onKeyDown, keepFocus = true, ...aria }: FloatingPanelProps) {
  const { position, panelRef } = floating;
  if (!position) return null;
  return createPortal(
    <div
      ref={panelRef}
      // `pop-in` (motion.css): scales from .97 and fades in over 120 ms from the side the panel hangs from; closing is instant (the panel is unmounted).
      data-side={position.placement === "above" ? "top" : "bottom"}
      // The contents scroll within `maxHeight` themselves; the panel's own limit (plus its border) catches any that do not.
      style={{ position: "fixed", left: position.left, width: position.width, top: position.top, bottom: position.bottom, maxHeight: position.maxHeight + 2 }}
      onMouseDown={
        keepFocus
          ? (event) => {
              // The text boxes / buttons inside keep their default behaviour (caret placement, :active); everything else must not steal focus.
              if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.preventDefault();
            }
          : undefined
      }
      onKeyDown={(event) => {
        if (event.key === "Escape" && onEscape) {
          event.preventDefault();
          event.stopPropagation();
          onEscape();
          return;
        }
        onKeyDown?.(event);
      }}
      className={cn("pop-in z-[60] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-surface-raised shadow-lg", className)}
      {...aria}
    >
      {children}
    </div>,
    document.body,
  );
}
