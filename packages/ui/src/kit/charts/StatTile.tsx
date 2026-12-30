import { cn } from "../../lib/cn";
import Link from "../link";
import { describeDelta, type DeltaGoodWhen } from "./chartDelta";
import { DeltaText } from "./DeltaText";
import { Sparkline } from "./Sparkline";

export interface StatTileProps {
  label: string;
  /** Already formatted. */
  value: string;
  /** Change against the previous period: an arrow and words, plus the old figure. */
  delta?: { current: number; previous: number; versus: string; format: (value: number) => string; goodWhen?: DeltaGoodWhen };
  /** One line of context, for a figure with nothing to compare. */
  hint?: string;
  /** The figure over the period, oldest first. */
  spark?: readonly number[];
  sparkLabel?: string;
  /** Makes the whole tile a link to the records behind the figure. */
  href?: string;
  className?: string;
}

/** "Nothing yesterday", but "Nothing in the previous 7 days". */
const nothingIn = (versus: string) => (/^(previous|last) /.test(versus) ? `Nothing in the ${versus}` : `Nothing ${versus}`);

/** One headline figure with its change. "Up" reads green unless `delta.goodWhen` says otherwise. */
export function StatTile({ label, value, delta, hint, spark, sparkLabel, href, className }: StatTileProps) {
  // Against nothing there is no change to state, only that there was nothing.
  const change = delta?.previous ? describeDelta(delta.current, delta.previous, { goodWhen: delta.goodWhen ?? "up" }) : null;
  const look = cn("flex min-w-0 flex-col rounded-card bg-surface px-3 py-2 shadow-sm ring-1 ring-border", href && "card-interactive hover:ring-brand-300", className);
  const body = (
    <>
      <span className="text-xs text-slate-600">{label}</span>
      {/* The trend sits beside the figure, not under it: a tile is three short lines. */}
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-lg leading-7 font-semibold tracking-tight [overflow-wrap:anywhere] text-ink tabular-nums xl:text-xl">{value}</span>
        {spark?.some(Boolean) && sparkLabel ? (
          <span className="w-16 shrink-0 max-[400px]:hidden">
            <Sparkline values={spark} label={sparkLabel} />
          </span>
        ) : null}
      </span>
      {delta && change ? (
        <span className="text-xs leading-4" title={`was ${delta.format(delta.previous)}`}>
          <DeltaText delta={change} versus={delta.versus} />
          <span className="text-slate-500"> · was {delta.format(delta.previous)}</span>
        </span>
      ) : null}
      {delta && !delta.previous ? <span className="text-xs leading-4 text-slate-500">{nothingIn(delta.versus)}</span> : null}
      {hint ? <span className="text-xs leading-4 text-slate-600">{hint}</span> : null}
    </>
  );
  return href ? (
    <Link href={href} className={look}>
      {body}
    </Link>
  ) : (
    <div className={look}>{body}</div>
  );
}
