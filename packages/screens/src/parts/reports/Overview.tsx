/** Sales of the period at a glance: by the date the order is needed, confirmed orders only. */
import { CATEGORY_LABELS, FULFILMENTS, ORDER_SOURCES, formatDay, formatWeight, todayIso, type MoneyReport, type ReportSummary, emptyMethodTotals } from "@hetal/core";
import { BarList, Button, CalendarHeat, Card, ChartCard, DonutChart, EmptyState, StatTile, TrendChart, cn, type TrendPoint } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { bucketise, compactRupees, groupByPeriod, partNote, plural, rupees, shortDate, sumOf, type Bucket } from "../period";
import { FULFILMENT_LABELS, FULFILMENT_TONES, SOURCE_LABELS, SOURCE_TONES, UNIT_HEADER, chartTable, count, fillDays, methodSegments } from "./common";
import { ReportTable, type Column } from "./ReportTable";

const PACKS = [
  ["250", "250 g"],
  ["300", "300 g"],
  ["500", "500 g"],
  ["1000", "1 kg"],
  ["each", "Each"],
  ["mixed", "Mixed"],
  ["special", "Special"],
  ["loose", "Loose"],
] as const;
/** Monday first. */
const WEEK = [
  [1, "Mon", "Monday"],
  [2, "Tue", "Tuesday"],
  [3, "Wed", "Wednesday"],
  [4, "Thu", "Thursday"],
  [5, "Fri", "Friday"],
  [6, "Sat", "Saturday"],
  [0, "Sun", "Sunday"],
] as const;

type Day = ReportSummary["daily"][number];

const unconfirmed = (report: ReportSummary) => report.byStatus.reduce((sum, s) => (s.key === "draft" || s.key === "on_hold" || s.key === "awaiting_approval" ? sum + s.orders : sum), 0);

export function Overview({ report, money, onWiden }: { report: ReportSummary; money: MoneyReport | null; onWiden?: () => void }) {
  if (!report.totals.orders && !money?.income.receivedPaise) {
    const waiting = unconfirmed(report);
    return (
      <Card>
        <EmptyState
          title="No confirmed orders in this period"
          description={waiting ? `${plural(waiting, "order")} still waiting to be confirmed will appear once confirmed.` : "Orders needed after today show under Next 30 days."}
          action={onWiden ? <Button onClick={onWiden}>Show this financial year</Button> : undefined}
        />
      </Card>
    );
  }
  return <Figures report={report} money={money} />;
}

function Figures({ report, money }: { report: ReportSummary; money: MoneyReport | null }) {
  const { nav } = useApp();
  const can = useCan();
  const { totals, previous } = report;
  const { unit, buckets } = bucketise(report.daily);
  const days = report.daily.length;
  const versus = `previous ${plural(days, "day")}`;
  const per = `by ${unit}`;
  // Payments by the day they were taken, to lay beside sales.
  const takings = money ? fillDays(report, money.income.daily, (date) => ({ date, ...emptyMethodTotals(), totalPaise: 0 })) : [];
  const received = new Map(groupByPeriod(takings).groups.map((g) => [g.key, sumOf(g.days, (d) => d.totalPaise)]));
  const takenOn = new Map(takings.map((d) => [d.date, d.totalPaise]));

  const openDay = unit === "day" ? (point: TrendPoint) => nav.push(`/orders?date=${point.key}`) : undefined;
  const openLabel = (point: TrendPoint) => `Open ${shortDate(point.key)} in the order book`;
  const points = (value: (b: Bucket) => number): TrendPoint[] => buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, value: value(b) }));
  const periodTable = (columns: [string, string, (b: Bucket) => string | number][]) => chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), columns);
  // Bookings still coming in cannot be compared with a finished period: it would always read as a fall.
  const change = (current: number, before: number, format: (n: number) => string) => (report.to > todayIso() ? undefined : { current, previous: before, versus, format });
  const spark = (value: (b: Bucket) => number, what: string) => (buckets.length > 1 ? { spark: buckets.map(value), sparkLabel: `${what} ${per} across the period` } : {});

  const previousAverage = previous.orders ? Math.round(previous.valuePaise / previous.orders) : 0;
  const unpaidShare = totals.valuePaise ? Math.round((totals.outstandingPaise / totals.valuePaise) * 100) : 0;
  const discounts = money ? money.sales.offerDiscountPaise + money.sales.manualDiscountPaise : null;

  const fulfilment = FULFILMENTS.map((key) => {
    const found = report.byFulfilment.find((f) => f.key === key);
    return { key, label: FULFILMENT_LABELS[key], value: found?.orders ?? 0, detail: rupees(found?.valuePaise ?? 0), tone: FULFILMENT_TONES[key] };
  });
  const sources = ORDER_SOURCES.map((key) => {
    const found = report.bySource.find((s) => s.key === key);
    return { key, label: SOURCE_LABELS[key], value: found?.orders ?? 0, detail: rupees(found?.valuePaise ?? 0), tone: SOURCE_TONES[key] };
  });
  const methods = methodSegments(report.byPaymentMethod);
  const categories = [...report.byCategory].sort((a, b) => b.valuePaise - a.valuePaise);
  // Loose sweets by weight are counted in bags: shown only when some were sold.
  const packs = PACKS.map(([key, label]) => ({ key, label, value: report.packSizes.find((p) => p.key === key)?.boxes ?? 0 })).filter((p) => p.key !== "loose" || p.value);
  const weekdays = WEEK.map(([weekday, label, long]) => {
    const found = report.weekdays.find((w) => w.weekday === weekday);
    return { key: String(weekday), label, readout: long, orders: found?.orders ?? 0, boxes: found?.boxes ?? 0 };
  });
  const orderCount = (n: number) => plural(n, "order");

  const columns: Column<Day>[] = [
    { key: "date", header: "Date", sort: (d) => d.date, cell: (d) => <span className="whitespace-nowrap">{formatDay(d.date)}</span> },
    { key: "orders", header: "Orders", numeric: true, sort: (d) => d.orders, cell: (d) => d.orders, total: count(totals.orders) },
    { key: "pickup", header: "Pickup", numeric: true, from: "md", sort: (d) => d.pickup, cell: (d) => d.pickup, total: count(sumOf(report.daily, (d) => d.pickup)) },
    { key: "delivery", header: "Delivery", numeric: true, from: "md", sort: (d) => d.delivery, cell: (d) => d.delivery, total: count(sumOf(report.daily, (d) => d.delivery)) },
    { key: "boxes", header: "Boxes", numeric: true, from: "sm", sort: (d) => d.boxes, cell: (d) => d.boxes, total: count(totals.boxes) },
    { key: "value", header: "Sales value", numeric: true, sort: (d) => d.valuePaise, cell: (d) => rupees(d.valuePaise), total: rupees(totals.valuePaise) },
  ];
  // Only a period with credit notes is given the two columns.
  if (totals.returnedPaise)
    columns.push(
      { key: "returns", header: "Returns", numeric: true, sort: (d) => d.returnedPaise, cell: (d) => rupees(d.returnedPaise), total: rupees(totals.returnedPaise) },
      { key: "after", header: "After returns", numeric: true, sort: (d) => d.valuePaise - d.returnedPaise, cell: (d) => rupees(d.valuePaise - d.returnedPaise), total: rupees(totals.valuePaise - totals.returnedPaise) },
    );
  if (money) columns.push({ key: "received", header: "Received", numeric: true, sort: (d) => takenOn.get(d.date) ?? 0, cell: (d) => rupees(takenOn.get(d.date) ?? 0), total: rupees(money.income.receivedPaise) });

  const trendColumns: [string, string, (b: Bucket) => string | number][] = [
    ["orders", "Orders", (b) => b.orders],
    ["boxes", "Boxes", (b) => b.boxes],
    ["value", "Sales value", (b) => rupees(b.valuePaise)],
  ];
  if (money) trendColumns.push(["received", "Received", (b) => rupees(received.get(b.key) ?? 0)]);

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Sales value" value={rupees(totals.valuePaise)} delta={change(totals.valuePaise, previous.valuePaise, rupees)} hint={totals.returnedPaise ? `${rupees(totals.valuePaise - totals.returnedPaise)} after ${rupees(totals.returnedPaise)} of returns` : undefined} {...spark((b) => b.valuePaise, "Sales value")} />
        <StatTile label="Money received" value={money ? rupees(money.income.receivedPaise) : "—"} hint={money ? `${plural(money.income.count, "payment")} taken in the period` : "Loading"} />
        <StatTile label="Orders" value={count(totals.orders)} delta={change(totals.orders, previous.orders, count)} {...spark((b) => b.orders, "Orders")} />
        <StatTile label="Boxes" value={count(totals.boxes)} delta={change(totals.boxes, previous.boxes, count)} {...spark((b) => b.boxes, "Boxes")} />
        <StatTile label="Average order" value={rupees(totals.averageOrderPaise)} delta={change(totals.averageOrderPaise, previousAverage, rupees)} />
        <StatTile label="Collected on these orders" value={rupees(totals.collectedPaise)} delta={change(totals.collectedPaise, previous.collectedPaise, rupees)} />
        <StatTile label="Still to collect" value={rupees(totals.outstandingPaise)} hint={totals.outstandingPaise ? `${unpaidShare}% of the sales value is unpaid` : "Everything is paid"} />
        <StatTile label="Discounts given" value={discounts === null ? "—" : rupees(discounts)} hint="Offers and one-off discounts" />
      </div>

      <ChartCard title={money ? `Sales and money received ${per}` : `Sales value ${per}`} description={openDay ? "Press a day to open it in the order book." : undefined} footer={partNote(unit, report.from, report.to)} table={periodTable(trendColumns)}>
        {money ? (
          <TrendChart
            kind="lines"
            valueLabel="Amount"
            series={[
              { key: "sales", label: "Sales" },
              { key: "received", label: "Money received", tone: "series-2" },
            ]}
            points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: { sales: b.valuePaise, received: received.get(b.key) ?? 0 } }))}
            formatValue={rupees}
            formatShort={compactRupees}
            onSelect={openDay}
            selectLabel={openLabel}
            height={150}
            ariaLabel={`Sales and money received ${per}, ${rupees(totals.valuePaise)} of sales`}
          />
        ) : (
          <TrendChart kind="area" valueLabel="Sales value" points={points((b) => b.valuePaise)} labels="peak" formatValue={rupees} formatShort={compactRupees} onSelect={openDay} selectLabel={openLabel} ariaLabel={`Sales value ${per}, ${rupees(totals.valuePaise)} in total`} />
        )}
      </ChartCard>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <ChartCard
          title={`Orders ${per}: pickup and delivery`}
          table={periodTable([
            ["pickup", "Pickup", (b) => b.pickup],
            ["delivery", "Delivery", (b) => b.delivery],
            ["orders", "All orders", (b) => b.orders],
          ])}
        >
          <TrendChart
            kind="stacked-columns"
            valueLabel="Orders"
            series={[
              { key: "pickup", label: "Pickup" },
              { key: "delivery", label: "Delivery" },
            ]}
            points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: { pickup: b.pickup, delivery: b.delivery } }))}
            labels={buckets.length <= 14 ? "all" : "peak"}
            onSelect={openDay}
            selectLabel={openLabel}
            height={150}
            ariaLabel={`Orders ${per}, split into pickup and delivery`}
          />
        </ChartCard>
        <ChartCard title={`Boxes ${per}`} table={periodTable([["boxes", "Boxes", (b) => b.boxes]])}>
          {/* The space above keeps both baselines level: the chart beside this one has a legend. */}
          <TrendChart valueLabel="Boxes" points={points((b) => b.boxes)} labels={buckets.length <= 14 ? "all" : "peak"} onSelect={openDay} selectLabel={openLabel} height={150} className="xl:pt-7" ariaLabel={`Boxes ${per}, ${totals.boxes} in total`} />
        </ChartCard>
      </div>

      {days >= 14 ? (
        <ChartCard
          title="Busy days"
          description="Darker days sold more, by the date the order is needed."
          table={chartTable("Date", report.daily, (d) => ({ key: d.date, name: formatDay(d.date) }), [
            ["orders", "Orders", (d) => d.orders],
            ["value", "Sales value", (d) => rupees(d.valuePaise)],
          ])}
        >
          <CalendarHeat
            ariaLabel="Sales value on each day of the period"
            days={report.daily.map((d) => ({ date: d.date, value: d.valuePaise, readout: `${formatDay(d.date)}: ${rupees(d.valuePaise)} from ${plural(d.orders, "order")}` }))}
            formatValue={compactRupees}
            onSelect={(day) => nav.push(`/orders?date=${day.date}`)}
            openLabel={(day) => `Open ${shortDate(day.date)} in the order book`}
          />
        </ChartCard>
      ) : null}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        <ChartCard title="Pickup or delivery" table={chartTable("How", fulfilment, (s) => ({ key: s.key, name: s.label }), [["orders", "Orders", (s) => s.value], ["value", "Sales value", (s) => s.detail]])}>
          <DonutChart ariaLabel="Orders by pickup and delivery" segments={fulfilment} formatValue={orderCount} formatShort={count} totalLabel="orders" />
        </ChartCard>
        <ChartCard title="Where orders come from" table={chartTable("Source", sources, (s) => ({ key: s.key, name: s.label }), [["orders", "Orders", (s) => s.value], ["value", "Sales value", (s) => s.detail]])}>
          <DonutChart ariaLabel="Orders by where they were taken" segments={sources} formatValue={orderCount} formatShort={count} totalLabel="orders" />
        </ChartCard>
        <ChartCard title="How these orders were paid" className="md:max-lg:col-span-2" table={chartTable("Method", methods, (s) => ({ key: s.key, name: s.label }), [["amount", "Amount", (s) => rupees(s.value)]])}>
          <DonutChart ariaLabel="Money received on these orders by payment method" segments={methods} formatValue={rupees} formatShort={compactRupees} totalLabel="paid" emptyText="No payment received on these orders yet." />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ChartCard title="Top sweets by weight" description="Weight is from plain and mixed boxes and loose sales; pieces are those in special boxes.">
          <BarList
            ariaLabel="Top sweets by weight, heaviest first"
            valueLabel="by weight"
            ranked
            maxRows={10}
            formatValue={(grams) => (grams ? formatWeight(grams) : "")}
            items={report.topProducts.map((p) => ({ key: p.productId, label: p.name, value: p.weightGrams, detail: p.pieces ? `${count(p.pieces)} pc` : undefined }))}
          />
        </ChartCard>
        <ChartCard title="Category mix by sales value">
          <BarList
            ariaLabel="Sales value by category, largest first"
            valueLabel="in sales"
            showShare
            maxRows={10}
            formatValue={rupees}
            items={categories.map((c) => ({ key: c.key, label: CATEGORY_LABELS[c.key], value: c.valuePaise, detail: [c.weightGrams ? formatWeight(c.weightGrams) : "", c.pieces ? `${count(c.pieces)} pc` : ""].filter(Boolean).join(" + ") }))}
          />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ChartCard title="Boxes by pack size" table={chartTable("Pack", packs, (p) => ({ key: p.key, name: p.label }), [["boxes", "Boxes", (p) => p.value]])}>
          <TrendChart valueLabel="Boxes" points={packs} labels="all" height={140} ariaLabel="Boxes ordered in each pack size" />
        </ChartCard>
        <ChartCard
          title="Orders by day of the week"
          table={chartTable("Day", weekdays, (w) => ({ key: w.key, name: w.readout }), [
            ["orders", "Orders", (w) => w.orders],
            ["boxes", "Boxes", (w) => w.boxes],
          ])}
        >
          <TrendChart valueLabel="Orders" points={weekdays.map((w) => ({ key: w.key, label: w.label, readout: w.readout, value: w.orders }))} labels="all" height={140} ariaLabel="Orders needed on each day of the week" />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <ChartCard title="Top customers by sales value" description="Press a name to see them." className="lg:col-span-2">
          <BarList
            ariaLabel="Top customers by sales value, largest first"
            valueLabel="in sales"
            ranked
            maxRows={10}
            formatValue={rupees}
            items={report.topCustomers.map((c) => ({ key: c.customerId, label: c.name, value: c.valuePaise, detail: plural(c.orders, "order") }))}
            onSelect={(item) => {
              const ref = can("customers") ? money?.customers.find((c) => c.customerId === item.key)?.ref : undefined;
              nav.push(ref ? `/customers/${ref}` : `/orders?search=${encodeURIComponent(item.label)}`);
            }}
          />
        </ChartCard>
        <Card className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">Off plan</h2>
          <p className="mt-0.5 mb-3 text-sm text-slate-500">Worth a look in this period.</p>
          <dl className="divide-y divide-border text-sm">
            {(
              [
                ["Late requests taken", totals.lateOrders],
                ["Changed after confirming", totals.amendedOrders],
                ["Cancelled", totals.cancelledOrders],
                ["Failed final checks", totals.failedChecks],
                ["Not confirmed, so not counted", unconfirmed(report)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <dt className="text-slate-700">{label}</dt>
                <dd className={cn("font-semibold tabular-nums", value ? "text-slate-900" : "text-slate-500")}>{count(value)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <ReportTable title="Day by day" noun="day" rows={report.daily} rowKey={(d) => d.date} onOpen={(d) => nav.push(`/orders?date=${d.date}`)} sortedBy={{ key: "date", dir: "asc" }} columns={columns} />
    </div>
  );
}
