"use client";

import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "../lib/cn";
import { useFieldControl } from "./fieldContext";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Marks the control invalid: sets `aria-invalid`, which the `.input` class styles with a red border/ring. Inside a `<Field error>` it is set for you. */
  invalid?: boolean;
}

/**
 * Text-like input (text, email, tel, number, date, password...). Styling, focus ring, disabled and invalid states
 * all come from the shared `.input` class (src/app/styles/components.css). Inside a `<Field>` it is linked to the field's hint / error line
 * (`aria-describedby`) and flagged `aria-invalid` while that Field shows an error. Forwards its ref to the `<input>`.
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, className, type = "text", "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy, ...rest },
  ref,
) {
  const aria = useFieldControl({ invalid, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy });
  return <input ref={ref} type={type} aria-invalid={aria["aria-invalid"]} aria-describedby={aria["aria-describedby"]} className={cn("input", className)} {...rest} />;
});
