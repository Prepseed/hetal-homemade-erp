import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** The action row under a picker panel's calendar / list (Today, Clear, Done). Left and right groups. */
export function PanelFooter({ left, right, className }: { left?: ReactNode; right?: ReactNode; className?: string }) {
  if (!left && !right) return null;
  return (
    <div className={cn("mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2", className)}>
      <div className="flex min-w-0 items-center gap-1">{left}</div>
      <div className="flex shrink-0 items-center gap-1">{right}</div>
    </div>
  );
}
