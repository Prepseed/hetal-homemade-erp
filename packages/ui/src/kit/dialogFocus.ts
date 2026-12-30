"use client";

import { useEffect, type KeyboardEvent, type RefObject } from "react";

/**
 * The focus behaviour every modal layer (Modal, Drawer) shares, so it exists once:
 *   - `trapTab`            Tab / Shift+Tab stay inside the dialog
 *   - `useDialogFocus`     focus moves into the dialog on open and back to what had it on close
 *   - `useInertBackground` while it is open the rest of the page is `inert` (not focusable, not clickable, hidden from assistive tech)
 */

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Keeps Tab/Shift+Tab inside `container`. `root` is the overlay: it is focusable (so Esc still works after a click on
 * the backdrop), and Shift+Tab from it must wrap to the dialog's last control rather than escape to the page behind.
 * Focus inside a portaled child popover (Combobox panel) is neither, so it is left alone.
 */
export function trapTab(event: KeyboardEvent, container: HTMLElement | null, root: HTMLElement): void {
  if (!container) return;
  const active = document.activeElement;
  if (!active || (active !== root && !container.contains(active))) return;
  const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  if (event.shiftKey && (active === first || active === container || active === root)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * While `active`: focuses the panel (unless an `autoFocus` field inside it already has focus, so a screen reader announces the dialog's title and Tab
 * starts from the top) and, when `active` turns false or the component unmounts, gives focus back to the element that had it before.
 * `returnFocusTo`: pass the element captured BEFORE the first commit when the dialog mounts already open (an `autoFocus` child steals focus during
 * commit, before any effect can read it); omit it and the element focused when the effect runs is used (a dialog that stays mounted, like Drawer).
 * Call it BEFORE `useInertBackground` in the same component: the opener must be read before the page behind goes inert.
 */
export function useDialogFocus(active: boolean, panelRef: RefObject<HTMLElement | null>, returnFocusTo?: Element | null): void {
  useEffect(() => {
    if (!active) return undefined;
    const opener = returnFocusTo === undefined ? document.activeElement : returnFocusTo;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      // A microtask, so the other cleanups of the same commit run first: `useInertBackground` (declared after this hook) must have released the page, an inert
      // opener cannot take focus.
      queueMicrotask(() => {
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
      });
    };
  }, [active, panelRef, returnFocusTo]);
}

// How many open layers have made each element inert. An element another layer holds (a Drawer under a Modal) is released only by the LAST one.
const inertHolds = new Map<Element, number>();

// Never made inert: the toast live regions (a "saved" message must still be announced) and the dev overlay of Next.
const INERT_EXEMPT = "[data-inert-exempt], nextjs-portal, script, style, link, template";

function holdInert(element: Element): boolean {
  const holds = inertHolds.get(element);
  if (holds !== undefined) {
    inertHolds.set(element, holds + 1);
    return true;
  }
  // Already inert for someone else's reason (a closed drawer): not ours to change, and not ours to restore.
  if (element.hasAttribute("inert")) return false;
  element.setAttribute("inert", "");
  inertHolds.set(element, 1);
  return true;
}

function releaseInert(element: Element): void {
  const holds = inertHolds.get(element) ?? 0;
  if (holds > 1) {
    inertHolds.set(element, holds - 1);
    return;
  }
  inertHolds.delete(element);
  element.removeAttribute("inert");
}

/**
 * While `active` makes everything outside `layerRef`'s element inert: every sibling of the layer and of each of its ancestors, up to `<body>`.
 * Only elements that exist when the layer opens are touched, so a popover portaled from inside the layer later (a Combobox panel) stays usable.
 * Reference-counted, so overlapping layers restore the page only when the last one closes. Exempt a region with `data-inert-exempt`.
 */
export function useInertBackground(active: boolean, layerRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const layer = layerRef.current;
    if (!active || !layer) return undefined;
    const held: Element[] = [];
    let node: Element = layer;
    while (node.parentElement) {
      const parent: Element = node.parentElement;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node || sibling.matches(INERT_EXEMPT)) continue;
        if (holdInert(sibling)) held.push(sibling);
      }
      node = parent;
      if (node === document.body) break;
    }
    return () => {
      for (const element of held) releaseInert(element);
    };
  }, [active, layerRef]);
}
