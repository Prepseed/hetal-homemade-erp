"use client";

import { forwardRef, type TextareaHTMLAttributes } from "react";
import { cn } from "../lib/cn";
import { useFieldControl } from "./fieldContext";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Marks the control invalid: sets `aria-invalid`, which the `.input` class styles with a red border/ring. Inside a `<Field error>` it is set for you. */
  invalid?: boolean;
}

/** Multi-line text input using the shared `.input` class. 3 rows by default, vertically resizable. Reads the surrounding `<Field>` like `Input`. Forwards its ref. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, className, rows = 3, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy, ...rest },
  ref,
) {
  const aria = useFieldControl({ invalid, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy });
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={aria["aria-invalid"]}
      aria-describedby={aria["aria-describedby"]}
      className={cn("input resize-y", className)}
      {...rest}
    />
  );
});
