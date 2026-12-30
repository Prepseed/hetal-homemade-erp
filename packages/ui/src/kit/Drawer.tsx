"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "./Button";
import { trapTab, useDialogFocus, useInertBackground } from "./dialogFocus";
import { useBodyScrollLock } from "./Modal";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  /** Which edge it slides in from. Defaults to "left" (the mobile nav use case). */
  side?: "left" | "right";
  /** Heading shown in the panel header; also the dialog's accessible name. */
  title?: ReactNode;
  /** Tailwind width class of the panel from `sm` up. Defaults to `w-72`, capped at 85% of the viewport. On a phone it is a full-width sheet. */
  width?: string;
  /** Applied to the ROOT wrapper, so callers can add breakpoint visibility such as `md:hidden`. */
  className?: string;
  /** Accessible name used when there is no visible `title`. Defaults to "Side panel". */
  ariaLabel?: string;
  /** Accessible name of the X button. Defaults to "Close". */
  closeLabel?: string;
  children?: ReactNode;
}

/**
 * Slide-in side panel with a dimmed backdrop. Stays mounted so the open/close can be a CSS transition; while closed it
 * is `inert` (unfocusable, hidden from assistive tech, not clickable), so the hidden links can't be tabbed to.
 * While open it is a modal dialog like `Modal` (the focus logic is shared, see ./dialogFocus): Tab / Shift+Tab stay inside the panel, the page behind is
 * `inert` (not focusable, not clickable, hidden from assistive tech; the toast regions are exempt), page scroll is locked, Esc and a backdrop click close it,
 * focus moves into the panel on open and back to the opener on close.
 *
 * Esc is a React `onKeyDown` on the root rather than a `document` listener so a Modal or popover opened from inside the
 * drawer (React-tree descendants, even though portaled) consumes Esc first and only closes itself.
 *
 * The scroll lock and focus handling follow `open`, not visibility: if you hide it at a breakpoint with `className`
 * (e.g. `md:hidden`), close it when the viewport crosses that breakpoint.
 */
export function Drawer({ open, onClose, side = "left", title, width = "w-72", className, ariaLabel = "Side panel", closeLabel = "Close", children }: DrawerProps) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(open);
  // The panel is focusable-but-not-tabbable; by the time this effect runs `inert` has just been removed, so focus() succeeds. ORDER matters: the opener is read
  // by the first hook, before the second one makes the page (and so the opener) inert.
  useDialogFocus(open, panelRef);
  useInertBackground(open, rootRef);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.stopPropagation();
      onClose();
    } else if (event.key === "Tab") {
      trapTab(event, panelRef.current, event.currentTarget);
    }
  }

  const fromLeft = side === "left";

  return (
    <div
      ref={rootRef}
      // Focusable (not tabbable) so a click on the backdrop leaves focus inside the root and Esc still works.
      tabIndex={open ? -1 : undefined}
      onKeyDown={onKeyDown}
      inert={!open}
      aria-hidden={!open}
      className={cn("fixed inset-0 z-50 outline-none", !open && "pointer-events-none", className)}
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        // `--scrim` is the theme's dimming colour. Opening is the shared 200 ms standard ease, closing the shorter 120 ms exit (like Modal).
        className={cn(
          "absolute inset-0 bg-(--scrim) backdrop-blur-sm transition-opacity motion-reduce:transition-none",
          open ? "opacity-100 duration-(--motion-base) ease-(--ease-standard)" : "opacity-0 duration-(--motion-fast) ease-(--ease-exit)",
        )}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        tabIndex={-1}
        className={cn(
          "absolute inset-y-0 flex max-w-[85%] flex-col bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-xl outline-none transition-transform motion-reduce:transition-none max-sm:w-full max-sm:max-w-full",
          width,
          fromLeft ? "left-0" : "right-0",
          // Arrives on the emphasized curve in 200 ms, leaves on the exit curve in 120 ms (the shared motion tokens, see tokens.css).
          open ? "translate-x-0 duration-(--motion-base) ease-(--ease-emphasized)" : cn("duration-(--motion-fast) ease-(--ease-exit)", fromLeft ? "-translate-x-full" : "translate-x-full"),
        )}
      >
        <div className={cn("flex items-center gap-2 px-4 py-3", title ? "justify-between border-b border-slate-200" : "justify-end")}>
          {title ? (
            <h2 id={titleId} className="min-w-0 truncate text-base font-semibold text-slate-900">
              {title}
            </h2>
          ) : null}
          <IconButton label={closeLabel} icon={<X size={18} />} size="sm" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3">{children}</div>
      </div>
    </div>
  );
}
