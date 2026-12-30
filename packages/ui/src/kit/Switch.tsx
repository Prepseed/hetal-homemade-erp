"use client";

import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { useFieldControl } from "./fieldContext";

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange" | "type" | "role" | "children"> {
  /** Controlled on/off state. */
  checked: boolean;
  /** Called with the NEXT state (not an event). */
  onChange: (checked: boolean) => void;
  /** Visible label to the right of the switch; clicking it toggles. Omit only if you pass `aria-label`. */
  label?: ReactNode;
  /** Sets `aria-invalid` (outlines the track in red). Inside a `<Field error>` it is set for you. */
  invalid?: boolean;
  /** "sm" is a compact track (for a switch that sits on a label line); the default is the normal size. */
  size?: "md" | "sm";
}

/**
 * On/off toggle (`role="switch"`). Space/Enter toggle via the native button behaviour. Forwards its ref to the `<button>`.
 * Both states have a 3:1 edge against the surface (WCAG 1.4.11): "on" is the brand-600 track, "off" is a sunken track with a `border-control` outline
 * and a thumb of the same grey (the old light-grey track was 1.5:1). On a phone the hit area grows to 44 px without moving anything.
 */
export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  { checked, onChange, label, invalid, size = "md", disabled, className, id, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy, "aria-labelledby": ariaLabelledBy, ...rest },
  ref,
) {
  const autoId = useId();
  const aria = useFieldControl({ invalid, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy });
  const labelId = `${autoId}-label`;
  const hasLabel = label !== undefined && label !== null;

  const control = (
    <button
      ref={ref}
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-invalid={aria["aria-invalid"]}
      aria-describedby={aria["aria-describedby"]}
      aria-labelledby={ariaLabelledBy ?? (hasLabel ? labelId : undefined)}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 items-center rounded-full", size === "sm" ? "h-4 w-7" : "h-6 w-11",
        " transition-colors duration-(--motion-base) ease-(--ease-standard) motion-reduce:transition-none",
        "focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        // A bigger touch target on a phone: an invisible 44 px-tall box around the 24 px track.
        "pointer-coarse:before:absolute pointer-coarse:before:-inset-x-1 pointer-coarse:before:-inset-y-2.5 pointer-coarse:before:content-['']",
        checked ? "bg-brand-600" : "bg-surface-sunken inset-ring-1 inset-ring-border-control enabled:hover:inset-ring-slate-500",
        aria["aria-invalid"] === true && "ring-2 ring-red-600 ring-offset-1",
        !disabled && "cursor-pointer",
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block rounded-full shadow-xs transition-[transform,background-color] duration-(--motion-base) ease-(--ease-emphasized) motion-reduce:transition-none",
          size === "sm" ? "h-3 w-3" : "h-5 w-5",
          checked ? (size === "sm" ? "translate-x-3.5 bg-white" : "translate-x-5.5 bg-white") : "translate-x-0.5 bg-border-control",
        )}
      />
    </button>
  );

  if (!hasLabel) return control;

  return (
    <span className={cn("inline-flex items-center pr-3 pointer-coarse:min-h-11", size === "sm" ? "gap-2" : "gap-3")}>
      {control}
      {/* A sibling span (not a wrapping <label>) so the button is named via aria-labelledby and the click target is explicit. */}
      <span
        id={labelId}
        onClick={disabled ? undefined : () => onChange(!checked)}
        className={cn("text-sm select-none", disabled ? "cursor-not-allowed text-slate-400" : "cursor-pointer text-slate-700")}
      >
        {label}
      </span>
    </span>
  );
});
