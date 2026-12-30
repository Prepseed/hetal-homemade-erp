"use client";

import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { useFieldControl } from "./fieldContext";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Inline label, rendered inside a wrapping `<label>` so the whole row is clickable. Omit it only if you pass `aria-label`. */
  label?: ReactNode;
  /** Marks the control invalid: sets `aria-invalid` (outlined in red). Inside a `<Field error>` it is set for you. */
  invalid?: boolean;
  /** Class for the wrapping `<label>` (layout/spacing). `className` goes to the `<input>`. */
  wrapperClassName?: string;
}

/**
 * Checkbox with an inline label. Drawn with the shared `.checkbox` class (src/app/styles/components.css): a 16 px box whose edge is `border-control`
 * (3:1 against the surface in both themes), a brand fill and a logo-black tick when checked, a bar when `indeterminate`, `forced-colors` aware.
 * The label row is at least 44 px tall on a phone. Forwards its ref to the `<input>`.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, invalid, className, wrapperClassName, disabled, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy, ...rest },
  ref,
) {
  const aria = useFieldControl({ invalid, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy });
  const input = (
    <input
      ref={ref}
      type="checkbox"
      disabled={disabled}
      aria-invalid={aria["aria-invalid"]}
      aria-describedby={aria["aria-describedby"]}
      className={cn("checkbox", className)}
      {...rest}
    />
  );

  if (label === undefined || label === null) return input;

  return (
    <label
      className={cn(
        // A block of its own width: two in a row stack instead of running into each other. A flex or grid parent still places them.
        "flex w-fit items-start gap-2 text-sm text-slate-700 pointer-coarse:min-h-11 pointer-coarse:items-center",
        disabled ? "cursor-not-allowed text-slate-400" : "cursor-pointer",
        wrapperClassName,
      )}
    >
      {/* mt-0.5 optically aligns the 16px box with the first line of 14px text (not on a phone, where the row is centred). */}
      <span className="mt-0.5 inline-flex pointer-coarse:mt-0">{input}</span>
      <span>{label}</span>
    </label>
  );
});
