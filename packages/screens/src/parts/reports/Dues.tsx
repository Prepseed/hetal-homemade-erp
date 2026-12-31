/** Every unpaid balance as it stands now, whatever the period: how old it is, and who has promised to pay. */
import { formatDay, todayIso, type DueRow, type MoneyReport } from "@hetal/core";
import { BarList, ChartCard, DonutChart, Link, StatTile, StatusBadge, TrendChart } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { compactRupees, plural, rupees, shortDate, sumOf } from "../period";
import { FULFILMENT_LABELS, chartTable, count, share } from "./common";
import { ReportTable } from "./ReportTable";

const BUCKETS = [
  ["not_due", "Not yet due", "Not yet due"],
  ["0-7", "0–7 days", "Needed up to 7 days ago"],
  ["8-30", "8–30 days", "Needed 8 to 30 days ago"],
  ["30+", "30+ days", "Needed more than 30 days ago"],
] as const;

const whereabouts = (r: DueRow) => (r.collectOnDelivery ? `Collect on delivery${r.deliveryPerson ? `: ${r.deliveryPerson}` : ""}` : r.handedOver ? "Handed over" : "Not handed over");

export function Dues({ report }: { report: MoneyReport }) {
  const { nav } = useApp();
  const can = useCan();
  const { dues } = report;
  const rows = dues.rows;
  const today = todayIso();
  const buckets = BUCKETS.map(([key, label, readout]) => {
    const found = dues.buckets.find((b) => b.key === key);
    return { key, label, readout, amount: found?.amountPaise ?? 0, orders: found?.orders ?? 0 };
  });
  const late = buckets.filter((b) => b.key !== "not_due");
  const promised = rows.filter((r) => r.promise);
  const broken = promised.filter((r) => r.promise!.dueDate < today);
  const promisedPaise = sumOf(promised, (r) => Math.min(r.duePaise, r.promise!.amountPaise));
  const commitments = [
    { key: "promised", label: "Promised", value: promisedPaise, detail: plural(promised.length, "order"), tone: "series-2" as const },
    { key: "open", label: "No commitment", value: Math.max(0, dues.totalPaise - promisedPaise), detail: plural(rows.length - promised.length, "order without one", "orders without one"), tone: "primary" as const },
  ];

  const owing = new Map<string, { key: string; ref: string; name: string; due: number; orders: number }>();
  for (const row of rows) {
    const key = row.customerRef || row.customerName;
    const who = owing.get(key) ?? { key, ref: row.customerRef, name: row.customerName, due: 0, orders: 0 };
    who.due += row.duePaise;
    who.orders++;
    owing.set(key, who);
  }
  const debtors = [...owing.values()].sort((a, b) => b.due - a.due);
  const openCustomer = can("customers")
    ? (key: string) => {
        const ref = owing.get(key)?.ref;
        if (ref) nav.push(`/customers/${ref}`);
      }
    : undefined;

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Total to collect" value={rupees(dues.totalPaise)} hint={`${plural(rows.length, "order")} from ${plural(debtors.length, "customer")}`} />
        <StatTile label="Past the needed date" value={rupees(sumOf(late, (b) => b.amount))} hint={plural(sumOf(late, (b) => b.orders), "order")} />
        <StatTile label="Promised" value={rupees(promisedPaise)} hint={`${share(promisedPaise, dues.totalPaise)} has a commitment`} />
        <StatTile label="Commitments overdue" value={count(broken.length)} hint={broken.length ? `${rupees(sumOf(broken, (r) => r.promise!.amountPaise))} promised and not paid` : "None has passed its date"} href={can("billing") ? "/collections" : undefined} />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <ChartCard title="How old the dues are" description="Days since the order was needed." className="lg:col-span-2" table={chartTable("Age", buckets, (b) => ({ key: b.key, name: b.readout }), [["orders", "Orders", (b) => b.orders], ["amount", "Amount", (b) => rupees(b.amount)]])}>
          <TrendChart valueLabel="Unpaid" points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, value: b.amount }))} labels="all" formatValue={rupees} formatShort={compactRupees} emptyText="Everything is paid." ariaLabel="Unpaid balances by age" />
        </ChartCard>
        <ChartCard title="With a commitment to pay" table={chartTable("Dues", commitments, (c) => ({ key: c.key, name: c.label }), [["amount", "Amount", (c) => rupees(c.value)], ["orders", "Orders", (c) => c.detail]])}>
          <DonutChart ariaLabel="Unpaid balances with and without a commitment" segments={commitments} formatValue={rupees} formatShort={compactRupees} totalLabel="to collect" emptyText="Everything is paid." />
        </ChartCard>
      </div>

      <ChartCard title="Who owes the most" description={openCustomer ? "Press a name to open it." : undefined}>
        <BarList
          ariaLabel="Customers by unpaid balance, largest first"
          valueLabel="unpaid"
          ranked
          maxRows={8}
          formatValue={rupees}
          emptyText="Everything is paid."
          items={debtors.map((d) => ({ key: d.key, label: d.name, value: d.due, detail: plural(d.orders, "order") }))}
          onSelect={openCustomer ? (item) => openCustomer(item.key) : undefined}
        />
      </ChartCard>

      <ReportTable
        title="Every unpaid order"
        noun="order"
        rows={rows}
        rowKey={(r) => r.orderRef}
        onOpen={(r) => nav.push(`/orders/${r.orderRef}`)}
        sortedBy={{ key: "date", dir: "asc" }}
        empty="Everything is paid."
        columns={[
          {
            key: "order",
            header: "Order",
            sort: (r) => r.orderNo,
            cell: (r) => (
              <>
                <Link href={`/orders/${r.orderRef}`} className="font-semibold whitespace-nowrap hover:underline">
                  {r.orderNo}
                </Link>
                <span className="block text-xs whitespace-nowrap text-slate-500">{FULFILMENT_LABELS[r.fulfilment]}</span>
              </>
            ),
          },
          {
            key: "customer",
            header: "Customer",
            sort: (r) => r.customerName,
            cell: (r) => (
              <>
                <span className="font-medium">{r.customerName}</span>
                {r.phone ? (
                  <a href={`tel:${r.phone}`} className="block text-xs whitespace-nowrap text-slate-500 tabular-nums hover:underline">
                    {r.phone}
                  </a>
                ) : null}
              </>
            ),
          },
          { key: "date", header: "Needed", from: "sm", sort: (r) => r.requiredDate, cell: (r) => <span className="whitespace-nowrap">{formatDay(r.requiredDate)}</span> },
          { key: "status", header: "Where it is", from: "lg", sort: whereabouts, cell: whereabouts },
          { key: "total", header: "Total", numeric: true, from: "md", sort: (r) => r.totalPaise, cell: (r) => <>{rupees(r.totalPaise)}{r.returnedPaise ? <span className="block text-xs text-slate-500">after {rupees(r.returnedPaise)} returned</span> : null}</>, total: rupees(sumOf(rows, (r) => r.totalPaise)) },
          { key: "paid", header: "Paid", numeric: true, from: "md", sort: (r) => r.paidPaise, cell: (r) => rupees(r.paidPaise), total: rupees(sumOf(rows, (r) => r.paidPaise)) },
          { key: "due", header: "Due", numeric: true, sort: (r) => r.duePaise, cell: (r) => <span className="font-semibold">{rupees(r.duePaise)}</span>, total: rupees(dues.totalPaise) },
          {
            key: "promise",
            header: "Commitment",
            sort: (r) => r.promise?.dueDate ?? "9999",
            cell: (r) =>
              r.promise ? (
                <>
                  <StatusBadge tone={r.promise.dueDate < today ? "error" : r.promise.dueDate === today ? "warning" : "neutral"}>
                    {r.promise.dueDate < today ? "Overdue " : r.promise.dueDate === today ? "Today " : ""}
                    {shortDate(r.promise.dueDate)}
                  </StatusBadge>
                  <span className="mt-0.5 block text-xs whitespace-nowrap text-slate-500">
                    {rupees(r.promise.amountPaise)} · {r.promise.assignedName || "Billing desk"}
                  </span>
                </>
              ) : (
                <span className="text-slate-500">None</span>
              ),
          },
        ]}
      />
    </div>
  );
}
