/** What was not charged at list price: offers, one-off discounts, items given free and prices typed at billing. */
import { formatDay, type GivenAway, type ManualDiscountRow, type MoneyReport } from "@hetal/core";
import { BarList, Card, CardHeader, ChartCard, DonutChart, Link, Skeleton, StatTile, TrendChart, cn } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../../context";
import { compactRupees, groupByPeriod, partNote, plural, rupees, sumOf } from "../period";
import { LoadError } from "../shared";
import { UNIT_HEADER, chartTable, count, fillDays, share } from "./common";
import { ReportTable } from "./ReportTable";

export function Discounts({ report }: { report: MoneyReport }) {
  const can = useCan();
  const { sales, offers } = report;
  const given = sales.offerDiscountPaise + sales.manualDiscountPaise;
  const days = fillDays(report, sales.daily, (date) => ({ date, grossPaise: 0, discountPaise: 0, netPaise: 0 }));
  const { unit, groups } = groupByPeriod(days);
  const buckets = groups.map((g) => ({
    key: g.key,
    label: g.label,
    readout: g.readout,
    gross: sumOf(g.days, (d) => d.grossPaise),
    discount: sumOf(g.days, (d) => d.discountPaise),
    net: sumOf(g.days, (d) => d.netPaise),
  }));
  const kinds = [
    { key: "offer", label: "Offers", value: sales.offerDiscountPaise, tone: "primary" as const },
    { key: "manual", label: "One-off discounts", value: sales.manualDiscountPaise, tone: "series-2" as const },
  ];
  const bySaving = [...offers].sort((a, b) => b.savedPaise - a.savedPaise);
  const bridge = [
    ["At list price", rupees(sales.grossPaise)],
    ["Less offers", `− ${rupees(sales.offerDiscountPaise)}`],
    // Prices typed at billing: below the list price as a rule, above it now and then.
    ...(sales.ownPriceDiscountPaise
      ? [[sales.ownPriceDiscountPaise > 0 ? "Less own prices" : "Plus own prices", `${sales.ownPriceDiscountPaise > 0 ? "−" : "+"} ${rupees(Math.abs(sales.ownPriceDiscountPaise))}`] as const]
      : []),
    ["Less one-off discounts", `− ${rupees(sales.manualDiscountPaise)}`],
    ["Plus delivery fees", `+ ${rupees(sales.deliveryFeePaise)}`],
    ["Charged", rupees(sales.netPaise)],
  ] as readonly (readonly [string, string])[];

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Taken off" value={rupees(given)} hint={`${share(given, sales.grossPaise)} of the list value`} />
        <StatTile label="By offers" value={rupees(sales.offerDiscountPaise)} hint={plural(offers.length, "offer")} />
        <StatTile label="One-off discounts" value={rupees(sales.manualDiscountPaise)} hint="Given on single orders" />
        <StatTile label="Charged" value={rupees(sales.netPaise)} hint={`${plural(sales.orders, "order")}, delivery included`} />
      </div>

      <ChartCard
        title={`Discounts by ${unit}`}
        description="By the date the order is needed."
        footer={partNote(unit, report.from, report.to)}
        table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), [
          ["gross", "At list price", (b) => rupees(b.gross)],
          ["discount", "Taken off", (b) => rupees(b.discount)],
          ["net", "Charged", (b) => rupees(b.net)],
        ])}
      >
        <TrendChart
          valueLabel="Taken off"
          points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, value: b.discount }))}
          labels="peak"
          formatValue={rupees}
          formatShort={compactRupees}
          emptyText="No discount was given in this period."
          ariaLabel={`Discounts by ${unit}, ${rupees(given)} in total`}
        />
      </ChartCard>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <ChartCard title="Offers or one-off" table={chartTable("Kind", kinds, (k) => ({ key: k.key, name: k.label }), [["value", "Taken off", (k) => rupees(k.value)]])}>
          <DonutChart ariaLabel="Discounts by offers and one-off" segments={kinds} formatValue={rupees} formatShort={compactRupees} totalLabel="taken off" emptyText="No discount was given in this period." />
        </ChartCard>
        <ChartCard title="Offers by what they took off">
          <BarList ariaLabel="Offers by amount taken off, largest first" valueLabel="taken off" ranked maxRows={8} formatValue={rupees} emptyText="No offer was used in this period." items={bySaving.map((o) => ({ key: o.offerId, label: o.name, value: o.savedPaise, detail: plural(o.boxes, "box", "boxes") }))} />
        </ChartCard>
        <Card className="min-w-0 md:col-span-2 xl:col-span-1">
          <CardHeader title="From list price to charged" />
          <dl className="divide-y divide-border text-sm">
            {bridge.map(([label, value], i) => (
              <div key={label} className={cn("flex items-baseline justify-between gap-3 py-2.5 first:pt-0 last:pb-0", i === bridge.length - 1 && "font-semibold")}>
                <dt className="text-slate-700">{label}</dt>
                <dd className="whitespace-nowrap tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <ReportTable
        title="Offers used"
        noun="offer"
        rows={bySaving}
        rowKey={(o) => o.offerId}
        sortedBy={{ key: "saved", dir: "desc" }}
        empty="No offer was used in this period."
        columns={[
          {
            key: "name",
            header: "Offer",
            sort: (o) => o.name,
            cell: (o) =>
              can("discounts") ? (
                <Link href="/offers" className="font-medium hover:underline">
                  {o.name}
                </Link>
              ) : (
                <span className="font-medium">{o.name}</span>
              ),
          },
          { key: "orders", header: "Orders", numeric: true, sort: (o) => o.orders, cell: (o) => count(o.orders) },
          { key: "boxes", header: "Boxes", numeric: true, sort: (o) => o.boxes, cell: (o) => count(o.boxes), total: count(sumOf(offers, (o) => o.boxes)) },
          { key: "saved", header: "Taken off", numeric: true, sort: (o) => o.savedPaise, cell: (o) => rupees(o.savedPaise), total: rupees(sumOf(offers, (o) => o.savedPaise)) },
        ]}
      />

      {can("discounts") ? <OneOff from={report.from} to={report.to} /> : null}
      {can("discounts") ? <ByHand from={report.from} to={report.to} /> : null}

      <ReportTable
        title="Day by day"
        noun="day"
        rows={days}
        rowKey={(d) => d.date}
        sortedBy={{ key: "date", dir: "asc" }}
        columns={[
          { key: "date", header: "Date", sort: (d) => d.date, cell: (d) => <span className="whitespace-nowrap">{formatDay(d.date)}</span> },
          { key: "gross", header: "At list price", numeric: true, sort: (d) => d.grossPaise, cell: (d) => rupees(d.grossPaise), total: rupees(sales.grossPaise) },
          { key: "discount", header: "Taken off", numeric: true, sort: (d) => d.discountPaise, cell: (d) => rupees(d.discountPaise), total: rupees(sumOf(days, (d) => d.discountPaise)) },
          { key: "net", header: "Charged", numeric: true, sort: (d) => d.netPaise, cell: (d) => rupees(d.netPaise), total: rupees(sales.netPaise) },
        ]}
      />
    </div>
  );
}

/** What went out free, and what was sold at a price typed for it. Neither is in the discount figures above. */
function ByHand({ from, to }: { from: string; to: string }) {
  const { client, nav } = useApp();
  const query = useQuery(() => client.get<GivenAway>("/api/offers/given", { from, to }), [from, to]);
  if (query.error && !query.data) return <LoadError message={query.error} onRetry={query.reload} />;
  const data = query.data;
  if (!data) return <Skeleton className="h-40 w-full" />;
  const orderCell = (r: { orderRef: string; orderNo: string }) => (
    <Link href={`/orders/${r.orderRef}`} className="font-semibold whitespace-nowrap hover:underline">
      {r.orderNo}
    </Link>
  );
  return (
    <>
      <ReportTable
        title="Given free"
        noun="order"
        rows={data.free}
        rowKey={(r) => r.orderRef}
        onOpen={(r) => nav.push(`/orders/${r.orderRef}`)}
        sortedBy={{ key: "date", dir: "asc" }}
        empty="Nothing was given free in this period."
        columns={[
          { key: "order", header: "Order", sort: (r) => r.orderNo, cell: orderCell },
          { key: "date", header: "Date", from: "sm", sort: (r) => r.date, cell: (r) => <span className="whitespace-nowrap">{formatDay(r.date)}</span> },
          { key: "customer", header: "Customer", sort: (r) => r.customerName, cell: (r) => r.customerName },
          { key: "items", header: "Given free", cell: (r) => <span className="block min-w-44">{r.whole ? "Whole bill: " : ""}{r.items}</span> },
          { key: "value", header: "At list price", numeric: true, sort: (r) => r.listPaise, cell: (r) => rupees(r.listPaise), total: rupees(sumOf(data.free, (r) => r.listPaise)) },
          { key: "reason", header: "Reason", cell: (r) => <span className="block min-w-44">{r.reason || "—"}</span> },
          { key: "by", header: "Given by", from: "md", sort: (r) => r.by, cell: (r) => r.by },
        ]}
      />
      <ReportTable
        title="Own prices"
        noun="line"
        rows={data.ownPrices}
        rowKey={(r) => r.key}
        onOpen={(r) => nav.push(`/orders/${r.orderRef}`)}
        sortedBy={{ key: "date", dir: "asc" }}
        empty="No price was typed by hand in this period."
        columns={[
          { key: "order", header: "Order", sort: (r) => r.orderNo, cell: orderCell },
          { key: "date", header: "Date", from: "sm", sort: (r) => r.date, cell: (r) => <span className="whitespace-nowrap">{formatDay(r.date)}</span> },
          { key: "item", header: "Item", sort: (r) => r.item, cell: (r) => <span className="block min-w-40">{r.boxes} × {r.item}</span> },
          { key: "list", header: "List each", numeric: true, from: "sm", sort: (r) => r.listPaise, cell: (r) => rupees(r.listPaise) },
          { key: "price", header: "Charged each", numeric: true, sort: (r) => r.pricePaise, cell: (r) => rupees(r.pricePaise) },
          { key: "saved", header: "Below list", numeric: true, sort: (r) => r.savedPaise, cell: (r) => rupees(r.savedPaise), total: rupees(sumOf(data.ownPrices, (r) => r.savedPaise)) },
          { key: "by", header: "Set by", from: "md", sort: (r) => r.by, cell: (r) => r.by },
        ]}
      />
    </>
  );
}

/** Who gave what off a single order, and why. */
function OneOff({ from, to }: { from: string; to: string }) {
  const { client, nav } = useApp();
  const query = useQuery(() => client.get<ManualDiscountRow[]>("/api/offers/manual", { from, to }), [from, to]);
  if (query.error && !query.data) return <LoadError message={query.error} onRetry={query.reload} />;
  const rows = query.data;
  if (!rows) return <Skeleton className="h-40 w-full" />;
  return (
    <ReportTable
      title="One-off discounts"
      noun="order"
      rows={rows}
      rowKey={(r) => r.orderRef}
      onOpen={(r) => nav.push(`/orders/${r.orderRef}`)}
      sortedBy={{ key: "date", dir: "asc" }}
      empty="No one-off discount was given in this period."
      columns={[
        {
          key: "order",
          header: "Order",
          sort: (r) => r.orderNo,
          cell: (r) => (
            <Link href={`/orders/${r.orderRef}`} className="font-semibold whitespace-nowrap hover:underline">
              {r.orderNo}
            </Link>
          ),
        },
        { key: "date", header: "Needed", from: "sm", sort: (r) => r.date, cell: (r) => <span className="whitespace-nowrap">{formatDay(r.date)}</span> },
        { key: "customer", header: "Customer", sort: (r) => r.customerName, cell: (r) => r.customerName },
        { key: "amount", header: "Discount", numeric: true, sort: (r) => r.discountPaise, cell: (r) => rupees(r.discountPaise), total: rupees(sumOf(rows, (r) => r.discountPaise)) },
        // A table cell ignores min-width; the text needs its own, or a phone squeezes it to a word a line.
        { key: "reason", header: "Reason", cell: (r) => <span className="block min-w-44">{r.reason || "—"}</span> },
        { key: "by", header: "Given by", from: "md", sort: (r) => r.by, cell: (r) => r.by },
      ]}
    />
  );
}
