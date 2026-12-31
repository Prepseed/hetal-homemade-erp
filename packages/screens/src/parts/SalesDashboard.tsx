/** Sales and money received on the Dashboard, over the period chosen there. Only for people who may see reports. */
import { CATEGORY_LABELS, FULFILMENTS, ORDER_SOURCES, addDays, formatDay, timeLabel, todayIso, type SalesSnapshot } from "@hetal/core";
import { BarList, Button, Card, ChartCard, DonutChart, EmptyState, Link, Notice, Skeleton, SkeletonStat, Spinner, StatTile, TrendChart, cn, keyLabel, type ChartTableData, type TrendPoint } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { ExportMenu, type ExportChoice } from "./ExportControls";
import { PeriodBar, useListPeriod } from "./ListPeriod";
import { compactRupees, groupByPeriod, longDate, partNote, plural, rupees, shortDate, sumOf } from "./period";
import { FULFILMENT_LABELS, FULFILMENT_TONES, SOURCE_LABELS, SOURCE_TONES, count, methodSegments, reportHref } from "./reports/common";
import { useSteady } from "./ReportPeriod";
import { LoadError } from "./shared";

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Sales beside money received, the one pairing every time chart here shows. */
const MONEY_SERIES = [
  { key: "sales", label: "Sales" },
  { key: "received", label: "Money received", tone: "series-2" as const },
];
const money = (sales: number, received: number) => ({ sales, received });

export function SalesDashboard() {
  const { client } = useApp();
  const period = useListPeriod("dashboard", "today");
  const { from, to, problem } = period;
  const query = useQuery(() => (problem ? Promise.resolve(null) : client.get<SalesSnapshot>("/api/dashboard/money", { from, to })), [from, to, problem]);
  const { data, stale } = useSteady(query, !problem);
  const today = todayIso();
  const tomorrow = addDays(today, 1);
  const between = from === to ? shortDate(from) : `${shortDate(from)} to ${shortDate(to)}`;
  const range = { from, to };

  const choices: ExportChoice[] = problem
    ? []
    : [
        { kind: "sales", label: "Sales summary", description: `Totals, days, sweets, customers · ${between}`, params: range },
        { kind: "orders", label: "Orders", description: `One row for each order · ${between}`, params: range },
        { kind: "payments", label: "Payments", description: `Money received, by method · ${between}`, params: range },
        { kind: "collections", label: "Collections", description: `By payment date and who took it · ${between}`, params: range },
        { kind: "production", label: "Kitchen sheet for tomorrow", description: `Quantities needed ${shortDate(tomorrow)}`, params: { date: tomorrow } },
      ];

  return (
    <section className="mt-3" aria-label="Sales and income">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">Sales &amp; income</h2>
        <PeriodBar period={period} group="Dashboard" />
        {stale ? <Spinner size="sm" /> : null}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <Link href={problem ? "/reports" : reportHref("overview", range)} className="text-sm font-semibold text-brand-700 hover:underline">
            Open reports ({keyLabel("alt+r")})
          </Link>
          <ExportMenu group="Dashboard" choices={choices} />
        </div>
      </div>

      {problem ? <Notice tone="warning">{problem}</Notice> : null}
      {query.error && !data && !problem ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {data ? (
        <div className={cn("transition-opacity duration-(--motion-base)", stale && "opacity-60")} aria-busy={stale || undefined}>
          <Figures data={data} onWiden={period.span === "30d" ? undefined : () => period.choose("30d")} />
        </div>
      ) : problem || query.error ? null : (
        <div aria-busy="true" className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <SkeletonStat key={i} />
            ))}
          </div>
          <Skeleton className="h-72 w-full" />
        </div>
      )}
    </section>
  );
}

/** The same figures as the chart above it, as a table. */
function moneyTable(header: string, points: TrendPoint[]): ChartTableData {
  return {
    columns: [
      { key: "period", header },
      { key: "sales", header: "Sales", numeric: true },
      { key: "received", header: "Received", numeric: true },
    ],
    rows: points.map((p) => ({ key: p.key, cells: { period: p.readout ?? p.label, sales: rupees(p.values?.sales ?? 0), received: rupees(p.values?.received ?? 0) } })),
  };
}

function Figures({ data, onWiden }: { data: SalesSnapshot; onWiden?: () => void }) {
  const { nav } = useApp();
  const can = useCan();
  const today = todayIso();
  const { from, to, previous } = data;
  const days = daysBetween(from, to);
  const single = days === 1;
  const range = { from, to };
  const name = single ? (from === today ? "today" : `on ${shortDate(from)}`) : `${shortDate(from)} to ${shortDate(to)}`;
  const versus = single ? (from === today ? "yesterday" : "the day before") : `previous ${days} days`;
  // Orders booked for later days are still coming in: against a finished period that would always read as a fall.
  const change = (current: number, before: number, format: (n: number) => string, goodWhen?: "up" | "down" | "none") => (to > today ? undefined : { current, previous: before, versus, format, goodWhen });

  // A one-day period still gets a week of trend from the server; a longer one is charted as chosen.
  const inPeriod = data.daily.filter((d) => d.date >= from && d.date <= to);
  const trend = single ? data.daily : inPeriod;
  const spark = (value: (d: SalesSnapshot["daily"][number]) => number, what: string) =>
    trend.length > 1 ? { spark: trend.map(value), sparkLabel: `${what} by day, ${single ? `the ${trend.length} days to ${shortDate(to)}` : "across the period"}` } : {};
  const previousAverage = previous.orders ? Math.round(previous.salesPaise / previous.orders) : 0;
  const nothing = !data.orders && !data.receivedPaise;

  const dayPoints: TrendPoint[] = trend.map((d) => ({ key: d.date, label: shortDate(d.date), readout: formatDay(d.date), values: money(d.salesPaise, d.receivedPaise) }));
  const openDay = (point: TrendPoint) => nav.push(`/orders?date=${point.key}`);
  const openLabel = (point: TrendPoint) => `Open ${shortDate(point.key)} in the order book`;

  const salesHint =
    [
      data.returnedPaise ? `${rupees(data.salesPaise - data.returnedPaise)} after ${rupees(data.returnedPaise)} of returns` : "",
      data.counter.bills ? `Counter ${rupees(data.counter.salesPaise)} · ${plural(data.counter.bills, "bill")}` : "",
    ]
      .filter(Boolean)
      .join(" · ") || undefined;

  const tiles = (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <StatTile label="Sales" value={rupees(data.salesPaise)} delta={change(data.salesPaise, previous.salesPaise, rupees)} hint={salesHint} href={reportHref("overview", range)} {...spark((d) => d.salesPaise, "Sales")} />
      <StatTile label="Money received" value={rupees(data.receivedPaise)} delta={change(data.receivedPaise, previous.receivedPaise, rupees)} href={reportHref("income", range)} {...spark((d) => d.receivedPaise, "Money received")} />
      <StatTile label="Orders" value={count(data.orders)} delta={change(data.orders, previous.orders, count)} {...spark((d) => d.orders, "Orders")} />
      <StatTile label="Boxes" value={count(data.boxes)} delta={change(data.boxes, previous.boxes, count)} {...spark((d) => d.boxes, "Boxes")} />
      <StatTile label="Average order" value={rupees(data.averageOrderPaise)} delta={change(data.averageOrderPaise, previousAverage, rupees)} />
      <StatTile label="Discounts given" value={rupees(data.discountPaise)} hint="Offers and one-off discounts" href={reportHref("discounts", range)} />
      <StatTile label="Still to collect" value={rupees(data.duePaise)} hint="Every unpaid order, any date" href={can("billing") ? "/collections" : reportHref("dues")} />
      <StatTile label="With delivery staff" value={rupees(data.withDeliveryPaise)} hint="Taken at the door, not handed in" href={can("billing") ? "/collections" : undefined} />
    </div>
  );

  const weekTitle = `The ${trend.length} days to ${shortDate(to)}`;
  const week = (
    <ChartCard title={weekTitle} description="Press a day to open it in the order book." table={moneyTable("Date", dayPoints)} className={nothing ? "xl:col-span-3" : undefined}>
      <TrendChart valueLabel="Amount" series={[MONEY_SERIES[0]!, { ...MONEY_SERIES[1]!, mark: "line" }]} points={dayPoints} formatValue={rupees} formatShort={compactRupees} onSelect={openDay} selectLabel={openLabel} ariaLabel={`Sales and money received by day, ${weekTitle.toLowerCase()}`} />
    </ChartCard>
  );

  return (
    <div className="stagger space-y-3">
      <p className="text-xs text-slate-500">
        {single ? `${from === today ? "Today, " : ""}${formatDay(from)}` : `${longDate(from)} to ${longDate(to)} (${days} days)`}
        {to > today ? " · includes orders booked for later days" : ` · compared with ${versus}`}
      </p>
      {tiles}

      {nothing ? (
        <>
          <Card>
            <EmptyState compact title={`No sales or payments ${single ? name : "in this period"}`} description="Charts for the period appear with the first order or payment." action={onWiden ? <Button variant="secondary" onClick={onWiden}>Show 30 days</Button> : undefined} />
          </Card>
          {single && trend.length > 1 ? week : null}
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
            {single ? <ByTheHour data={data} name={name} className="xl:col-span-2" /> : <OverDays data={data} days={inPeriod} className="xl:col-span-2" />}
            {single ? week : <BusyHours data={data} />}
          </div>
          <Splits data={data} />
          <Leaders data={data} />
        </>
      )}
    </div>
  );
}

/** Hours from the shop's day (9 AM to 8 PM), widened to whatever was actually busy. */
function hoursOf(data: SalesSnapshot) {
  const busy = data.hourly.filter((h) => h.orders || h.salesPaise || h.receivedPaise).map((h) => h.hour);
  const first = Math.min(9, ...busy);
  const last = Math.max(20, ...busy);
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const hour = first + i;
    const found = data.hourly.find((h) => h.hour === hour);
    return {
      key: String(hour),
      label: `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`,
      readout: `${timeLabel(`${String(hour).padStart(2, "0")}:00`)} to ${timeLabel(`${String((hour + 1) % 24).padStart(2, "0")}:00`)}`,
      orders: found?.orders ?? 0,
      salesPaise: found?.salesPaise ?? 0,
      receivedPaise: found?.receivedPaise ?? 0,
    };
  });
}

function ByTheHour({ data, name, className }: { data: SalesSnapshot; name: string; className?: string }) {
  const hours = hoursOf(data);
  const points: TrendPoint[] = hours.map((h) => ({ key: h.key, label: h.label, readout: h.readout, values: money(h.salesPaise, h.receivedPaise) }));
  // An order with no time cannot be placed on an hour: say so, or the columns seem not to add up to the day.
  const untimed = data.salesPaise - sumOf(hours, (h) => h.salesPaise);
  return (
    <ChartCard
      title={`Sales and money received by the hour, ${name}`}
      description="Sales by the time the order is needed, money by the time it was taken."
      footer={untimed > 0 ? `${rupees(untimed)} of sales is for orders with no time, so it is not in the columns.` : undefined}
      table={moneyTable("Hour", points)}
      className={className}
    >
      <TrendChart valueLabel="Amount" series={[MONEY_SERIES[0]!, { ...MONEY_SERIES[1]!, mark: "line" }]} points={points} formatValue={rupees} formatShort={compactRupees} ariaLabel={`Sales and money received by hour ${name}`} />
    </ChartCard>
  );
}

function OverDays({ data, days, className }: { data: SalesSnapshot; days: SalesSnapshot["daily"]; className?: string }) {
  const { nav } = useApp();
  const { unit, groups } = groupByPeriod(days);
  const points: TrendPoint[] = groups.map((g) => ({ key: g.key, label: g.label, readout: g.readout, values: money(sumOf(g.days, (d) => d.salesPaise), sumOf(g.days, (d) => d.receivedPaise)) }));
  return (
    <ChartCard
      title={`Sales and money received by ${unit}`}
      description={unit === "day" ? "Press a day to open it in the order book." : undefined}
      footer={partNote(unit, data.from, data.to)}
      table={moneyTable(unit === "day" ? "Date" : unit === "week" ? "Week" : "Month", points)}
      className={className}
    >
      <TrendChart
        kind="lines"
        valueLabel="Amount"
        series={MONEY_SERIES}
        points={points}
        formatValue={rupees}
        formatShort={compactRupees}
        onSelect={unit === "day" ? (point) => nav.push(`/orders?date=${point.key}`) : undefined}
        selectLabel={(point) => `Open ${shortDate(point.key)} in the order book`}
        height={200}
        ariaLabel={`Sales and money received by ${unit}, ${rupees(data.salesPaise)} of sales and ${rupees(data.receivedPaise)} received`}
      />
    </ChartCard>
  );
}

function BusyHours({ data }: { data: SalesSnapshot }) {
  const hours = hoursOf(data);
  const untimed = data.orders - sumOf(hours, (h) => h.orders);
  return (
    <ChartCard
      title="Busiest hours"
      description="Orders by the time they are needed, over the period."
      footer={untimed > 0 ? `${plural(untimed, "order")} with no time ${untimed === 1 ? "is" : "are"} not shown.` : undefined}
      table={{
        columns: [
          { key: "hour", header: "Hour" },
          { key: "orders", header: "Orders", numeric: true },
          { key: "received", header: "Received", numeric: true },
        ],
        rows: hours.map((h) => ({ key: h.key, cells: { hour: h.readout, orders: h.orders, received: rupees(h.receivedPaise) } })),
      }}
    >
      <TrendChart valueLabel="Orders" points={hours.map((h) => ({ key: h.key, label: h.label, readout: h.readout, value: h.orders }))} labels="peak" height={200} ariaLabel="Orders by the hour they are needed" />
    </ChartCard>
  );
}

const splitTable = (header: string, value: string, segments: { key: string; label: string; value: number }[], format: (n: number) => string): ChartTableData => ({
  columns: [
    { key: "name", header },
    { key: "value", header: value, numeric: true },
  ],
  rows: segments.map((s) => ({ key: s.key, cells: { name: s.label, value: format(s.value) } })),
});

function Splits({ data }: { data: SalesSnapshot }) {
  const methods = methodSegments(data.byMethod);
  const fulfilment = FULFILMENTS.map((key) => {
    const found = data.byFulfilment.find((f) => f.key === key);
    return { key, label: FULFILMENT_LABELS[key], value: found?.orders ?? 0, detail: rupees(found?.valuePaise ?? 0), tone: FULFILMENT_TONES[key] };
  });
  const sources = ORDER_SOURCES.map((key) => {
    const found = data.bySource.find((s) => s.key === key);
    return { key, label: SOURCE_LABELS[key], value: found?.orders ?? 0, detail: rupees(found?.valuePaise ?? 0), tone: SOURCE_TONES[key] };
  });
  const orders = (n: number) => plural(n, "order");

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
      <ChartCard title="How money came in" table={splitTable("Method", "Received", methods, rupees)}>
        <DonutChart ariaLabel="Money received by payment method" segments={methods} formatValue={rupees} formatShort={compactRupees} totalLabel="received" emptyText="No money received in this period." />
      </ChartCard>
      <ChartCard title="Pickup or delivery" table={splitTable("How", "Orders", fulfilment, count)}>
        <DonutChart ariaLabel="Orders by pickup and delivery" segments={fulfilment} formatValue={orders} formatShort={count} totalLabel="orders" emptyText="No orders in this period." />
      </ChartCard>
      <ChartCard title="Where orders came from" table={splitTable("Source", "Orders", sources, count)} className="md:max-lg:col-span-2">
        <DonutChart ariaLabel="Orders by where they were taken" segments={sources} formatValue={orders} formatShort={count} totalLabel="orders" emptyText="No orders in this period." />
      </ChartCard>
    </div>
  );
}

function Leaders({ data }: { data: SalesSnapshot }) {
  const { nav } = useApp();
  const can = useCan();
  const categories = [...data.byCategory].sort((a, b) => b.valuePaise - a.valuePaise);
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      <ChartCard title="Sales by category">
        <BarList ariaLabel="Sales value by category, largest first" valueLabel="in sales" showShare maxRows={6} formatValue={rupees} items={categories.map((c) => ({ key: c.key, label: CATEGORY_LABELS[c.key], value: c.valuePaise, detail: c.boxes ? plural(c.boxes, "box", "boxes") : undefined }))} />
      </ChartCard>
      <ChartCard title="Top items" description="Sweets and boxes, by sales value.">
        <BarList ariaLabel="Top items by sales value, largest first" valueLabel="in sales" ranked maxRows={6} formatValue={rupees} items={data.topItems.map((i) => ({ key: i.name, label: i.name, value: i.valuePaise, detail: i.boxes ? plural(i.boxes, "box", "boxes") : undefined }))} />
      </ChartCard>
      <ChartCard title="Top customers" description="Press a name to open it.">
        <BarList
          ariaLabel="Top customers by sales value, largest first"
          valueLabel="in sales"
          ranked
          maxRows={6}
          formatValue={rupees}
          items={data.topCustomers.map((c) => ({ key: c.ref || c.name, label: c.name, value: c.valuePaise, detail: plural(c.orders, "order") }))}
          onSelect={(item) => nav.push(can("customers") ? `/customers/${item.key}` : `/orders?search=${encodeURIComponent(item.label)}`)}
        />
      </ChartCard>
    </div>
  );
}
