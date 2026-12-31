/** Money that actually came in, by the day it was paid. */
import { PAYMENT_CHANNELS, PAYMENT_CHANNEL_LABELS, PAYMENT_METHOD_LABELS, emptyMethodTotals, formatDay, type MoneyReport, type PaymentMethod } from "@hetal/core";
import { ChartCard, DonutChart, StatTile, TrendChart } from "@hetal/ui";
import { compactRupees, groupByPeriod, partNote, plural, rupees, sumOf } from "../period";
import { METHOD_TONES, UNIT_HEADER, chartTable, count, fillDays, methodSegments, methodsShown, share } from "./common";
import { ReportTable, type Column } from "./ReportTable";

type Day = MoneyReport["income"]["daily"][number] & { netPaise: number };

export function Income({ report }: { report: MoneyReport }) {
  const { income, sales } = report;
  const net = new Map(sales.daily.map((d) => [d.date, d.netPaise]));
  const days: Day[] = fillDays(report, income.daily, (date) => ({ date, ...emptyMethodTotals(), totalPaise: 0 })).map((d) => ({ ...d, netPaise: net.get(d.date) ?? 0 }));
  // A way of paying nobody used in the period is not given a column.
  // Added up without signs: a refund on one day must not hide the column its payment is in on another.
  const shown = methodsShown((m) => sumOf(days, (d) => Math.abs(d[`${m}Paise`])));
  const { unit, groups } = groupByPeriod(days);
  const buckets = groups.map((g) => ({
    key: g.key,
    label: g.label,
    readout: g.readout,
    by: Object.fromEntries(shown.map((m) => [m, sumOf(g.days, (d) => d[`${m}Paise`])])) as Record<PaymentMethod, number>,
    total: sumOf(g.days, (d) => d.totalPaise),
    net: sumOf(g.days, (d) => d.netPaise),
  }));
  type Bucket = (typeof buckets)[number];
  const methods = methodSegments(income.byMethod);
  const channels = PAYMENT_CHANNELS.map((key) => {
    const found = income.byChannel.find((c) => c.key === key);
    return { key, label: PAYMENT_CHANNEL_LABELS[key], value: found?.amountPaise ?? 0, detail: plural(found?.count ?? 0, "payment"), tone: key === "store" ? ("primary" as const) : ("series-2" as const) };
  });
  const atDoor = channels.find((c) => c.key === "delivery")?.value ?? 0;

  const columns: Column<Day>[] = [
    { key: "date", header: "Date", sort: (d) => d.date, cell: (d) => <span className="whitespace-nowrap">{formatDay(d.date)}</span> },
    ...shown.map((key): Column<Day> => {
      const field = `${key}Paise` as const;
      return { key, header: PAYMENT_METHOD_LABELS[key], numeric: true, from: "md", sort: (d) => d[field], cell: (d) => rupees(d[field]), total: rupees(sumOf(days, (d) => d[field])) };
    }),
    { key: "total", header: "Received", numeric: true, sort: (d) => d.totalPaise, cell: (d) => rupees(d.totalPaise), total: rupees(income.receivedPaise), className: "font-semibold" },
    { key: "net", header: "Net sales", numeric: true, sort: (d) => d.netPaise, cell: (d) => rupees(d.netPaise), total: rupees(sales.netPaise) },
  ];

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Money received" value={rupees(income.receivedPaise)} hint="By the date it was paid" spark={buckets.length > 1 ? buckets.map((b) => b.total) : undefined} sparkLabel={`Money received by ${unit}`} />
        <StatTile label="Payments" value={count(income.count)} hint={income.count ? `Average ${rupees(income.receivedPaise / income.count)}` : "None in this period"} />
        <StatTile label="Net sales" value={rupees(sales.netPaise)} hint={sales.returnedPaise ? `After discounts · ${rupees(sales.netPaise - sales.returnedPaise)} after ${rupees(sales.returnedPaise)} of returns` : "By the date needed, after discounts"} />
        <StatTile label="Taken on delivery" value={rupees(atDoor)} hint={`${share(atDoor, income.receivedPaise)} of the money received`} />
        {methods.map((m) => (
          <StatTile key={m.key} label={m.label} value={rupees(m.value)} hint={`${share(m.value, income.receivedPaise)} · ${m.detail}`} />
        ))}
      </div>

      <ChartCard
        title={`Money received by ${unit} and method`}
        footer={partNote(unit, report.from, report.to)}
        table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), [
          ...shown.map((key): [string, string, (b: Bucket) => string] => [key, PAYMENT_METHOD_LABELS[key], (b) => rupees(b.by[key])]),
          ["total", "Total", (b) => rupees(b.total)],
        ])}
      >
        <TrendChart
          kind="stacked-columns"
          valueLabel="Received"
          series={shown.map((key) => ({ key, label: PAYMENT_METHOD_LABELS[key], tone: METHOD_TONES[key] }))}
          points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: b.by }))}
          labels="peak"
          formatValue={rupees}
          formatShort={compactRupees}
          height={200}
          emptyText="No money received in this period."
          ariaLabel={`Money received by ${unit}, ${rupees(income.receivedPaise)} in total`}
        />
      </ChartCard>

      <ChartCard
        title={`Sales and money received by ${unit}`}
        description="Sales count on the date the order is needed, money on the date it is paid."
        table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), [
          ["net", "Net sales", (b) => rupees(b.net)],
          ["total", "Received", (b) => rupees(b.total)],
        ])}
      >
        <TrendChart
          kind="lines"
          valueLabel="Amount"
          series={[
            { key: "net", label: "Net sales" },
            { key: "received", label: "Money received", tone: "series-2" },
          ]}
          points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: { net: b.net, received: b.total } }))}
          formatValue={rupees}
          formatShort={compactRupees}
          ariaLabel={`Net sales and money received by ${unit}`}
        />
      </ChartCard>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ChartCard title="By method" table={chartTable("Method", methods, (m) => ({ key: m.key, name: m.label }), [["amount", "Amount", (m) => rupees(m.value)], ["count", "Payments", (m) => m.detail]])}>
          <DonutChart ariaLabel="Money received by payment method" segments={methods} formatValue={rupees} formatShort={compactRupees} totalLabel="received" emptyText="No money received in this period." />
        </ChartCard>
        <ChartCard title="Where it was taken" table={chartTable("Where", channels, (c) => ({ key: c.key, name: c.label }), [["amount", "Amount", (c) => rupees(c.value)], ["count", "Payments", (c) => c.detail]])}>
          <DonutChart ariaLabel="Money received at the shop and on delivery" segments={channels} formatValue={rupees} formatShort={compactRupees} totalLabel="received" emptyText="No money received in this period." />
        </ChartCard>
      </div>

      <ReportTable title="Day by day" noun="day" rows={days} rowKey={(d) => d.date} sortedBy={{ key: "date", dir: "asc" }} columns={columns} />
    </div>
  );
}
