import type { ReactNode } from "react";
import { Inbox } from "lucide-react";
import { cn } from "../lib/cn";
import type { IconComponent } from "./Button";

export type EmptyStateTone = "brand" | "neutral" | "danger";

// One soft tile behind the glyph, tinted by tone. Full literal strings so Tailwind's scanner sees every utility.
const TONE_CLASSES: Record<EmptyStateTone, string> = {
  brand: "bg-brand-50 text-brand-700 ring-brand-100",
  neutral: "bg-slate-50 text-slate-600 ring-slate-200",
  danger: "bg-status-error-bg/60 text-status-error-fg ring-status-error-bg",
};

export interface EmptyStateProps {
  /** Defaults to an inbox glyph. */
  icon?: IconComponent;
  title: ReactNode;
  description?: ReactNode;
  /** Call to action, e.g. `<Button>Add customer</Button>`. */
  action?: ReactNode;
  /** Colour of the icon tile. Defaults to the warm brand tint; use "danger" for an error and "neutral" for a quiet "no results". */
  tone?: EmptyStateTone;
  /** Less padding and a smaller tile, for an empty state inside a card or a side column. */
  compact?: boolean;
  /**
   * "default": the centred block with the icon tile. "line": ONE quiet row, a small glyph, the sentence and the next action at the end ("No leave requests yet.
   * [New request]"); it wraps on a phone. Use "line" inside a card, a side column or a table that is not the whole page; keep "default" for a page that IS empty.
   * In "line" the tone is only the glyph colour, and `compact` is ignored (it is already compact).
   */
  variant?: "default" | "line";
  /** Element of the title. A plain paragraph by default (it sits inside a page that has its own heading); use "h1" / "h2" when it IS the page or section heading. */
  titleAs?: "p" | "h1" | "h2" | "h3";
  className?: string;
}

/** Centered "nothing here yet" block for empty lists/tables. Server-component compatible. */
export function EmptyState({ icon: Icon = Inbox, title, description, action, tone = "brand", compact = false, variant = "default", titleAs: Title = "p", className }: EmptyStateProps) {
  if (variant === "line") {
    return (
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 text-sm", className)}>
        <Icon size={16} aria-hidden="true" className={cn("shrink-0", tone === "danger" ? "text-status-error-fg" : "text-slate-500")} />
        <div className="min-w-0 flex-1">
          <Title className="text-slate-700">{title}</Title>
          {description ? <p className="mt-0.5 text-slate-600">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    );
  }
  return (
    <div className={cn("fade-in flex flex-col items-center justify-center gap-3 px-6 text-center", compact ? "py-4" : "py-8", className)}>
      <span aria-hidden="true" className={cn("rise-in flex items-center justify-center rounded-2xl ring-1", compact ? "size-11" : "size-14", TONE_CLASSES[tone])}>
        <Icon size={compact ? 20 : 24} aria-hidden="true" />
      </span>
      <div className="space-y-1">
        <Title className="text-base font-semibold text-slate-900">{title}</Title>
        {description ? <p className="mx-auto max-w-sm text-sm text-slate-600">{description}</p> : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
