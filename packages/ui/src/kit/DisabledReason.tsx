"use client";

import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { Tooltip } from "./Tooltip";

export interface DisabledReasonProps {
  /** The reason, as a sentence a person can act on: "Fill in the start date first". */
  reason: string;
  /** Id the disabled control points at with `aria-describedby`. */
  id: string;
  /** The wrapper is as wide as its container (for a full-width button). */
  fullWidth?: boolean;
  /** Layout classes for the box (stretch on a phone, hidden at a breakpoint): `Button` passes the ones of its own `className`, so the box lays out as the button would have. */
  className?: string | undefined;
  /** The disabled control. */
  children: ReactNode;
}

/**
 * Explains a disabled control, for everyone. A disabled button cannot take focus and a touch screen has no hover, so a plain `title` or hover tooltip
 * reaches almost nobody. This wraps the control in a focusable box instead: the reason shows on hover, on keyboard focus (Tab lands on the box) and on
 * a tap (a second tap or a tap elsewhere hides it), and it is also in the DOM as hidden text that the control and the box point at with
 * `aria-describedby`, so a screen reader reads it whichever way it reaches the button. The control inside must not take pointer events (`Button` adds
 * `pointer-events-none` itself) so the press lands on this box. Used by `Button` through `disabledReason`; rarely needed directly.
 */
export function DisabledReason({ reason, id, fullWidth = false, className, children }: DisabledReasonProps) {
  return (
    <Tooltip content={reason} openOnPress describe={false} className={cn(fullWidth && "flex w-full", className)}>
      <span
        tabIndex={0}
        aria-describedby={id}
        className={cn(
          "min-w-0 flex-1 cursor-not-allowed rounded-control focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 focus-visible:outline-none",
          fullWidth ? "flex w-full" : "inline-flex",
        )}
      >
        {children}
        <span id={id} hidden>
          {reason}
        </span>
      </span>
    </Tooltip>
  );
}
