/** Sales against purchases for a financial year, April to March. */
import { financialYearLabel, type MonthRow, type MonthlyReport } from "@hetal/core";
import { ChartCard, StatTile, TrendChart } from "@hetal/ui";
import { compactRupees, rupees, sumOf } from "../period";
import { chartTable, count } from "./common";
import { Fetched } from "./Fetched";
import { ReportTable, type Column } from "./ReportTable";

const month = (value: string, style: "short" | "long") => new Intl.DateTimeFormat("en-IN", { month: style, year: style === "long" ? "numeric" : undefined, timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
const netSales = (m: MonthRow) => m.salesPaise - m.salesReturnPaise;
const netPurchases = (m: MonthRow) => m.purchasePaise - m.purchaseReturnPaise;

export function MonthlyReportTab({ fy }: { fy: number }) {
  return (
    <Fetched<MonthlyReport> path="/api/reports/monthly" range={{ from: `${fy}-04-01`, to: `${fy + 1}-03-31` }} params={{ fy: String(fy) }} topics={["orders", "purchases"]}>
      {(report) => <MonthlyView report={report} />}
    </Fetched>
  );
}

function MonthlyView({ report }: { report: MonthlyReport }) {
  const { months } = report;
  const sales = sumOf(months, netSales);
  const purchases = sumOf(months, netPurchases);
  const salesReturned = sumOf(months, (m) => m.salesReturnPaise);
  const purchasesReturned = sumOf(months, (m) => m.purchaseReturnPaise);

  const money = (key: string, header: string, read: (m: MonthRow) => number, from?: Column<MonthRow>["from"]): Column<MonthRow> => ({
    key,
    header,
    numeric: true,
    from,
    sort: read,
    cell: (m) => (read(m) ? rupees(read(m)) : "—"),
    total: rupees(sumOf(months, read)),
  });

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Sales" value={rupees(sales)} hint={salesReturned ? `After ${rupees(salesReturned)} of returns` : "GST included"} />
        <StatTile label="Purchases" value={rupees(purchases)} hint={purchasesReturned ? `After ${rupees(purchasesReturned)} of returns` : "Goods received, GST included"} />
        <StatTile label="Sales less purchases" value={rupees(sales - purchases)} hint="Not profit: stock is not counted" />
        <StatTile label="Orders and bills" value={count(sumOf(months, (m) => m.orders))} hint="Confirmed" />
      </div>

      <ChartCard
        title={`Sales and purchases, ${financialYearLabel(report.fy)}`}
        table={chartTable("Month", months, (m) => ({ key: m.month, name: month(m.month, "long") }), [["sales", "Sales", (m) => rupees(netSales(m))], ["purchases", "Purchases", (m) => rupees(netPurchases(m))]])}
      >
        <TrendChart
          kind="columns"
          valueLabel="Amount"
          series={[
            { key: "sales", label: "Sales", tone: "primary" },
            { key: "purchases", label: "Purchases", tone: "series-2" },
          ]}
          points={months.map((m) => ({ key: m.month, label: month(m.month, "short"), readout: month(m.month, "long"), values: { sales: netSales(m), purchases: netPurchases(m) } }))}
          labels="none"
          formatValue={rupees}
          formatShort={compactRupees}
          height={240}
          emptyText="Nothing was sold or bought in this year."
          ariaLabel={`Sales ${rupees(sales)} against purchases ${rupees(purchases)}, month by month`}
        />
      </ChartCard>

      <ReportTable
        title="Month by month"
        noun="month"
        rows={months}
        rowKey={(m) => m.month}
        columns={[
          { key: "month", header: "Month", sort: (m) => m.month, cell: (m) => <span className="font-medium whitespace-nowrap">{month(m.month, "long")}</span> },
          { key: "orders", header: "Orders", numeric: true, from: "md", sort: (m) => m.orders, cell: (m) => (m.orders ? count(m.orders) : "—"), total: count(sumOf(months, (m) => m.orders)) },
          money("sales", "Sales", (m) => m.salesPaise),
          ...(salesReturned ? [money("sales-returns", "Sales returns", (m) => m.salesReturnPaise, "lg")] : []),
          money("purchases", "Purchases", (m) => m.purchasePaise),
          ...(purchasesReturned ? [money("purchase-returns", "Purchase returns", (m) => m.purchaseReturnPaise, "lg")] : []),
          money("difference", "Sales less purchases", (m) => netSales(m) - netPurchases(m), "sm"),
        ]}
      />
    </div>
  );
}
