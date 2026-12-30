/** What is on the shelves and what it cost, how it moved over the period, and what was thrown away. All values at cost. */
import { useState } from "react";
import { BOUGHT_GROUP_LABELS, formatDateTime, formatMoney, formatQty, ratePerUnit, type BoughtGroup, type StockMovementRow, type StockReport, type UnitKind } from "@hetal/core";
import { ChartCard, DonutChart, SegmentedControl, StatTile, TrendChart } from "@hetal/ui";
import { compactRupees, groupByPeriod, longDate, partNote, plural, rupees, sumOf } from "../period";
import { PER, SECTION_TONES, UNIT_HEADER, chartTable } from "./common";
import { ReportTable, type Column } from "./ReportTable";

type Which = "all" | "materials" | "finished";
const WHICH: { value: Which; label: string }[] = [
  { value: "all", label: "All stock" },
  { value: "materials", label: "Materials" },
  { value: "finished", label: "Finished" },
];
const inView = (which: Which, section: BoughtGroup) => which === "all" || (which === "finished") === (section === "finished");
const SECTIONS: BoughtGroup[] = ["raw", "packaging", "finished"];

/** A quantity with what it cost underneath, so eight columns of movement still fit a screen. */
function Amount({ qty, paise, unit }: { qty: number; paise: number; unit: UnitKind }) {
  if (!qty && !paise) return <span className="text-slate-400">—</span>;
  return (
    <>
      <span className="block">{formatQty(qty, unit)}</span>
      <span className="block text-xs text-slate-500">{rupees(paise)}</span>
    </>
  );
}

export function StockReportView({ report }: { report: StockReport }) {
  const [which, setWhich] = useState<Which>("all");
  const { totals } = report;
  const items = report.items.filter((r) => inView(which, r.section));
  const waste = report.waste.filter((w) => inView(which, w.section));
  const held = items.filter((r) => r.closingQty || r.closingPaise);
  const value: Record<BoughtGroup, number> = { raw: totals.rawPaise, packaging: totals.packagingPaise, finished: totals.finishedPaise };

  const { unit, groups } = groupByPeriod(report.daily);
  const buckets = groups.map((g) => ({
    key: g.key,
    label: g.label,
    readout: g.readout,
    in: sumOf(g.days, (d) => d.inPaise),
    out: sumOf(g.days, (d) => d.outPaise),
    used: sumOf(g.days, (d) => d.usedPaise),
    sold: sumOf(g.days, (d) => d.soldPaise),
    wasted: sumOf(g.days, (d) => d.wastedPaise),
  }));

  const moved = (key: "used" | "sold" | "wasted" | "in" | "adjusted", header: string, from?: Column<StockMovementRow>["from"]): Column<StockMovementRow> => ({
    key,
    header,
    from,
    numeric: true,
    sort: (r) => r[`${key}Paise`],
    cell: (r) => <Amount qty={r[`${key}Qty`]} paise={r[`${key}Paise`]} unit={r.unit} />,
    total: rupees(sumOf(items, (r) => r[`${key}Paise`])),
  });

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Raw materials in stock" value={rupees(totals.rawPaise)} hint={`At cost, end of ${longDate(report.to)}`} />
        <StatTile label="Packaging in stock" value={rupees(totals.packagingPaise)} hint="At cost" />
        <StatTile label="Finished goods in stock" value={rupees(totals.finishedPaise)} hint="At what it cost to make or buy" />
        <StatTile label="Wasted" value={rupees(totals.wastedPaise)} hint={totals.adjustedPaise ? `Count corrections ${totals.adjustedPaise > 0 ? "+" : "−"}${rupees(Math.abs(totals.adjustedPaise))}` : "In this period"} />
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <ChartCard
          title={`Added and taken out, by ${unit}`}
          description="Value at cost. Production counts both ways: materials go out, what is made comes in."
          footer={partNote(unit, report.from, report.to)}
          className="xl:col-span-2"
          table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), [
            ["in", "Added", (b) => rupees(b.in)],
            ["used", "Used", (b) => rupees(b.used)],
            ["sold", "Sold", (b) => rupees(b.sold)],
            ["wasted", "Wasted", (b) => rupees(b.wasted)],
          ])}
        >
          <TrendChart
            valueLabel="Value"
            series={[
              { key: "in", label: "Added" },
              { key: "out", label: "Taken out", tone: "series-2" },
            ]}
            points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: { in: b.in, out: b.out } }))}
            formatValue={rupees}
            formatShort={compactRupees}
            height={200}
            emptyText="No stock moved in this period."
            ariaLabel={`Value of stock added and taken out by ${unit}`}
          />
        </ChartCard>
        <ChartCard title="Value in stock" description={`At the end of ${longDate(report.to)}.`}>
          <DonutChart
            ariaLabel="Value of stock by type"
            // "Finished goods" does not fit beside the ring on a laptop.
            segments={SECTIONS.map((key) => ({ key, label: key === "finished" ? "Finished" : BOUGHT_GROUP_LABELS[key], value: value[key], tone: SECTION_TONES[key] }))}
            formatValue={rupees}
            formatShort={compactRupees}
            totalLabel="in stock"
            emptyText="Nothing is in stock."
          />
        </ChartCard>
      </div>

      <SegmentedControl label="Which stock the tables show" options={WHICH} value={which} onChange={setWhich} />

      <ReportTable
        title="Stock valuation"
        noun="item"
        rows={held}
        rowKey={(r) => r.key}
        sortedBy={{ key: "value", dir: "desc" }}
        empty="Nothing is in stock."
        columns={[
          { key: "name", header: "Item", sort: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}</span> },
          { key: "group", header: "Group", from: "sm", sort: (r) => r.group, cell: (r) => r.group },
          { key: "qty", header: "In stock", numeric: true, sort: (r) => r.closingQty, cell: (r) => <span className={r.closingQty < 0 ? "text-status-error-fg" : undefined}>{formatQty(r.closingQty, r.unit)}</span> },
          { key: "rate", header: "Cost each", numeric: true, from: "md", cell: (r) => (r.closingQty > 0 ? `${formatMoney(ratePerUnit(r.closingPaise, r.closingQty, r.unit))}/${PER[r.unit]}` : "—") },
          { key: "value", header: "Value at cost", numeric: true, sort: (r) => r.closingPaise, cell: (r) => formatMoney(r.closingPaise), total: formatMoney(sumOf(held, (r) => r.closingPaise)) },
        ]}
      />

      <ReportTable
        title="Movement in the period"
        noun="item"
        rows={items}
        rowKey={(r) => r.key}
        sortedBy={{ key: "name", dir: "asc" }}
        empty="No stock in this period."
        columns={[
          { key: "name", header: "Item", sort: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}</span> },
          {
            key: "opening",
            header: "Opening",
            from: "md",
            numeric: true,
            sort: (r) => r.openingPaise,
            cell: (r) => <Amount qty={r.openingQty} paise={r.openingPaise} unit={r.unit} />,
            total: rupees(sumOf(items, (r) => r.openingPaise)),
          },
          moved("in", "In"),
          moved("used", "Used", "sm"),
          moved("sold", "Sold", "sm"),
          moved("wasted", "Wasted", "lg"),
          moved("adjusted", "Adjusted", "xl"),
          {
            key: "closing",
            header: "Closing",
            numeric: true,
            sort: (r) => r.closingPaise,
            cell: (r) => <Amount qty={r.closingQty} paise={r.closingPaise} unit={r.unit} />,
            total: rupees(sumOf(items, (r) => r.closingPaise)),
          },
        ]}
      />

      <ReportTable
        title="Wastage and count corrections"
        noun="entry"
        rows={waste}
        rowKey={(w) => w.key}
        sortedBy={{ key: "at", dir: "desc" }}
        empty="Nothing was wasted or corrected in this period."
        columns={[
          { key: "at", header: "Date", sort: (w) => w.at, cell: (w) => <span className="whitespace-nowrap">{formatDateTime(w.at)}</span> },
          { key: "name", header: "Item", sort: (w) => w.name, cell: (w) => <span className="font-medium">{w.name}</span> },
          { key: "reason", header: "Reason", from: "sm", sort: (w) => w.reason, cell: (w) => (w.reason === "wasted" ? "Wasted" : "Count corrected") },
          { key: "qty", header: "Quantity", numeric: true, cell: (w) => `${w.qty > 0 ? "+" : "−"}${formatQty(Math.abs(w.qty), w.unit)}` },
          { key: "value", header: "Value", numeric: true, sort: (w) => w.costPaise, cell: (w) => `${w.costPaise > 0 ? "+" : "−"}${formatMoney(Math.abs(w.costPaise))}` },
          { key: "note", header: "Note", from: "md", cell: (w) => <span className="text-slate-600">{w.note || "—"}</span> },
          { key: "by", header: "By", from: "lg", sort: (w) => w.by, cell: (w) => w.by },
        ]}
      />
      <p className="text-xs text-slate-500">{plural(items.length, "item")} moved or in stock. The Excel file has every quantity in its own column.</p>
    </div>
  );
}
