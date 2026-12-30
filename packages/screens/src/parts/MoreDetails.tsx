/** The fields a form can do without, folded away until wanted. What was typed is kept while folded. */
import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@hetal/ui";

export function MoreDetails({ startOpen = false, forceOpen = false, children }: { startOpen?: boolean; forceOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  // An error on a folded field must be seen.
  const shown = open || forceOpen;
  return (
    <div>
      <button type="button" aria-expanded={shown} onClick={() => setOpen(!shown)} className="flex items-center gap-1.5 rounded-md py-1 text-sm font-semibold text-brand-700 pointer-coarse:min-h-10">
        <ChevronDown size={16} aria-hidden="true" className={cn("transition-transform duration-(--motion-base)", shown && "rotate-180")} />
        {shown ? "Fewer details" : "More details"}
      </button>
      {shown ? <div className="rise-in mt-2 space-y-3">{children}</div> : null}
    </div>
  );
}
