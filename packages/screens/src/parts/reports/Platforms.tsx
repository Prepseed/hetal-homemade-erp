/** Sales through Swiggy and Zomato: every order with its own number, what the platform keeps and what it owes. */
import { useState } from "react";
import { PLATFORM_LABELS, formatDay, formatMoney, type PlatformReport, type PlatformSaleRow, type PlatformTotal, type ReportQuery } from "@hetal/core";
import { Button, Link, StatTile } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { PayoutDialog } from "../accounts/Actions";
import { plural, sumOf } from "../period";
import { count } from "./common";
import { Fetched } from "./Fetched";
import { ReportTable, type Column } from "./ReportTable";

export function PlatformReportTab({ range }: { range: ReportQuery }) {
  return (
    <Fetched<PlatformReport> path="/api/reports/platforms" range={range} topics={["orders"]}>
      {(report) => <PlatformView report={report} />}
    </Fetched>
  );
}

function PlatformView({ report }: { report: PlatformReport }) {
  const { nav } = useApp();
  const can = useCan()("orders.view");
  const keepsBooks = useCan()("accounts");
  const [paying, setPaying] = useState(false);
  const { rows, totals } = report;
  const orderCount = rows.length;
  const amount = sumOf(totals, (t) => t.amountPaise);
  const returned = sumOf(totals, (t) => t.returnedPaise);
  const commission = sumOf(totals, (t) => t.commissionPaise);
  const net = sumOf(totals, (t) => t.netPaise);

  /** One money column, with its total at the foot. */
  function money<R>(rowsOf: readonly R[], key: string, header: string, read: (row: R) => number, from?: Column<R>["from"]): Column<R> {
    return { key, header, numeric: true, from, sort: read, cell: (row) => formatMoney(read(row)), total: formatMoney(sumOf(rowsOf, read)) };
  }

  const byPlatform: Column<PlatformTotal>[] = [
    { key: "platform", header: "Platform", cell: (t) => <span className="font-medium">{PLATFORM_LABELS[t.platform]}</span> },
    { key: "count", header: "Orders", numeric: true, cell: (t) => count(t.count), total: count(orderCount) },
    money(totals, "amount", "Amount", (t) => t.amountPaise),
    money(totals, "parcel", "Of it parcel", (t) => t.parcelPaise, "md"),
    ...(returned ? [money(totals, "returned", "Returned", (t: PlatformTotal) => t.returnedPaise, "sm")] : []),
    money(totals, "commission", "Commission", (t) => t.commissionPaise, "sm"),
    money(totals, "net", "Net due", (t) => t.netPaise),
  ];

  const sales: Column<PlatformSaleRow>[] = [
    { key: "date", header: "Date", sort: (r) => r.date, cell: (r) => <span className="whitespace-nowrap">{formatDay(r.date)}</span> },
    { key: "platform", header: "Platform", from: "sm", sort: (r) => r.platform, cell: (r) => PLATFORM_LABELS[r.platform] },
    {
      key: "order",
      header: "Order ID",
      sort: (r) => r.orderId,
      cell: (r) => (
        <span className="font-medium break-all tabular-nums">
          {r.orderId}
          <span className="block text-xs font-normal text-slate-500 sm:hidden">{PLATFORM_LABELS[r.platform]}</span>
        </span>
      ),
    },
    {
      key: "bill",
      header: "Bill",
      from: "md",
      sort: (r) => r.billNo,
      cell: (r) =>
        can ? (
          <Link href={`/orders/${r.ref}`} className="whitespace-nowrap hover:underline">
            {r.billNo}
          </Link>
        ) : (
          r.billNo
        ),
    },
    money(rows, "amount", "Amount", (r) => r.amountPaise),
    money(rows, "parcel", "Parcel", (r) => r.parcelPaise, "lg"),
    ...(returned ? [money(rows, "returned", "Returned", (r: PlatformSaleRow) => r.returnedPaise, "md")] : []),
    {
      key: "commission",
      header: "Commission",
      numeric: true,
      from: "sm",
      sort: (r) => r.commissionPaise,
      cell: (r) => (
        <>
          {formatMoney(r.commissionPaise)}
          <span className="ml-1 text-xs text-slate-500">{r.commissionPct}%</span>
        </>
      ),
      total: formatMoney(commission),
    },
    money(rows, "net", "Net due", (r) => r.netPaise),
  ];

  return (
    <div className="stagger space-y-3">
      {keepsBooks ? (
        <div className="flex justify-end">
          <Button size="sm" variant="secondary" onClick={() => setPaying(true)}>
            Record a payout
          </Button>
        </div>
      ) : null}
      {paying ? <PayoutDialog onClose={() => setPaying(false)} /> : null}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Platform orders" value={count(orderCount)} hint={totals.map((t) => `${PLATFORM_LABELS[t.platform]} ${count(t.count)}`).join(" · ")} />
        <StatTile label="Sold through platforms" value={formatMoney(amount)} hint={returned ? `${formatMoney(returned)} of it returned` : "Parcel charges included"} />
        <StatTile label="Commission" value={formatMoney(commission)} hint="Kept by the platforms" />
        <StatTile label="Net due" value={formatMoney(net)} hint="What the platforms owe the shop" />
      </div>
      <ReportTable title="By platform" noun="platform" rows={totals} rowKey={(t) => t.platform} columns={byPlatform} />
      <ReportTable
        title="Platform sales"
        noun="order"
        rows={rows}
        rowKey={(r) => r.ref}
        onOpen={can ? (r) => nav.push(`/orders/${r.ref}`) : undefined}
        sortedBy={{ key: "date", dir: "desc" }}
        empty="Nothing was sold through Swiggy or Zomato in this period."
        columns={sales}
      />
      {orderCount ? <p className="text-xs text-slate-500">{plural(orderCount, "order")}, by the day billed. Cancelled bills are left out. Commission is as worked out when the order was billed.</p> : null}
    </div>
  );
}
