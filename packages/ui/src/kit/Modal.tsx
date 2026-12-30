"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "./Button";
import { trapTab, useDialogFocus } from "./dialogFocus";
import { usePresence } from "./usePresence";

export type ModalSize = "sm" | "md" | "lg" | "xl" | "full";

// "md" (default) fits a handful of stacked fields. "xl" is for forms with a repeatable line-item table (orders,
// invoices, goods receipts) whose per-line inputs get unreadably narrow below ~56rem.
const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-4xl",
  full: "sm:max-w-7xl",
};

// ---------------------------------------------------------------------------------------------------------------
// Body scroll lock. Reference-counted at module level: a Modal opened on top of a Drawer (or another Modal) must not
// unlock the page when the *first* of them closes, which a per-component save/restore of `overflow` would do.
// ---------------------------------------------------------------------------------------------------------------
let lockCount = 0;
let restoreBodyStyles: (() => void) | null = null;

function lockBodyScroll() {
  lockCount += 1;
  if (lockCount > 1) return;
  const { body, documentElement } = document;
  const previousOverflow = body.style.overflow;
  const previousPaddingRight = body.style.paddingRight;
  // Hiding the scrollbar widens the layout; pad by its width so the page behind the backdrop doesn't jump sideways.
  const scrollbarWidth = window.innerWidth - documentElement.clientWidth;
  body.style.overflow = "hidden";
  if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
  restoreBodyStyles = () => {
    body.style.overflow = previousOverflow;
    body.style.paddingRight = previousPaddingRight;
  };
}

function unlockBodyScroll() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount > 0) return;
  restoreBodyStyles?.();
  restoreBodyStyles = null;
}

/** Locks page scroll while `active`. Reference-counted, so overlapping overlays (Modal + Drawer) are safe. */
export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    lockBodyScroll();
    return unlockBodyScroll;
  }, [active]);
}

const subscribeNoop = () => () => {};

/**
 * `true` on the client after hydration, `false` on the server and during the hydration render. This is the
 * hydration-safe way to gate `document.body` portals without a setState-in-effect.
 */
function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Muted line under the title; also wired to `aria-describedby`. */
  description?: ReactNode;
  children?: ReactNode;
  /** Sticky footer row, right-aligned (usually Cancel / Save buttons). */
  footer?: ReactNode;
  /** Max width from the `sm` breakpoint up; always a full-width sheet below it. Defaults to "md". */
  size?: ModalSize;
  /**
   * Which edge the sheet comes from on a phone. "bottom" (default) is where the thumb is; "top" for a box that is typed into
   * with results under it (search), which the on-screen keyboard would otherwise cover.
   */
  phone?: "bottom" | "top";
  /**
   * When true (default) Esc, a backdrop click and the X button close the modal. Set false for a flow that must be
   * finished through its own footer buttons - the X is then hidden too, so there is no dead control.
   */
  dismissible?: boolean;
  /** Accessible name of the X button. Defaults to "Close". */
  closeLabel?: string;
  /** Extra classes for the full-screen overlay root (e.g. `md:hidden` to make it a mobile-only sheet). */
  className?: string;
}

/**
 * Dialog portaled to `<body>`. A bottom sheet on mobile, a centered card from `sm` up. Locks page scroll, traps Tab,
 * closes on Esc/backdrop (see `dismissible`), and restores focus to the element that had it before opening.
 *
 * Esc is handled with a React `onKeyDown` on the overlay (not a `document` listener) on purpose: React bubbles synthetic
 * events up the *component* tree even through portals, so a Combobox/DropdownMenu panel inside the dialog can consume
 * Esc with `stopPropagation()` and close just itself, and a Modal opened from inside another Modal's tree closes first.
 *
 * Motion: the backdrop fades and the panel scales up from .96 (a sheet rising 24 px on a phone) in 200 ms; closing runs the shorter exit (120 ms) while the
 * dialog stays mounted (`usePresence`). The content shown during the exit is the last one shown while open, so a parent that clears its data on close does
 * not make the dialog collapse mid-fade. Scroll lock, focus return and Esc end the moment `open` turns false, not when the exit finishes.
 */
export function Modal({ open, ...props }: ModalProps) {
  const isClient = useIsClient();
  const { mounted, state } = usePresence(open);
  // The props of the last render in which the dialog was open (derived state, see the React docs on "storing information from previous renders").
  const [held, setHeld] = useState(props);
  if (open && !sameProps(held, props)) setHeld(props);
  if (!mounted || !isClient) return null;
  // Portaled to <body>: a modal that opens a second modal would otherwise render the inner one as a DOM descendant of
  // the outer one. Both use `position: fixed` + z-50, and inside the outer's `overflow-y-auto` body the inner can end up
  // clipped or painted behind. As siblings at the top level, later-mounted (= later in DOM) simply stacks on top.
  return createPortal(<ModalLayer {...(open ? props : held)} state={state} />, document.body);
}

function sameProps(a: Omit<ModalProps, "open">, b: Omit<ModalProps, "open">): boolean {
  const keys = Object.keys(a) as (keyof typeof a)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

// Mounted from the moment the dialog opens until its exit animation has finished (see `Modal`), so every open is a fresh mount: the
// focus-restore capture and the effects below need no reset logic. `state` is "closed" during the exit: everything interactive stops then.
function ModalLayer({
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  phone = "bottom",
  dismissible = true,
  closeLabel = "Close",
  className,
  state,
}: Omit<ModalProps, "open"> & { state: "open" | "closed" }) {
  const active = state === "open";
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Remembers whether the current press started on the backdrop, so dragging a text selection from inside the dialog
  // and releasing over the backdrop doesn't count as a backdrop click.
  const pressStartedOnBackdrop = useRef(false);
  // Captured in the initial render (before commit) because an `autoFocus` child steals focus during commit, i.e. before
  // any effect could read the original `document.activeElement`.
  const [returnFocusTo] = useState<Element | null>(() => document.activeElement);

  useBodyScrollLock(active);

  // Focus goes into the dialog (an `autoFocus` field inside it wins) and comes back to the opener when it closes: shared with Drawer (./dialogFocus).
  useDialogFocus(active, panelRef, returnFocusTo);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!active) return;
    if (event.key === "Escape" && !event.defaultPrevented) {
      // Always swallow Esc so it can't also close an outer layer, even when this one isn't dismissible.
      event.stopPropagation();
      if (dismissible) onClose();
    } else if (event.key === "Tab") {
      trapTab(event, panelRef.current, event.currentTarget);
    }
  }

  return (
    <div
      role="presentation"
      data-state={state}
      // While it fades out the dialog is still in the DOM but no longer a dialog: nothing in it can be focused or clicked.
      inert={!active}
      // Focusable (not tabbable) so a click on the backdrop leaves focus inside the overlay and Esc keeps working.
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        pressStartedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (active && dismissible && pressStartedOnBackdrop.current && event.target === event.currentTarget) onClose();
      }}
      // The overlay is itself the backdrop, so `event.target === currentTarget` identifies backdrop clicks. `--scrim` is the theme's dimming colour.
      className={cn("modal-backdrop fixed inset-0 z-50 flex justify-center bg-(--scrim) outline-none backdrop-blur-sm sm:items-center", phone === "top" ? "items-start" : "items-end", className)}
    >
      <div
        ref={panelRef}
        role="dialog"
        data-state={state}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          "modal-panel relative flex max-h-[92dvh] w-full min-w-0 flex-col bg-surface-raised shadow-xl ring-1 ring-border outline-none sm:m-4 sm:max-h-[90dvh] sm:rounded-sheet",
          phone === "top" ? "rounded-b-sheet max-sm:pt-[env(safe-area-inset-top)]" : "rounded-t-sheet",
          SIZE_CLASSES[size],
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-sm text-slate-500">
                {description}
              </p>
            ) : null}
          </div>
          {dismissible ? <IconButton label={closeLabel} icon={<X size={18} />} size="sm" onClick={onClose} className="-mt-0.5 -mr-1.5" /> : null}
        </div>
        {/* min-h-0 lets this flex child shrink below its content height so the body scrolls instead of overflowing the sheet. */}
        {/* At the bottom of the screen the last line clears the home indicator. */}
        <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3", !footer && phone === "bottom" && "max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]")}>{children}</div>
        {footer ? (
          // On a phone the buttons share the width of the sheet.
          <div className={cn("flex flex-wrap justify-end gap-2 border-t border-slate-200 px-4 py-2.5 max-sm:*:flex-1", phone === "bottom" && "max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]")}>{footer}</div>
        ) : null}
      </div>
    </div>
  );
}
