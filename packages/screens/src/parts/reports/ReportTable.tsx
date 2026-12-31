/** The full table under each report's charts: every row, sortable columns, totals at the foot. */
import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button, cn } from "@hetal/ui";
import { plural } from "../period";

export interface Column<R> {
  key: string;
  header: string;
  numeric?: boolean;
  cell: (row: R) => ReactNode;
  /** Makes the column sortable. */
  sort?: (row: R) => number | string;
  /** Left out below this width. */
  from?: "sm" | "md" | "lg" | "xl" | "2xl";
  /** Its figure in the totals row. */
  total?: ReactNode;
  className?: string;
}

const FROM = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden", xl: "max-xl:hidden", "2xl": "max-2xl:hidden" } as const;
const PAGE = 100;

export function ReportTable<R>({
  title,
  noun,
  columns,
  rows,
  rowKey,
  onOpen,
  sortedBy,
  empty = "Nothing in this period.",
}: {
  title: string;
  /** What one row is ("day", "customer"), for the count beside the title. */
  noun: string;
  columns: Column<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  onOpen?: (row: R) => void;
  /** The column the rows arrive sorted by, and which way. */
  sortedBy?: { key: string; dir: "asc" | "desc" };
  empty?: string;
}) {
  const [sort, setSort] = useState(sortedBy);
  const [shown, setShown] = useState(PAGE);
  const by = columns.find((c) => c.key === sort?.key)?.sort;
  const sorted = by
    ? [...rows].sort((a, b) => {
        const x = by(a);
        const y = by(b);
        const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
        return sort!.dir === "asc" ? order : -order;
      })
    : rows;
  const totals = columns.some((c) => c.total !== undefined);
  const align = (c: Column<R>) => cn(c.numeric && "text-right tabular-nums", c.from && FROM[c.from]);

  return (
    <section aria-label={title} className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <span className="text-sm text-slate-500">{plural(rows.length, noun)}</span>
      </div>
      {rows.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                {columns.map((c) => {
                  const active = sort?.key === c.key ? sort.dir : null;
                  return (
                    <th key={c.key} scope="col" className={align(c)} aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : undefined}>
                      {c.sort ? (
                        <button
                          type="button"
                          title={`Sort by ${c.header.toLowerCase()}`}
                          onClick={() => setSort({ key: c.key, dir: active ? (active === "desc" ? "asc" : "desc") : c.numeric ? "desc" : "asc" })}
                          className={cn("inline-flex items-center gap-1 rounded hover:text-ink", active && "text-ink")}
                        >
                          {c.header}
                          {active === "asc" ? <ArrowUp size={12} aria-hidden="true" /> : active === "desc" ? <ArrowDown size={12} aria-hidden="true" /> : null}
                        </button>
                      ) : (
                        c.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sorted.slice(0, shown).map((row) => (
                <tr key={rowKey(row)} className={onOpen ? "cursor-pointer" : undefined} onClick={onOpen ? (e) => !(e.target as HTMLElement).closest("a, button") && onOpen(row) : undefined}>
                  {columns.map((c) => (
                    <td key={c.key} className={cn(align(c), c.numeric && "whitespace-nowrap", c.className)}>
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {totals ? (
              <tfoot className="border-t-2 border-border bg-slate-50 font-semibold">
                <tr>
                  {columns.map((c, i) => (
                    <td key={c.key} className={cn("px-3 py-2.5", align(c), c.numeric && "whitespace-nowrap")}>
                      {c.total ?? (i === 0 ? "Total" : "")}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      ) : (
        <p className="panel px-4 py-6 text-center text-sm text-slate-600">{empty}</p>
      )}
      {sorted.length > shown ? (
        <div className="mt-2 flex justify-center">
          <Button size="sm" variant="secondary" onClick={() => setShown(shown + PAGE)}>
            Show more ({(sorted.length - shown).toLocaleString("en-IN")} left)
          </Button>
        </div>
      ) : null}
    </section>
  );
}
