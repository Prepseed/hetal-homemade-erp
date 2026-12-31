/** Every booked order with what was paid ahead and what is still to come, by the date it goes out or the date it was taken. */
import { formatDay, timeLabel, type AdvanceReport, type AdvanceRow, type OrderDateBasis, type ReportQuery } from "@hetal/core";
import { ChartCard, Link, SegmentedControl, StatTile, TrendChart } from "@hetal/ui";
import { useApp, useCan, useRemembered } from "../../context";
import { OrderBadge } from "../shared";
import { compactRupees, groupByPeriod, partNote, plural, rupees, sumOf } from "../period";
import { FULFILMENT_LABELS, UNIT_HEADER, chartTable, count, fillDays } from "./common";
import { Fetched } from "./Fetched";
import { ReportTable, type Column } from "./ReportTable";

interface Props {
  range: ReportQuery;
  basis: OrderDateBasis;
  onBasis: (next: OrderDateBasis) => void;
}

export function AdvanceReportTab({ range, basis, onBasis }: Props) {
  return (
    <Fetched<AdvanceReport> path="/api/reports/advance" range={range} params={{ by: basis }} topics={["orders"]}>
      {(report) => <AdvanceView report={report} basis={basis} onBasis={onBasis} />}
    </Fetched>
  );
}

function AdvanceView({ report, basis, onBasis }: { report: AdvanceReport; basis: OrderDateBasis; onBasis: Props["onBasis"] }) {
  const { nav } = useApp();
  const can = useCan()("orders.view");
  const [show, setShow] = useRemembered<"all" | "pending">("report-advance-show", "all");
  const rows = show === "pending" ? report.rows.filter((r) => r.pendingPaise > 0) : report.rows;
  const amount = sumOf(rows, (r) => r.totalPaise);
  const advance = sumOf(rows, (r) => r.advancePaise);
  const returned = sumOf(rows, (r) => r.returnedPaise);
  const pending = sumOf(rows, (r) => r.pendingPaise);
  const dateOf = (r: AdvanceRow) => (report.by === "booked" ? r.bookedDate : r.requiredDate);

  const byDate = new Map<string, { date: string; advancePaise: number; pendingPaise: number }>();
  for (const r of rows) {
    const day = byDate.get(dateOf(r)) ?? { date: dateOf(r), advancePaise: 0, pendingPaise: 0 };
    day.advancePaise += r.advancePaise;
    day.pendingPaise += r.pendingPaise;
    byDate.set(day.date, day);
  }
  const { unit, groups } = groupByPeriod(fillDays(report, [...byDate.values()], (date) => ({ date, advancePaise: 0, pendingPaise: 0 })));
  const buckets = groups.map((g) => ({ key: g.key, label: g.label, readout: g.readout, advance: sumOf(g.days, (d) => d.advancePaise), pending: sumOf(g.days, (d) => d.pendingPaise) }));

  const money = (key: string, header: string, value: (r: AdvanceRow) => number, total: number, from?: Column<AdvanceRow>["from"]): Column<AdvanceRow> => ({
    key,
    header,
    numeric: true,
    from,
    sort: value,
    cell: (r) => (value(r) ? rupees(value(r)) : "—"),
    total: rupees(total),
  });
  const columns: Column<AdvanceRow>[] = [
    {
      key: "required",
      header: "Delivery date",
      sort: (r) => r.requiredDate + r.requiredTime,
      cell: (r) => (
        <span className="whitespace-nowrap">
          {formatDay(r.requiredDate)}
          {r.requiredTime ? <span className="block text-xs text-slate-500">{timeLabel(r.requiredTime)}</span> : null}
        </span>
      ),
    },
    ...(report.by === "booked" ? [{ key: "booked", header: "Booked on", from: "md", sort: (r) => r.bookedDate, cell: (r) => <span className="whitespace-nowrap">{formatDay(r.bookedDate)}</span> } satisfies Column<AdvanceRow>] : []),
    {
      key: "no",
      header: "Order",
      sort: (r) => r.orderNo,
      cell: (r) =>
        can ? (
          <Link href={`/orders/${r.ref}`} className="font-medium whitespace-nowrap hover:underline">
            {r.orderNo}
          </Link>
        ) : (
          <span className="font-medium whitespace-nowrap">{r.orderNo}</span>
        ),
    },
    {
      key: "account",
      header: "Customer",
      sort: (r) => r.account,
      cell: (r) => (
        <>
          {r.account}
          {r.contact || r.contactPhone ? <span className="block text-xs text-slate-500">{[r.contact, r.contactPhone].filter(Boolean).join(" · ")}</span> : null}
        </>
      ),
    },
    { key: "phone", header: "Mobile", from: "md", cell: (r) => <span className="whitespace-nowrap tabular-nums">{r.phone}</span> },
    { key: "type", header: "Delivery type", from: "lg", sort: (r) => FULFILMENT_LABELS[r.fulfilment], cell: (r) => FULFILMENT_LABELS[r.fulfilment] },
    money("amount", "Amount", (r) => r.totalPaise, amount),
    money("advance", "Advance", (r) => r.advancePaise, advance, "sm"),
    ...(returned ? [money("returned", "Returned", (r) => r.returnedPaise, returned, "lg")] : []),
    money("pending", "Pending", (r) => r.pendingPaise, pending),
    { key: "status", header: "Status", from: "sm", sort: (r) => r.status, cell: (r) => <OrderBadge order={r} /> },
  ];

  return (
    <div className="stagger space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl label="Dates by" value={basis} onChange={onBasis} options={[{ value: "required", label: "Delivery date" }, { value: "booked", label: "Booking date" }]} />
        <SegmentedControl label="Show" value={show} onChange={setShow} options={[{ value: "all", label: "All orders" }, { value: "pending", label: "Money pending" }]} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Orders" value={count(rows.length)} hint="Cancelled and counter bills left out" />
        <StatTile label="Amount" value={rupees(amount)} hint="Of these orders" />
        <StatTile label="Advance received" value={rupees(advance)} hint={returned ? `${rupees(returned)} returned by credit note` : "Money taken so far"} />
        <StatTile label="Pending" value={rupees(pending)} hint={plural(rows.filter((r) => r.pendingPaise > 0).length, "order")} />
      </div>

      <ChartCard
        title={`Advance and pending by ${unit}`}
        description={report.by === "booked" ? "By the date the order was booked." : "By the date the order goes out."}
        footer={partNote(unit, report.from, report.to)}
        table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), [["advance", "Advance", (b) => rupees(b.advance)], ["pending", "Pending", (b) => rupees(b.pending)]])}
      >
        <TrendChart
          kind="stacked-columns"
          valueLabel="Amount"
          series={[
            { key: "advance", label: "Advance", tone: "primary" },
            { key: "pending", label: "Pending", tone: "series-2" },
          ]}
          points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: { advance: b.advance, pending: b.pending } }))}
          labels="peak"
          formatValue={rupees}
          formatShort={compactRupees}
          height={180}
          emptyText="No orders in this period."
          ariaLabel={`Advance and pending by ${unit}: ${rupees(advance)} received, ${rupees(pending)} pending`}
        />
      </ChartCard>

      <ReportTable
        title="Orders"
        noun="order"
        rows={rows}
        rowKey={(r) => r.ref}
        onOpen={can ? (r) => nav.push(`/orders/${r.ref}`) : undefined}
        empty={show === "pending" ? "Nothing is pending on these orders." : "No orders in this period."}
        columns={columns}
      />
    </div>
  );
}
