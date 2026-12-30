"use client";

import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { useFloatingPanel, type FloatingController } from "../FloatingPanel";

/** How the panel was asked to open; decides whether keyboard focus moves into it and where focus returns to. */
export type OpenVia = "button" | "input-mouse" | "input-key";

/** Where focus goes when the panel closes. `origin` = whichever control opened it. */
export type FocusTarget = "none" | "origin" | "input" | "button";

export interface PickerPanelOptions {
  disabled?: boolean;
  /** Panel width in px (clamped to the viewport by the floating panel), or "anchor" to match the control. */
  width: number | "anchor";
  minWidth?: number;
  /** Height the content would like; with less room below (and more above) the panel flips above. */
  preferredHeight: number;
}

export interface PickerPanel {
  floating: FloatingController<HTMLDivElement>;
  inputRef: RefObject<HTMLInputElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  /** Whether the content should take keyboard focus when it mounts (false when a mouse click on the text box opened it). */
  focusOnMount: boolean;
  openPanel: (via: OpenVia) => void;
  closePanel: (target?: FocusTarget) => void;
  /** Tab / Shift+Tab ran off the end of the panel: close it and let the browser's own Tab continue from the trigger. */
  leavePanel: (direction: "next" | "prev") => void;
  /** Keydown handler for the panel root: implements the Tab hand-off above. */
  onPanelKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * The open / close / focus logic every picker shares, on top of the shared floating panel (`FloatingPanel.tsx` owns the
 * portal, positioning, outside-press dismissal and Escape handling).
 *
 * Focus model: a text box + a calendar button open the panel. The button, ArrowDown in the text box, or Enter / Space move
 * focus INTO the panel; a mouse click on the text box opens the panel but leaves focus in the text box so the user can keep
 * typing (ArrowDown then moves into it). Escape, a pick and Done return focus to the control that opened it.
 */
export function usePickerPanel({ disabled = false, width, minWidth, preferredHeight }: PickerPanelOptions): PickerPanel {
  // A picker may lie over its own box on a small screen: everything needed to choose is inside the panel.
  const floating = useFloatingPanel<HTMLDivElement>({ width, minWidth, preferredHeight, mayCover: true });
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const origin = useRef<"input" | "button">("button");
  const [focusOnMount, setFocusOnMount] = useState(true);
  const open = floating.open && !disabled;

  function focusIntoPanel() {
    floating.panelRef.current?.querySelector<HTMLElement>("[data-picker-focus]")?.focus({ preventScroll: true });
  }

  function openPanel(via: OpenVia) {
    if (disabled) return;
    origin.current = via === "button" ? "button" : "input";
    if (floating.open) {
      if (via === "input-key") focusIntoPanel();
      return;
    }
    setFocusOnMount(via !== "input-mouse");
    floating.show();
  }

  function closePanel(target: FocusTarget = "none") {
    floating.hide();
    if (target === "none") return;
    const element = target === "input" ? inputRef.current : target === "button" ? buttonRef.current : origin.current === "input" ? inputRef.current : buttonRef.current;
    (element ?? buttonRef.current ?? inputRef.current)?.focus({ preventScroll: true });
  }

  function leavePanel(direction: "next" | "prev") {
    floating.hide();
    // Forward: from the LAST control of the field (the calendar button); backward: from the FIRST (the text box).
    const element = direction === "next" ? buttonRef.current : (inputRef.current ?? buttonRef.current);
    element?.focus({ preventScroll: true });
  }

  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const panel = floating.panelRef.current;
    if (!panel) return;
    const stops = Array.from(panel.querySelectorAll<HTMLElement>("button:not([disabled]):not([tabindex='-1']), [tabindex='0']")).filter((element) => element.getClientRects().length > 0);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (!event.shiftKey && active === last) leavePanel("next");
    else if (event.shiftKey && (active === first || active === panel)) leavePanel("prev");
  }

  return { floating, inputRef, buttonRef, open, focusOnMount, openPanel, closePanel, leavePanel, onPanelKeyDown };
}
