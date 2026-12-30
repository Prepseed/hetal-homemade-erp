import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { resolveStatus, type StatusScope, type StatusTone } from "./statusTones";

export type { StatusScope, StatusTone } from "./statusTones";

// Full literal class strings (not built from `tone`) so Tailwind's scanner can see every utility.
// The colours come from the --color-status-* tokens (src/app/styles/tokens.css), so re-branding and dark mode stay in one place.
const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: "bg-status-neutral-bg text-status-neutral-fg",
  info: "bg-status-info-bg text-status-info-fg",
  active: "bg-status-active-bg text-status-active-fg",
  success: "bg-status-success-bg text-status-success-fg",
  warning: "bg-status-warning-bg text-status-warning-fg",
  error: "bg-status-error-bg text-status-error-fg",
};

interface StatusBadgeBase {
  className?: string;
  /**
   * A small dot before the words. Off by default for a badge given a `tone` and children (they look as they always did); ON by default when the badge
   * is given a `status` word, so a status looks the same everywhere. The dot is decoration: the words always carry the meaning.
   */
  dot?: boolean;
}

/** Today's form: you choose the tone and write the words. Unchanged. */
interface StatusBadgeWithTone extends StatusBadgeBase {
  /** Semantic tone - never a hard-coded colour, so status styling stays consistent app-wide. Defaults to "neutral". */
  tone?: StatusTone;
  status?: undefined;
  scope?: undefined;
  children: ReactNode;
}

/** The status form: give the status word, the tone and the short label come from `statusTones.ts` (one map for the whole app). */
interface StatusBadgeWithStatus extends StatusBadgeBase {
  /** A status word as the database or the module has it ("on_hold", "Pending", "no-show"). Unknown words are neutral. */
  status: string;
  /** Only where the same word means something else (`"flag"`, `"stage"`): see `StatusScope`. */
  scope?: StatusScope;
  /** Force a tone for the rare word that means something else in one place (a survey answer that is "submitted" is a success). */
  tone?: StatusTone;
  /** Your own wording ("Waiting for HR"). Omit it to print the short label of the status word. */
  children?: ReactNode;
}

export type StatusBadgeProps = StatusBadgeWithTone | StatusBadgeWithStatus;

/**
 * Small semantic status pill. Two ways to use it:
 *
 * ```tsx
 * <StatusBadge status="pending" />                      // tone + words from the shared vocabulary: orange "Waiting"
 * <StatusBadge status="submitted">Waiting for HR</StatusBadge>   // tone from the vocabulary, your own words
 * <StatusBadge tone="success">Paid</StatusBadge>        // explicit tone, as before
 * ```
 *
 * It always prints words (never colour alone). Server-component compatible.
 */
export function StatusBadge(props: StatusBadgeProps) {
  const { className, dot, children } = props;
  const look = props.status === undefined ? null : resolveStatus(props.status, props.scope);
  const tone: StatusTone = props.tone ?? look?.tone ?? "neutral";
  const showDot = dot ?? look !== null;
  return (
    <span className={cn("inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONE_CLASSES[tone], className)}>
      {showDot ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" /> : null}
      {children ?? look?.label}
    </span>
  );
}
