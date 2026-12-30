import { useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Card } from "../Card";
import { SegmentedControl } from "../SegmentedControl";

export interface ChartTableData {
  columns: readonly { key: string; header: string; numeric?: boolean }[];
  rows: readonly { key: string; cells: Readonly<Record<string, ReactNode>> }[];
}

export interface ChartCardProps {
  /** The question or the finding. */
  title: ReactNode;
  description?: ReactNode;
  /** One action in the header. */
  action?: ReactNode;
  children: ReactNode;
  /** The same numbers as a real table. When given, a "Chart | Table" switch appears. */
  table?: ChartTableData;
  /** Small print under the chart. */
  footer?: ReactNode;
  className?: string;
}

const VIEWS = [
  { value: "chart", label: "Chart" },
  { value: "table", label: "Table" },
] as const;

/** The frame every chart lives in: its question as the title and a "Chart | Table" switch that swaps the picture for a real table of the same numbers. */
export function ChartCard({ title, description, action, children, table, footer, className }: ChartCardProps) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const toggle = table && table.rows.length ? <SegmentedControl label={`View ${typeof title === "string" ? title : "chart"} as`} size="sm" options={VIEWS} value={view} onChange={setView} /> : null;

  return (
    <Card className={cn("flex min-w-0 flex-col", className)}>
      {/* Wraps: on a phone the switch drops under the title instead of squeezing it to a word a line. */}
      <div className="mb-2 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {description ? <p className="text-xs text-slate-500">{description}</p> : null}
        </div>
        {toggle || action ? (
          <div className="flex flex-wrap items-center gap-2">
            {toggle}
            {action}
          </div>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        {view === "table" && table ? (
          <div className="max-h-80 overflow-auto" tabIndex={0} role="region" aria-label="Table of the same figures">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{title}</caption>
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-border">
                  {table.columns.map((c) => (
                    <th key={c.key} scope="col" className={cn("py-1.5 pr-4 text-xs font-semibold text-slate-600 last:pr-0", c.numeric ? "text-right" : "text-left")}>
                      {c.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row) => (
                  <tr key={row.key} className="border-b border-border last:border-b-0">
                    {table.columns.map((c) => (
                      <td key={c.key} className={cn("py-1.5 pr-4 text-slate-800 last:pr-0", c.numeric ? "text-right tabular-nums" : "text-left")}>
                        {row.cells[c.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
      {footer ? <p className="mt-2 text-xs text-slate-600">{footer}</p> : null}
    </Card>
  );
}
