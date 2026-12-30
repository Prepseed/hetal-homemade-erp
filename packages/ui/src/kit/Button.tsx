import { forwardRef, useId, type ButtonHTMLAttributes, type ComponentType, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { DisabledReason } from "./DisabledReason";
import { Spinner } from "./Spinner";

/**
 * Shape accepted wherever a component takes an icon (`icon={Inbox}`). Structurally satisfied by every lucide-react
 * icon, but also by any custom SVG component that accepts `size`/`className`.
 * Note: a component reference is not serialisable, so a Server Component can pass it only to another
 * Server Component (EmptyState, Card, Detail*); client components such as Combobox need it set from a client file.
 */
export type IconComponent = ComponentType<{ size?: number | string; className?: string }>;

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

// Icon sizes are enforced here (`[&>svg]`), not left to each caller: 16 px inline (18 on the large size), stroke 1.75, whatever `size={...}` was passed.
// Pressed = a 2 % shrink on an enabled button; hover and press use the shared motion tokens (120 ms, standard curve).
const BASE =
  "inline-flex max-w-full shrink-0 items-center justify-center rounded-control font-semibold whitespace-nowrap " +
  "transition-[color,background-color,border-color,box-shadow,transform] duration-(--motion-fast) ease-(--ease-standard) " +
  "enabled:active:scale-[.98] " +
  "focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 focus-visible:outline-none " +
  "disabled:cursor-not-allowed disabled:opacity-60 [&>svg]:shrink-0 [&>svg]:stroke-[1.75] " +
  // A finger needs 44 px (WCAG 2.5.8 / platform guidance); a mouse keeps the compact sizes below. `pointer-coarse` = the primary input is a touch screen.
  "pointer-coarse:min-h-11";

const VARIANTS: Record<ButtonVariant, string> = {
  // Logo yellow with the logo's black on top: white on yellow would not be readable.
  primary: "bg-brand-500 text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_1px_2px_rgb(160_90_0/0.25)] hover:bg-brand-400 hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_6px_16px_-6px_rgb(201_106_6/0.55)] active:bg-brand-400 disabled:hover:bg-brand-500",
  secondary: "border border-border-control bg-surface text-slate-700 shadow-xs hover:bg-slate-50 hover:text-ink active:bg-slate-100 disabled:hover:bg-surface",
  danger: "bg-red-600 text-on-danger shadow-xs hover:bg-red-700 active:bg-red-700 focus-visible:ring-red-500 disabled:hover:bg-red-600",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900 active:bg-slate-200 disabled:hover:bg-transparent",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "gap-1.5 px-3 py-1.5 text-xs [&>svg]:size-4",
  // A long label wraps on a phone rather than running off the screen (small buttons sit in tables and stay on one line).
  md: "gap-1.5 px-3 py-1.5 text-sm [&>svg]:size-4 max-sm:whitespace-normal",
  lg: "gap-2 px-5 py-2.5 text-base [&>svg]:size-[18px] max-sm:whitespace-normal",
};

// Icon-only buttons are square so a row of them lines up regardless of the glyph.
const ICON_SIZES: Record<ButtonSize, string> = {
  sm: "h-8 w-8 pointer-coarse:min-w-11 [&>svg]:size-4",
  md: "h-9 w-9 pointer-coarse:min-w-11 [&>svg]:size-[18px]",
  lg: "h-11 w-11 [&>svg]:size-5",
};

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  /** Square padding-free sizing for icon-only buttons (no padding classes means no conflict to resolve without tailwind-merge). */
  iconOnly?: boolean;
  className?: string;
}

/**
 * Class string for the button look, exported so a `next/link` can be styled as a button
 * (`<Link href="/x" className={buttonClassName({ variant: "secondary" })}>`) without nesting a button in an anchor.
 */
export function buttonClassName({ variant = "primary", size = "md", fullWidth, iconOnly, className }: ButtonStyleOptions = {}): string {
  return cn(BASE, VARIANTS[variant], iconOnly ? ICON_SIZES[size] : SIZES[size], fullWidth && "w-full", className);
}

// The classes that decide where the button sits in its row (stretch, full width, hidden at a breakpoint), with or without a breakpoint prefix.
const LAYOUT_CLASS = /^(?:(?:max-)?(?:sm|md|lg|xl|2xl):)?(?:flex-1|w-full|hidden)$/;

/** The layout classes of a caller's `className`: with a `disabledReason` the button sits inside a wrapper, and these must reach the wrapper, not only the button. */
function layoutClassesOf(className: string | undefined): string | undefined {
  const picked = className?.split(/\s+/).filter((c) => LAYOUT_CLASS.test(c)).join(" ");
  return picked || undefined;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Visual style. Defaults to "primary". */
  variant?: ButtonVariant;
  /** Defaults to "md". */
  size?: ButtonSize;
  /** Shows a spinner in place of `leftIcon`, disables the button and sets `aria-busy`. The label stays so the width doesn't jump. */
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
  /**
   * Why the button is disabled, as a sentence the person can act on ("Choose a leave type first"). Used only while the `disabled` prop is true. It is
   * then shown to everyone, not only on hover: on hover, on keyboard focus (Tab stops on the disabled button's box), on a tap, and as an
   * `aria-describedby` description for a screen reader. A primary action that is disabled for a reason the person can fix should always carry one; for
   * a reason that matters a lot, also print it as visible text next to the button. Absent: `disabled` behaves exactly as before.
   */
  disabledReason?: string;
}

/**
 * Standard button. `type` defaults to "button" (not the HTML default "submit") so a button inside a `<form>`
 * never submits by accident - pass `type="submit"` explicitly. Forwards its ref to the `<button>`.
 * Server-component compatible (the reason box of `disabledReason` is a small client component it renders).
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, leftIcon, rightIcon, fullWidth, className, type = "button", disabled, disabledReason, children, "aria-describedby": ariaDescribedBy, ...rest },
  ref,
) {
  const reasonId = useId();
  const reason = disabled && disabledReason ? disabledReason : null;
  const button = (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-describedby={reason ? [ariaDescribedBy, reasonId].filter(Boolean).join(" ") : ariaDescribedBy}
      // With a reason the box around the button receives the pointer (hover / tap), not the disabled button.
      // With a reason the button also fills the box around it, so the box's own width (stretched on a phone by the caller's `flex-1`) is the button's.
      className={buttonClassName({ variant, size, fullWidth, className: reason ? cn(className, "w-full pointer-events-none") : className })}
      {...rest}
    >
      {loading ? <Spinner size={size === "sm" ? "xs" : "sm"} label={false} /> : leftIcon}
      {children}
      {rightIcon}
    </button>
  );
  if (!reason) return button;
  return (
    <DisabledReason reason={reason} id={reasonId} fullWidth={fullWidth} className={layoutClassesOf(className)}>
      {button}
    </DisabledReason>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> {
  /** Required accessible name; also shown as the native tooltip (`title`). */
  label: string;
  /** The glyph, e.g. `<Pencil size={16} />`. */
  icon: ReactNode;
  /** Defaults to "ghost" - icon-only buttons are usually secondary chrome, unlike `Button` which defaults to primary. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

/** Square icon-only button. `label` is mandatory so it can never ship without an accessible name. Forwards its ref. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = "ghost", size = "md", loading = false, className, type = "button", disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClassName({ variant, size, iconOnly: true, className })}
      {...rest}
    >
      {loading ? <Spinner size={size === "sm" ? "xs" : "sm"} label={false} /> : icon}
    </button>
  );
});
