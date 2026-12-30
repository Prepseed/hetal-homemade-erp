"use client";

import { useState, type InputHTMLAttributes } from "react";
import { cn } from "../lib/cn";
import { useFieldControl } from "./fieldContext";

export interface CodeInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "maxLength" | "type"> {
  value: string;
  onChange(value: string): void;
  /** Called with the code as soon as the last box is filled. */
  onComplete?(value: string): void;
  length?: number;
  invalid?: boolean;
}

/**
 * A short number code, one box for each digit. There is one real field, laid unseen over the boxes, so typing, Backspace,
 * pasting "123 456" and the phone's own "fill in the code" work as in any text box, and a screen reader hears one field.
 */
export function CodeInput({ value, onChange, onComplete, length = 6, invalid, className, onFocus, onBlur, "aria-invalid": ariaInvalid, "aria-describedby": describedBy, ...rest }: CodeInputProps) {
  const aria = useFieldControl({ invalid, "aria-invalid": ariaInvalid, "aria-describedby": describedBy });
  const [focused, setFocused] = useState(false);
  /** The box the next digit goes into (the last one, once all are filled). */
  const at = Math.min(value.length, length - 1);
  const toEnd = (input: HTMLInputElement) => input.setSelectionRange(input.value.length, input.value.length);

  return (
    <div className={cn("relative", className)}>
      <div aria-hidden className="grid gap-2" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
        {Array.from({ length }, (_, i) => (
          <span
            key={i}
            data-box
            className={cn(
              "grid h-12 place-items-center rounded-control border bg-surface text-xl font-semibold text-slate-900 tabular-nums shadow-xs transition-[border-color,box-shadow]",
              aria.invalid ? "border-red-600" : "border-border-control",
              focused && i === at && "border-brand-600 ring-4 ring-brand-100",
            )}
          >
            {value[i] ?? (focused && i === at ? <span className="h-6 w-px animate-pulse bg-slate-900" /> : null)}
          </span>
        ))}
      </div>
      <input
        {...rest}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-invalid={aria["aria-invalid"]}
        aria-describedby={aria["aria-describedby"]}
        // 1rem: a phone zooms the page into a field with smaller text.
        className="absolute inset-0 h-full w-full cursor-text text-base opacity-0"
        value={value}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, length);
          if (digits === value) return;
          onChange(digits);
          if (digits.length === length) onComplete?.(digits);
        }}
        // The cursor cannot be seen, so it stays at the end: the next digit always lands in the next box.
        onClick={(e) => toEnd(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "Home") e.preventDefault();
        }}
        onFocus={(e) => {
          setFocused(true);
          toEnd(e.currentTarget);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
      />
    </div>
  );
}
