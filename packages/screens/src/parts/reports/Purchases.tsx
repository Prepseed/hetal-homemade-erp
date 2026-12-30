/** What was bought in the period: by supplier and by item, and what is still owed. Received goods, at what was billed. */
import { BOUGHT_GROUP_LABELS, formatDay, formatMoney, formatQty, type BoughtGroup, type PurchaseReport, type UnitKind } from "@hetal/core";
import { BarList, ChartCard, Link, StatTile, TrendChart } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { compactRupees, groupByPeriod, partNote, plural, rupees, shortDate, sumOf } from "../period";
import { PER, SECTION_TONES, UNIT_HEADER, chartTable, count } from "./common";
import { ReportTable } from "./ReportTable";

const SECTIONS: BoughtGroup[] = ["raw", "packaging", "finished"];
const rate = (paise: number, unit: UnitKind) => `${formatMoney(paise)}/${PER[unit]}`;

export function PurchaseReportView({ report }: { report: PurchaseReport }) {
  const { nav } = useApp();
  const buying = useCan()("purchase");
  const { totals } = report;
  const { unit, groups } = groupByPeriod(report.daily);
  const buckets = groups.map((g) => ({ key: g.key, label: g.label, readout: g.readout, raw: sumOf(g.days, (d) => d.rawPaise), packaging: sumOf(g.days, (d) => d.packagingPaise), finished: sumOf(g.days, (d) => d.finishedPaise) }));
  const owed = report.suppliers.filter((s) => s.duePaise > 0).sort((a, b) => b.duePaise - a.duePaise);
  const openSupplier = buying ? (ref: string) => ref && nav.push(`/purchases/supplier/${ref}`) : undefined;

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Goods received" value={rupees(totals.totalPaise)} hint={`${plural(totals.bills, "purchase")} · GST included`} />
        <StatTile label="GST on them" value={rupees(totals.taxPaise)} hint={`Before GST ${rupees(totals.amountPaise)}`} />
        <StatTile label="To pay suppliers" value={rupees(totals.payablePaise)} hint="All unpaid goods, any date" href={buying ? "/purchases" : undefined} />
        <StatTile label="Still to arrive" value={rupees(totals.onOrderPaise)} hint="Ordered, less advances" href={buying ? "/purchases" : undefined} />
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <ChartCard
          title={`Purchases by ${unit}`}
          footer={partNote(unit, report.from, report.to)}
          className="xl:col-span-2"
          table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), SECTIONS.map((s) => [s, BOUGHT_GROUP_LABELS[s], (b) => rupees(b[s])]))}
        >
          <TrendChart
            kind="stacked-columns"
            valueLabel="Bought"
            series={SECTIONS.map((key) => ({ key, label: BOUGHT_GROUP_LABELS[key], tone: SECTION_TONES[key] }))}
            points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: { raw: b.raw, packaging: b.packaging, finished: b.finished } }))}
            labels="peak"
            formatValue={rupees}
            formatShort={compactRupees}
            height={200}
            emptyText="Nothing was received in this period."
            ariaLabel={`Goods received by ${unit}, ${rupees(totals.totalPaise)} in total`}
          />
        </ChartCard>
        <ChartCard title="Owed to suppliers" description="As it stands now.">
          <BarList
            ariaLabel="Money owed by supplier, largest first"
            valueLabel="owed"
            maxRows={8}
            formatValue={rupees}
            emptyText="Nothing is owed."
            items={owed.map((s) => ({ key: s.key, label: s.name, value: s.duePaise }))}
            onSelect={openSupplier ? (row) => openSupplier(owed.find((s) => s.key === row.key)?.ref ?? "") : undefined}
          />
        </ChartCard>
      </div>

      <ReportTable
        title="By supplier"
        noun="supplier"
        rows={report.suppliers}
        rowKey={(s) => s.key}
        sortedBy={{ key: "total", dir: "desc" }}
        empty="Nothing was received in this period, and nothing is owed."
        onOpen={openSupplier ? (s) => openSupplier(s.ref) : undefined}
        columns={[
          {
            key: "name",
            header: "Supplier",
            sort: (s) => s.name,
            cell: (s) =>
              buying && s.ref ? (
                <Link href={`/purchases/supplier/${s.ref}`} className="font-medium hover:underline">
                  {s.name}
                </Link>
              ) : (
                <span className="font-medium">{s.name}</span>
              ),
          },
          { key: "bills", header: "Purchases", numeric: true, from: "sm", sort: (s) => s.bills, cell: (s) => count(s.bills), total: count(totals.bills) },
          { key: "amount", header: "Before GST", numeric: true, from: "lg", sort: (s) => s.amountPaise, cell: (s) => formatMoney(s.amountPaise), total: formatMoney(totals.amountPaise) },
          { key: "tax", header: "GST", numeric: true, from: "md", sort: (s) => s.taxPaise, cell: (s) => formatMoney(s.taxPaise), total: formatMoney(totals.taxPaise) },
          { key: "total", header: "Total", numeric: true, sort: (s) => s.totalPaise, cell: (s) => formatMoney(s.totalPaise), total: formatMoney(totals.totalPaise) },
          { key: "paid", header: "Paid", numeric: true, from: "md", sort: (s) => s.paidPaise, cell: (s) => formatMoney(s.paidPaise), total: formatMoney(totals.paidPaise) },
          { key: "due", header: "Owed now", numeric: true, sort: (s) => s.duePaise, cell: (s) => (s.duePaise ? formatMoney(s.duePaise) : "—"), total: formatMoney(totals.payablePaise) },
          { key: "last", header: "Last received", from: "xl", sort: (s) => s.lastDate ?? "", cell: (s) => <span className="whitespace-nowrap">{s.lastDate ? shortDate(s.lastDate) : "—"}</span> },
        ]}
      />

      <ReportTable
        title="By item"
        noun="item"
        rows={report.items}
        rowKey={(i) => i.key}
        sortedBy={{ key: "amount", dir: "desc" }}
        empty="Nothing was received in this period."
        columns={[
          { key: "name", header: "Item", sort: (i) => i.name, cell: (i) => <span className="font-medium">{i.name}</span> },
          { key: "group", header: "Type", from: "lg", sort: (i) => BOUGHT_GROUP_LABELS[i.group], cell: (i) => BOUGHT_GROUP_LABELS[i.group] },
          { key: "qty", header: "Quantity", numeric: true, sort: (i) => i.qty, cell: (i) => formatQty(i.qty, i.unit) },
          { key: "rate", header: "Average rate", numeric: true, sort: (i) => i.ratePaise, cell: (i) => rate(i.ratePaise, i.unit) },
          { key: "range", header: "Lowest to highest", numeric: true, from: "xl", cell: (i) => (i.lowestPaise === i.highestPaise ? rate(i.lowestPaise, i.unit) : `${formatMoney(i.lowestPaise)} to ${rate(i.highestPaise, i.unit)}`) },
          { key: "last", header: "Last rate", numeric: true, from: "md", sort: (i) => i.lastPaise, cell: (i) => rate(i.lastPaise, i.unit) },
          { key: "amount", header: "Before GST", numeric: true, sort: (i) => i.amountPaise, cell: (i) => formatMoney(i.amountPaise), total: formatMoney(totals.amountPaise) },
          { key: "suppliers", header: "Suppliers", from: "xl", cell: (i) => <span className="text-slate-600">{i.suppliers.join(", ")}</span> },
        ]}
      />

      <ReportTable
        title="Unpaid purchases"
        noun="purchase"
        rows={report.payable}
        rowKey={(p) => p.ref}
        sortedBy={{ key: "date", dir: "asc" }}
        empty="Nothing is owed to any supplier."
        onOpen={buying ? (p) => nav.push(`/purchases/${p.ref}`) : undefined}
        columns={[
          {
            key: "no",
            header: "Purchase",
            sort: (p) => p.purchaseNo,
            cell: (p) =>
              buying ? (
                <Link href={`/purchases/${p.ref}`} className="font-medium whitespace-nowrap hover:underline">
                  {p.purchaseNo}
                </Link>
              ) : (
                <span className="font-medium whitespace-nowrap">{p.purchaseNo}</span>
              ),
          },
          { key: "supplier", header: "Supplier", sort: (p) => p.supplier, cell: (p) => p.supplier },
          { key: "bill", header: "Their bill", from: "lg", cell: (p) => p.billNo || "—" },
          { key: "date", header: "Received", sort: (p) => p.date, cell: (p) => <span className="whitespace-nowrap">{formatDay(p.date)}</span> },
          { key: "days", header: "Days", numeric: true, from: "sm", sort: (p) => p.days, cell: (p) => count(p.days) },
          { key: "value", header: "Received value", numeric: true, from: "md", sort: (p) => p.totalPaise, cell: (p) => formatMoney(p.totalPaise), total: formatMoney(sumOf(report.payable, (p) => p.totalPaise)) },
          { key: "paid", header: "Paid", numeric: true, from: "md", sort: (p) => p.paidPaise, cell: (p) => formatMoney(p.paidPaise), total: formatMoney(sumOf(report.payable, (p) => p.paidPaise)) },
          {
            key: "due",
            header: "Due",
            numeric: true,
            sort: (p) => p.duePaise,
            // Less than value minus paid when the supplier holds money of ours: said, or the row looks like a mistake.
            cell: (p) => {
              const credit = p.totalPaise - p.paidPaise - p.duePaise;
              return (
                <>
                  {formatMoney(p.duePaise)}
                  {credit > 0 ? <span className="block text-xs text-slate-500">after {formatMoney(credit)} credit</span> : null}
                </>
              );
            },
            total: formatMoney(totals.payablePaise),
          },
        ]}
      />
    </div>
  );
}
