/** The same history, wherever it is shown: on a sweet, a customer, an offer, an order, and the audit screen. */
import { AUDIT_MODULE_LABELS, formatDateTime, type AuditEntry, type PriceHistoryRow } from "@hetal/core";
import { Link } from "@hetal/ui";

/** The screen for the record an entry is about, or null when it has none. */
export function pathFor(entry: AuditEntry): string | null {
  if (!entry.ref) return null;
  if (entry.module === "order" || entry.module === "payment") return `/orders/${entry.ref}`;
  if (entry.module === "product") return `/catalogue/${entry.ref}`;
  if (entry.module === "box") return `/catalogue/box/${entry.ref}`;
  if (entry.module === "customer") return `/customers/${entry.ref}`;
  return entry.module === "offer" ? "/offers" : null;
}

/** `showRecord`: name the record on each entry (the audit screen); leave off on the record's own page. */
export function AuditList({ entries, showRecord = false, empty = "No changes recorded yet." }: { entries: AuditEntry[]; showRecord?: boolean; empty?: string }) {
  if (!entries.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <ol className="text-sm">
      {entries.map((e) => {
        const path = showRecord ? pathFor(e) : null;
        return (
          <li key={e.id} className="relative flex flex-col gap-x-3 gap-y-0 pb-1.5 pl-5 sm:flex-row last:pb-0 before:absolute before:top-1.5 before:left-0 before:size-2 before:rounded-full before:bg-slate-300 after:absolute after:top-4 after:bottom-0 after:left-[3.5px] after:w-px after:bg-slate-200 last:after:hidden">
            <span className="text-xs text-slate-500 sm:w-28 sm:shrink-0">{formatDateTime(e.at)}</span>
            <div className="min-w-0 flex-1">
              <p>
                {showRecord ? (
                  <>
                    <span className="text-slate-500">{AUDIT_MODULE_LABELS[e.module]} · </span>
                    {path ? (
                      <Link href={path} className="font-semibold text-brand-700 hover:underline">
                        {e.label}
                      </Link>
                    ) : (
                      <span className="font-semibold">{e.label}</span>
                    )}
                    {" · "}
                  </>
                ) : null}
                {e.action} <span className="text-slate-500">· {e.by}</span>
              </p>
              {e.changes.length ? (
                <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                  {e.changes.map((c, i) => (
                    <li key={i} className="break-words">
                      <span className="font-semibold">{c.field}:</span> {c.from ? <span className="text-slate-500 line-through">{c.from}</span> : null}
                      {c.from ? " → " : " "}
                      {c.to || "cleared"}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function PriceHistoryTable({ rows, empty = "The price has not changed since history began." }: { rows: (PriceHistoryRow & { item?: string })[]; empty?: string }) {
  if (!rows.length) return <p className="text-sm text-slate-500">{empty}</p>;
  const named = rows.some((r) => r.item);
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>When</th>
            {named ? <th>Item</th> : null}
            <th>Price</th>
            <th className="text-right">Was</th>
            <th className="text-right">Now</th>
            <th>Changed by</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap">{formatDateTime(r.at)}</td>
              {named ? <td>{r.item}</td> : null}
              <td className="whitespace-nowrap">{r.field}</td>
              <td className="text-right text-slate-500 tabular-nums">{r.from || "—"}</td>
              <td className="text-right font-semibold tabular-nums">{r.to || "—"}</td>
              <td>{r.by}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
