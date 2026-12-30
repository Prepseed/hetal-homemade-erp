import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { cn } from "../lib/cn";

export type NoticeTone = "neutral" | "info" | "success" | "warning" | "error";

// A half-strength wash of the status background, the status colour on the glyph only, and normal text colour for the words: calm, and the contrast of the
// words never depends on the tone. Full literal strings so Tailwind's scanner sees every utility.
const TONES: Record<NoticeTone, { box: string; icon: string; Glyph: typeof Info; role: "status" | "alert" }> = {
  neutral: { box: "bg-status-neutral-bg/60", icon: "text-status-neutral-fg", Glyph: Info, role: "status" },
  info: { box: "bg-status-info-bg/50", icon: "text-status-info-fg", Glyph: Info, role: "status" },
  success: { box: "bg-status-success-bg/50", icon: "text-status-success-fg", Glyph: CircleCheck, role: "status" },
  warning: { box: "bg-status-warning-bg/50", icon: "text-status-warning-fg", Glyph: TriangleAlert, role: "status" },
  error: { box: "bg-status-error-bg/50", icon: "text-status-error-fg", Glyph: CircleAlert, role: "alert" },
};

export interface NoticeProps {
  /** Default "info". The glyph differs per tone, so the tone is never colour alone. */
  tone?: NoticeTone;
  /** An optional bold first line. Keep it to a few words; most notices need only the body. */
  title?: ReactNode;
  /** One or two short sentences. */
  children: ReactNode;
  /** One link or small button on the right (wraps under the text on a phone): "View details", "Try again". */
  action?: ReactNode;
  className?: string;
}

/**
 * A quiet inline notice for NON-blocking information ("Leave balances update at midnight", "3 people have no manager yet"). It is not a banner: no border,
 * no shadow, no full-strength fill. A blocking error that stops the person (a failed save) stays next to the control it concerns, with `Field` error text
 * and a toast; use `tone="error"` here for a page-level problem that needs reading (announced at once, `role="alert"`). Server-component compatible.
 */
export function Notice({ tone = "info", title, children, action, className }: NoticeProps) {
  const { box, icon, Glyph, role } = TONES[tone];
  return (
    <div role={role} className={cn("flex flex-wrap items-start gap-x-3 gap-y-2 rounded-control px-3 py-2.5 text-sm text-slate-800", box, className)}>
      <Glyph size={16} aria-hidden="true" className={cn("mt-0.5 shrink-0", icon)} />
      <div className="min-w-0 flex-1 basis-40 break-words">
        {title ? <p className="font-medium text-slate-900">{title}</p> : null}
        <div className={cn(title && "mt-0.5 text-slate-700")}>{children}</div>
      </div>
      {action ? <div className="shrink-0 max-sm:ml-7">{action}</div> : null}
    </div>
  );
}
