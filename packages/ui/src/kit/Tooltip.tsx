"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";

export type TooltipSide = "top" | "bottom" | "left" | "right";

export interface TooltipProps {
  /** The text (short: a name or a hint, never something a person must read to continue). */
  content: ReactNode;
  /** Preferred side. It flips to the opposite one when there is no room. Defaults to "top". */
  side?: TooltipSide;
  /** Milliseconds the pointer rests before it opens. Keyboard focus opens it at once. Defaults to 350. */
  delay?: number;
  /** Switch it off without removing the wrapper (e.g. while a sidebar is expanded and the label is already visible). */
  disabled?: boolean;
  /**
   * A tap or click toggles it (a second tap, a tap elsewhere or Escape closes it), so a touch screen, which has no hover, can read it too. Off by default: a
   * tooltip that names a button must not pop up under the finger that is pressing the button. `Button`'s `disabledReason` turns it on.
   */
  openOnPress?: boolean;
  /** Set false when the control already points at the same text with its own `aria-describedby` (the tooltip then does not add a second pointer to it). Defaults to true. */
  describe?: boolean;
  /** Classes of the wrapper span (`inline-flex` by default), e.g. `flex w-full` around a full-width button. */
  className?: string;
  /** ONE element that can take focus (a button, a link, an input). It is wrapped in an inline `<span>` that listens for hover and focus. */
  children: ReactNode;
}

const GAP = 8;
const EDGE = 8;

interface Position {
  top: number;
  left: number;
  side: TooltipSide;
}

const OPPOSITE: Record<TooltipSide, TooltipSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** Where the bubble goes: beside the trigger on `side`, flipped when it would leave the window, and kept inside the window along the other axis. */
function place(trigger: DOMRect, tip: DOMRect, side: TooltipSide): Position {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const room: Record<TooltipSide, boolean> = {
    top: trigger.top - tip.height - GAP >= EDGE,
    bottom: trigger.bottom + tip.height + GAP <= vh - EDGE,
    left: trigger.left - tip.width - GAP >= EDGE,
    right: trigger.right + tip.width + GAP <= vw - EDGE,
  };
  const use = room[side] ? side : room[OPPOSITE[side]] ? OPPOSITE[side] : side;
  let top: number;
  let left: number;
  if (use === "top" || use === "bottom") {
    top = use === "top" ? trigger.top - tip.height - GAP : trigger.bottom + GAP;
    left = trigger.left + trigger.width / 2 - tip.width / 2;
  } else {
    left = use === "left" ? trigger.left - tip.width - GAP : trigger.right + GAP;
    top = trigger.top + trigger.height / 2 - tip.height / 2;
  }
  left = Math.max(EDGE, Math.min(left, vw - tip.width - EDGE));
  top = Math.max(EDGE, Math.min(top, vh - tip.height - EDGE));
  return { top, left, side: use };
}

/**
 * A small label that names or explains a control. Opens after the pointer rests (mouse and pen only, never on touch) or at once on
 * KEYBOARD focus; closes on leave, blur, Escape, scroll or press. The bubble is drawn in a portal with `position: fixed`, so a scrolling
 * or clipped parent (a sidebar, a table) never cuts it. It is not interactive and never takes focus: do not put anything a person must
 * act on inside it. While open, the control gets `aria-describedby` pointing at it; a `title` on the control (an `IconButton` has one) is
 * removed, because the native tooltip would double this one.
 */
export function Tooltip({ content, side = "top", delay = 350, disabled = false, openOnPress = false, describe = true, className, children }: TooltipProps) {
  const id = useId();
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Whether the press that is being completed started on an OPEN bubble (then its click closes it instead of opening it again).
  const pressedWhileOpen = useRef(false);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const close = useCallback(() => {
    clear();
    setOpen(false);
    setPosition(null);
  }, [clear]);
  const openAfter = useCallback(
    (ms: number) => {
      if (disabled) return;
      clear();
      if (ms <= 0) setOpen(true);
      else timer.current = setTimeout(() => setOpen(true), ms);
    },
    [clear, disabled],
  );

  useEffect(() => clear, [clear]);

  // The native tooltip of the control would double ours.
  useEffect(() => {
    wrapperRef.current?.firstElementChild?.removeAttribute("title");
  });

  // The control describes itself with the bubble while it is open (set on the DOM node: the control is the caller's element, not ours).
  useEffect(() => {
    const control = wrapperRef.current?.firstElementChild;
    if (!open || !control || !describe) return;
    const before = control.getAttribute("aria-describedby");
    control.setAttribute("aria-describedby", before ? `${before} ${id}` : id);
    return () => {
      if (before) control.setAttribute("aria-describedby", before);
      else control.removeAttribute("aria-describedby");
    };
  }, [open, id, describe]);

  // Measure after the bubble is in the DOM (invisible until placed), then place it.
  useLayoutEffect(() => {
    if (!open || !wrapperRef.current || !tipRef.current) return;
    const next = place(wrapperRef.current.getBoundingClientRect(), tipRef.current.getBoundingClientRect(), side);
    setPosition(next);
  }, [open, side, content]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    // A tap elsewhere closes a tooltip that a tap opened.
    const onOutside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !wrapperRef.current?.contains(event.target)) close();
    };
    document.addEventListener("keydown", onKey);
    if (openOnPress) document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open, close, openOnPress]);

  function onFocus(event: FocusEvent<HTMLSpanElement>) {
    // Keyboard focus only: a click also focuses a button, and the tip would pop up under the finger.
    let keyboard = true;
    try {
      keyboard = (event.target as HTMLElement).matches(":focus-visible");
    } catch {
      // an old browser without :focus-visible: treat it as keyboard focus
    }
    if (keyboard) openAfter(0);
  }

  return (
    <>
      <span
        ref={wrapperRef}
        className={cn("inline-flex", className)}
        onPointerEnter={(event: PointerEvent<HTMLSpanElement>) => {
          if (event.pointerType !== "touch") openAfter(delay);
        }}
        onPointerLeave={(event: PointerEvent<HTMLSpanElement>) => {
          // A touch "leaves" the moment the finger lifts, before the tap's click: that must not close a tooltip the tap is about to open.
          if (openOnPress && event.pointerType === "touch") return;
          close();
        }}
        onPointerDown={() => {
          pressedWhileOpen.current = open;
          close();
        }}
        onClick={
          openOnPress
            ? () => {
                if (!pressedWhileOpen.current && !disabled) setOpen(true);
                pressedWhileOpen.current = false;
              }
            : undefined
        }
        onFocus={onFocus}
        onBlur={close}
      >
        {children}
      </span>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={tipRef}
              id={id}
              role="tooltip"
              data-side={position?.side ?? side}
              style={{ top: position?.top ?? 0, left: position?.left ?? 0, visibility: position ? "visible" : "hidden" }}
              className="pop-in pointer-events-none fixed z-[90] max-w-xs rounded-lg bg-ink px-2.5 py-1.5 text-xs leading-snug font-medium text-canvas shadow-lg"
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
