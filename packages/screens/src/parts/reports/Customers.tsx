/** Every customer who had an order in the period, by value. */
import type { MoneyReport } from "@hetal/core";
import { BarList, ChartCard, DonutChart, Link, ScatterPlot, StatTile } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { compactRupees, plural, rupees, sumOf } from "../period";
import { chartTable, count, share } from "./common";
import { ReportTable } from "./ReportTable";

type Buyer = MoneyReport["customers"][number];

const PLOTTED = 150;
const average = (c: Buyer) => (c.orders ? c.valuePaise / c.orders : 0);

export function Customers({ report }: { report: MoneyReport }) {
  const { nav } = useApp();
  const can = useCan();
  const rows = [...report.customers].sort((a, b) => b.valuePaise - a.valuePaise);
  const value = sumOf(rows, (c) => c.valuePaise);
  const paid = sumOf(rows, (c) => c.paidPaise);
  const due = sumOf(rows, (c) => c.duePaise);
  const orders = sumOf(rows, (c) => c.orders);
  const boxes = sumOf(rows, (c) => c.boxes);
  // Counter sales with no name are one row in the table, but not one customer: they stay out of counts and rankings.
  const named = rows.filter((c) => !c.walkIn);
  const theirs = sumOf(named, (c) => c.valuePaise);
  const repeat = named.filter((c) => c.orders > 1);
  const open = can("customers")
    ? (c: Buyer) => {
        if (c.ref) nav.push(`/customers/${c.ref}`);
      }
    : undefined;
  const openKey = open
    ? (key: string) => {
        const who = rows.find((c) => c.customerId === key);
        if (who) open(who);
      }
    : undefined;
  const loyalty = [
    { key: "once", label: "Ordered once", value: named.length - repeat.length, detail: rupees(theirs - sumOf(repeat, (c) => c.valuePaise)), tone: "primary" as const },
    { key: "repeat", label: "Ordered again", value: repeat.length, detail: rupees(sumOf(repeat, (c) => c.valuePaise)), tone: "series-2" as const },
  ];
  const people = (n: number) => plural(n, "customer");
  const plotted = named.slice(0, PLOTTED);

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Customers" value={count(named.length)} hint={`${count(repeat.length)} ordered more than once`} />
        <StatTile label="Average per customer" value={rupees(named.length ? theirs / named.length : 0)} hint={plural(sumOf(named, (c) => c.orders), "order")} />
        <StatTile label="Paid" value={rupees(paid)} hint={`${share(paid, value)} of their sales value`} />
        <StatTile label="Still to collect" value={rupees(due)} hint={plural(rows.filter((c) => c.duePaise > 0).length, "customer")} />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ChartCard title="Biggest customers" description={open ? "Press a name to open it." : undefined}>
          <BarList
            ariaLabel="Customers by sales value, largest first"
            valueLabel="in sales"
            ranked
            maxRows={10}
            formatValue={rupees}
            items={named.slice(0, 10).map((c) => ({ key: c.customerId, label: c.name, value: c.valuePaise, detail: plural(c.orders, "order") }))}
            onSelect={openKey ? (row) => openKey(row.key) : undefined}
          />
        </ChartCard>
        <ChartCard title="Once, or again and again" table={chartTable("Customers who", loyalty, (s) => ({ key: s.key, name: s.label }), [["people", "Customers", (s) => s.value], ["value", "Sales value", (s) => s.detail]])}>
          <DonutChart ariaLabel="Customers who ordered once and more than once" segments={loyalty} formatValue={people} formatShort={count} totalLabel="customers" />
        </ChartCard>
      </div>

      <ChartCard
        title="How often they order, and how much they spend"
        description="One dot for each customer: further right orders more often, higher up spends more."
        footer={named.length > PLOTTED ? `The ${PLOTTED} biggest are plotted. All ${named.length} are in the table below.` : undefined}
        table={chartTable("Customer", plotted, (c) => ({ key: c.customerId, name: c.name }), [["orders", "Orders", (c) => c.orders], ["value", "Sales value", (c) => rupees(c.valuePaise)]])}
      >
        <ScatterPlot
          ariaLabel="Orders against sales value for each customer"
          points={plotted.map((c) => ({ key: c.customerId, label: c.name, x: c.orders, y: c.valuePaise }))}
          xLabel="Orders"
          yLabel="Sales value"
          formatY={rupees}
          formatYShort={compactRupees}
          onSelect={openKey ? (point) => openKey(point.key) : undefined}
          height={220}
        />
      </ChartCard>

      <ReportTable
        title="All customers of the period"
        noun="customer"
        rows={rows}
        rowKey={(c) => c.customerId}
        onOpen={open}
        sortedBy={{ key: "value", dir: "desc" }}
        empty="No customer had an order in this period."
        columns={[
          {
            key: "name",
            header: "Customer",
            sort: (c) => c.name,
            cell: (c) =>
              open && c.ref ? (
                <Link href={`/customers/${c.ref}`} className="font-medium hover:underline">
                  {c.name}
                </Link>
              ) : (
                <span className="font-medium">{c.name}</span>
              ),
          },
          { key: "orders", header: "Orders", numeric: true, sort: (c) => c.orders, cell: (c) => count(c.orders), total: count(orders) },
          { key: "boxes", header: "Boxes", numeric: true, from: "md", sort: (c) => c.boxes, cell: (c) => count(c.boxes), total: count(boxes) },
          { key: "value", header: "Sales value", numeric: true, sort: (c) => c.valuePaise, cell: (c) => rupees(c.valuePaise), total: rupees(value) },
          { key: "average", header: "Average order", numeric: true, from: "lg", sort: average, cell: (c) => rupees(average(c)), total: rupees(orders ? value / orders : 0) },
          { key: "paid", header: "Paid", numeric: true, from: "sm", sort: (c) => c.paidPaise, cell: (c) => rupees(c.paidPaise), total: rupees(paid) },
          { key: "due", header: "Due", numeric: true, sort: (c) => c.duePaise, cell: (c) => <span className={c.duePaise ? "font-semibold text-status-warning-fg" : "text-slate-500"}>{rupees(c.duePaise)}</span>, total: rupees(due) },
        ]}
      />
    </div>
  );
}
