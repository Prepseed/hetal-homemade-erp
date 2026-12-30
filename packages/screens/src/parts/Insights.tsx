/** What an item's page and a customer's page share: headline figures, cards, the monthly chart and the list of orders. */
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { formatDay, formatMoney, type MonthPoint, type OrderRef } from "@hetal/core";
import { Card, CardHeader, ChartCard, IconButton, TrendChart, cn } from "@hetal/ui";
import { useApp, useCan } from "../context";
import { compactRupees, plural, rupees } from "./period";
import { OrderBadge } from "./shared";

/** Back to wherever this page was opened from; to its own list when it was opened directly. */
export function useGoBack(list: string): () => void {
  const { nav } = useApp();
  return () => (window.history.length > 1 ? nav.back() : nav.push(list));
}

export function BackButton({ onClick }: { onClick: () => void }) {
  return <IconButton icon={<ArrowLeft size={18} />} label="Back (Esc)" variant="ghost" onClick={onClick} />;
}

/** Up to six headline figures: one column on the narrowest phone, six across a wide screen. */
export function Tiles({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">{children}</div>;
}

export function Panel({ title, description, action, className, children }: { title: string; description?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader title={title} description={description} action={action} />
      {children}
    </Card>
  );
}

/** A heading over a table, which brings its own frame. */
export function Section({ title, description, className, children }: { title: string; description?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("min-w-0", className)} aria-label={title}>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {description ? <p className="text-sm text-slate-500">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

export interface Fact {
  label: string;
  value: ReactNode;
  /** Takes the whole width: addresses, notes, descriptions. */
  wide?: boolean;
}

export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2 xl:grid-cols-3">
      {facts.map((fact) => (
        <div key={fact.label} className={cn("min-w-0", fact.wide && "sm:col-span-2 xl:col-span-3")}>
          <dt className="text-xs text-slate-500">{fact.label}</dt>
          <dd className="font-medium break-words whitespace-pre-line">{fact.value === "" || fact.value === null || fact.value === undefined ? <span className="text-slate-400">—</span> : fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const monthName = (month: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

/** The last twelve months by value, with orders and boxes in the table behind it. */
export function MonthlyChart({ months, title, emptyText, className }: { months: MonthPoint[]; title: string; emptyText: string; className?: string }) {
  const total = months.reduce((sum, m) => sum + m.valuePaise, 0);
  const long = (month: string) => monthName(month, { month: "long", year: "numeric" });
  return (
    <ChartCard
      className={className}
      title={title}
      description={`${rupees(total)} in the last 12 months · confirmed orders`}
      table={{
        columns: [
          { key: "month", header: "Month" },
          { key: "orders", header: "Orders", numeric: true },
          { key: "boxes", header: "Boxes", numeric: true },
          { key: "value", header: "Value", numeric: true },
        ],
        rows: [...months].reverse().map((m) => ({ key: m.month, cells: { month: long(m.month), orders: m.orders, boxes: m.boxes, value: rupees(m.valuePaise) } })),
      }}
    >
      <TrendChart
        valueLabel="Sales value"
        points={months.map((m) => ({
          key: m.month,
          label: monthName(m.month, { month: "short" }),
          readout: `${long(m.month)} · ${plural(m.orders, "order")}, ${plural(m.boxes, "box", "boxes")}`,
          value: m.valuePaise,
        }))}
        labels="peak"
        formatValue={rupees}
        formatShort={compactRupees}
        ariaLabel={`${title}: ${rupees(total)} over the last 12 months`}
        emptyText={emptyText}
      />
    </ChartCard>
  );
}

/** Orders as a full table. A row opens the order; a name opens the customer. */
export function OrdersTable({
  orders,
  withCustomer = false,
  noteLabel,
  amountLabel,
  empty,
}: {
  orders: OrderRef[];
  withCustomer?: boolean;
  noteLabel: string;
  amountLabel: string;
  empty: string;
}) {
  const { nav } = useApp();
  const can = useCan();
  if (!orders.length) return <p className="panel p-4 text-sm text-slate-500">{empty}</p>;
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Order</th>
            <th>Needed on</th>
            {withCustomer ? <th>Customer</th> : null}
            <th>{noteLabel}</th>
            <th className="text-right max-md:hidden">Boxes</th>
            <th className="text-right">{amountLabel}</th>
            <th className="text-right">Due</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.ref} className="cursor-pointer" onClick={() => nav.push(`/orders/${o.ref}`)}>
              <td className="whitespace-nowrap">
                <button type="button" className="font-semibold">
                  {o.orderNo}
                </button>
              </td>
              <td className="whitespace-nowrap">{formatDay(o.date)}</td>
              {withCustomer ? (
                <td className="min-w-32">
                  {o.customerRef && can("customers") ? (
                    <button
                      type="button"
                      className="text-left text-brand-700 hover:underline"
                      onClick={(e) => {
                        e.stopPropagation();
                        nav.push(`/customers/${o.customerRef}`);
                      }}
                    >
                      {o.customerName}
                    </button>
                  ) : (
                    o.customerName
                  )}
                </td>
              ) : null}
              <td className="min-w-48 text-slate-600">
                <span className="line-clamp-2" title={o.note}>
                  {o.note || "—"}
                </span>
              </td>
              <td className="text-right tabular-nums max-md:hidden">{o.boxes}</td>
              <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(o.amountPaise)}</td>
              <td className={cn("text-right whitespace-nowrap tabular-nums", o.duePaise > 0 ? "font-semibold text-status-warning-fg" : "text-slate-500")}>{o.duePaise > 0 ? formatMoney(o.duePaise) : "—"}</td>
              <td>
                <OrderBadge order={o} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
