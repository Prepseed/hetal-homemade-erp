/** What needs doing, at the top of a stock screen: running low, to make today, about to expire. */
import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CookingPot, Hourglass } from "lucide-react";
import { Button, cn } from "@hetal/ui";

export interface AlertItem {
  key: string;
  name: string;
  detail: ReactNode;
  action?: { label: string; run: () => void };
}

export interface AlertGroup {
  /** "finished" looks like "low": Today shows materials and finished goods side by side. */
  key: "low" | "finished" | "make" | "expiring";
  title: string;
  items: AlertItem[];
  /** One button for the whole group. */
  action?: { label: string; run: () => void };
}

const LOOK = {
  low: { icon: AlertTriangle, tone: "bg-status-warning-bg text-status-warning-fg" },
  finished: { icon: AlertTriangle, tone: "bg-status-warning-bg text-status-warning-fg" },
  make: { icon: CookingPot, tone: "bg-status-error-bg text-status-error-fg" },
  expiring: { icon: Hourglass, tone: "bg-status-info-bg text-status-info-fg" },
};
/** How many show before the rest are asked for. */
const FIRST = 4;
/** On a phone, where the list would otherwise fill the screen above the table. */
const ON_PHONE = 3;

/** `wide`: the only group, so it has the whole width and its lines stand in columns instead of one long thin list. */
function Group({ group, wide }: { group: AlertGroup; wide: boolean }) {
  const [all, setAll] = useState(false);
  const { icon: Icon, tone } = LOOK[group.key];
  const first = wide ? FIRST * 2 : FIRST;
  return (
    <section className="panel min-w-0 overflow-hidden" aria-label={group.title}>
      <header className={cn("flex min-h-10 items-center gap-2 px-3 py-1.5", tone)}>
        <Icon size={15} aria-hidden="true" className="shrink-0" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {group.title} · {group.items.length}
        </h2>
        {group.action ? (
          <Button size="sm" variant="secondary" onClick={group.action.run}>
            {group.action.label}
          </Button>
        ) : null}
      </header>
      {/* Opened out, a long list scrolls rather than push the table off the screen. */}
      <ul className={cn("text-sm", wide ? "grid gap-x-6 md:grid-cols-2 2xl:grid-cols-4" : "divide-y divide-border", all && "max-h-64 overflow-y-auto")}>
        {(all ? group.items : group.items.slice(0, first)).map((item, i) => (
          <li key={item.key} className={cn("flex min-h-9 items-center gap-2 px-3 py-1 pointer-coarse:min-h-11", wide && "border-b border-border", !all && i >= ON_PHONE && "max-sm:hidden")}>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{item.name}</span> <span className="text-xs whitespace-nowrap text-slate-500">{item.detail}</span>
            </span>
            {item.action ? (
              <Button size="sm" variant="ghost" onClick={item.action.run} aria-label={`${item.action.label}: ${item.name}`}>
                {item.action.label}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {group.items.length > ON_PHONE ? (
        <button
          type="button"
          className={cn("w-full border-t border-border px-3 py-1 text-left text-xs font-semibold text-brand-700 hover:bg-slate-50 pointer-coarse:min-h-10", group.items.length <= first && "sm:hidden")}
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${group.items.length}`}
        </button>
      ) : null}
    </section>
  );
}

/** Only the groups with something in them; nothing at all is said in one quiet line. */
export function StockAlertStrip({ groups, quiet }: { groups: AlertGroup[]; quiet: string }) {
  const shown = groups.filter((g) => g.items.length);
  if (!shown.length)
    return (
      <p className="mb-3 flex items-center gap-1.5 text-sm text-slate-600">
        <CheckCircle2 size={15} aria-hidden="true" className="shrink-0 text-status-success-fg" />
        {quiet}
      </p>
    );
  return (
    <div className={cn("mb-3 grid items-start gap-3", shown.length === 2 && "md:grid-cols-2", shown.length === 3 && "md:grid-cols-2 xl:grid-cols-3", shown.length === 4 && "md:grid-cols-2 xl:grid-cols-4")}>
      {shown.map((g) => (
        <Group key={g.key} group={g} wide={shown.length === 1} />
      ))}
    </div>
  );
}
