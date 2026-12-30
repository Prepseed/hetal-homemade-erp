import { LoaderCircle } from "lucide-react";
import { cn } from "../lib/cn";

export type SpinnerSize = "xs" | "sm" | "md" | "lg";

const PIXELS: Record<SpinnerSize, number> = { xs: 12, sm: 16, md: 20, lg: 32 };

export interface SpinnerProps {
  /** Icon size. Defaults to "md" (20px). */
  size?: SpinnerSize;
  className?: string;
  /**
   * Screen-reader text announced via `role="status"`. Pass `false` when the spinner sits inside something that
   * already announces busy state (e.g. `<Button loading>` sets `aria-busy`) so it is not read out twice.
   */
  label?: string | false;
}

/**
 * Indeterminate loading indicator. Inherits `currentColor`, so colour it with a text class
 * (`<Spinner className="text-brand-700" />`). Server-component compatible.
 */
export function Spinner({ size = "md", className, label = "Loading" }: SpinnerProps) {
  const icon = <LoaderCircle size={PIXELS[size]} aria-hidden="true" className={cn("animate-spin", label === false && className)} />;
  if (label === false) return icon;
  return (
    <span role="status" className={cn("inline-flex items-center", className)}>
      {icon}
      <span className="sr-only">{label}</span>
    </span>
  );
}
