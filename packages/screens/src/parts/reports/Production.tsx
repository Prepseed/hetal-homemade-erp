/** Batches made in the period: what they cost per kg, what went into them, and how that has moved. */
import { useState } from "react";
import { formatDay, formatMoney, formatQty, ratePerUnit, type ProductionReport, type UnitKind } from "@hetal/core";
import { BarList, ChartCard, Combobox, Link, StatTile, TrendChart } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { compactRupees, groupByPeriod, partNote, plural, rupees, shortDate, sumOf } from "../period";
import { PER, UNIT_HEADER, chartTable, count, fillDays } from "./common";
import { ReportTable } from "./ReportTable";

const rate = (paise: number, unit: UnitKind) => `${formatMoney(paise)}/${PER[unit]}`;

export function ProductionReportView({ report }: { report: ProductionReport }) {
  const { nav } = useApp();
  const making = useCan()("production");
  const { totals, batches } = report;
  const [picked, setPicked] = useState("");
  const chosen = report.products.find((p) => p.productId === picked);

  // Cost per kg only means something over things measured by weight; one item picked is shown per its own unit.
  const costed = chosen ? batches.filter((b) => b.productId === chosen.productId) : batches.filter((b) => b.unit === "weight");
  const costUnit: UnitKind = chosen?.unit ?? "weight";
  const perKg = ratePerUnit(sumOf(batches.filter((b) => b.unit === "weight"), (b) => b.totalCostPaise), totals.grams, "weight");
  const days = fillDays<{ date: string }>(report, [], (date) => ({ date }));
  const { unit, groups } = groupByPeriod(days);
  // A period with no batch is left out: a drop to nothing would read as a fall in cost.
  const points = groups.flatMap((g) => {
    const dates = new Set(g.days.map((d) => d.date));
    const made = costed.filter((b) => dates.has(b.date));
    const qty = sumOf(made, (b) => b.madeQty);
    return qty ? [{ key: g.key, label: g.label, readout: g.readout, cost: ratePerUnit(sumOf(made, (b) => b.totalCostPaise), qty, costUnit), qty, batches: made.length }] : [];
  });
  const openBatch = making ? (ref: string) => nav.push(`/production/${ref}`) : undefined;
  const madeText = [totals.grams ? formatQty(totals.grams, "weight") : "", totals.millilitres ? formatQty(totals.millilitres, "volume") : "", totals.pieces ? formatQty(totals.pieces, "count") : ""].filter(Boolean);

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Batches made" value={count(totals.batches)} hint={totals.planned ? `${count(totals.planned)} still planned in this period` : "Nothing left planned"} />
        <StatTile label="Made" value={madeText[0] ?? "—"} hint={madeText.length > 1 ? `and ${madeText.slice(1).join(", ")}` : "By weight"} />
        <StatTile label="Cost of production" value={rupees(totals.totalCostPaise)} hint={`Materials ${rupees(totals.materialCostPaise)} · other ${rupees(totals.otherCostPaise)}`} />
        <StatTile label="Average cost per kg" value={totals.grams ? rupees(perKg) : "—"} hint="Sweets made by weight" />
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <ChartCard
          title={`Cost per ${PER[costUnit]}, by ${unit}`}
          description={chosen ? chosen.name : "All sweets made by weight, together."}
          footer={partNote(unit, report.from, report.to)}
          className="xl:col-span-2"
          action={
            report.products.length > 1 ? (
              <Combobox
                aria-label="Item whose cost is charted"
                className="w-52"
                value={chosen?.productId ?? ""}
                onChange={setPicked}
                options={[{ value: "", label: "All sweets by weight" }, ...report.products.map((p) => ({ value: p.productId, label: p.name }))]}
              />
            ) : null
          }
          table={chartTable(UNIT_HEADER[unit], points, (p) => ({ key: p.key, name: p.readout }), [
            ["batches", "Batches", (p) => p.batches],
            ["made", "Made", (p) => formatQty(p.qty, costUnit)],
            ["cost", `Cost per ${PER[costUnit]}`, (p) => formatMoney(p.cost)],
          ])}
        >
          <TrendChart
            kind="lines"
            valueLabel={`Cost per ${PER[costUnit]}`}
            points={points.map((p) => ({ key: p.key, label: p.label, readout: p.readout, value: p.cost }))}
            formatValue={formatMoney}
            formatShort={compactRupees}
            height={200}
            emptyText="No batch was made in this period."
            ariaLabel={`Cost per ${PER[costUnit]} by ${unit}`}
          />
        </ChartCard>
        <ChartCard title="What the money went on" description="Materials used, at what they cost.">
          <BarList
            ariaLabel="Materials used in production by cost, largest first"
            valueLabel="of materials"
            maxRows={8}
            formatValue={rupees}
            emptyText="No material was used in this period."
            items={report.materials.filter((m) => m.costPaise > 0).map((m) => ({ key: m.key, label: m.name, value: m.costPaise, detail: formatQty(m.usedQty, m.unit) }))}
          />
        </ChartCard>
      </div>

      <ReportTable
        title="Batches"
        noun="batch"
        rows={batches}
        rowKey={(b) => b.key}
        onOpen={openBatch ? (b) => openBatch(b.ref) : undefined}
        sortedBy={{ key: "date", dir: "desc" }}
        empty="No batch was made in this period."
        columns={[
          {
            key: "no",
            header: "Batch",
            sort: (b) => Number(b.runNo.replace(/\D/g, "")),
            cell: (b) =>
              making ? (
                <Link href={`/production/${b.ref}`} className="font-medium whitespace-nowrap hover:underline">
                  {b.runNo}
                </Link>
              ) : (
                <span className="font-medium whitespace-nowrap">{b.runNo}</span>
              ),
          },
          { key: "date", header: "Made on", from: "sm", sort: (b) => b.date, cell: (b) => <span className="whitespace-nowrap">{formatDay(b.date)}</span> },
          { key: "name", header: "Item", sort: (b) => b.name, cell: (b) => b.name },
          { key: "planned", header: "Planned", numeric: true, from: "xl", sort: (b) => b.plannedQty, cell: (b) => formatQty(b.plannedQty, b.unit) },
          { key: "made", header: "Made", numeric: true, sort: (b) => b.madeQty, cell: (b) => formatQty(b.madeQty, b.unit) },
          { key: "materials", header: "Materials", numeric: true, from: "lg", sort: (b) => b.materialCostPaise, cell: (b) => formatMoney(b.materialCostPaise), total: formatMoney(totals.materialCostPaise) },
          { key: "other", header: "Other", numeric: true, from: "lg", sort: (b) => b.otherCostPaise, cell: (b) => (b.otherCostPaise ? formatMoney(b.otherCostPaise) : "—"), total: formatMoney(totals.otherCostPaise) },
          { key: "total", header: "Total cost", numeric: true, sort: (b) => b.totalCostPaise, cell: (b) => formatMoney(b.totalCostPaise), total: formatMoney(totals.totalCostPaise) },
          { key: "each", header: "Cost each", numeric: true, sort: (b) => b.unitCostPaise, cell: (b) => rate(b.unitCostPaise, b.unit) },
          { key: "expires", header: "Use by", from: "xl", sort: (b) => b.expiresOn ?? "", cell: (b) => <span className="whitespace-nowrap">{b.expiresOn ? shortDate(b.expiresOn) : "—"}</span> },
          { key: "by", header: "Entered by", from: "xl", sort: (b) => b.doneBy, cell: (b) => b.doneBy },
        ]}
      />

      <ReportTable
        title="By item"
        noun="item"
        rows={report.products}
        rowKey={(p) => p.productId}
        sortedBy={{ key: "total", dir: "desc" }}
        empty="No batch was made in this period."
        columns={[
          { key: "name", header: "Item", sort: (p) => p.name, cell: (p) => <span className="font-medium">{p.name}</span> },
          { key: "batches", header: "Batches", numeric: true, sort: (p) => p.batches, cell: (p) => count(p.batches), total: count(totals.batches) },
          { key: "made", header: "Made", numeric: true, sort: (p) => p.madeQty, cell: (p) => formatQty(p.madeQty, p.unit) },
          { key: "total", header: "Total cost", numeric: true, from: "sm", sort: (p) => p.totalCostPaise, cell: (p) => formatMoney(p.totalCostPaise), total: formatMoney(totals.totalCostPaise) },
          { key: "average", header: "Average cost", numeric: true, sort: (p) => p.unitCostPaise, cell: (p) => rate(p.unitCostPaise, p.unit) },
          { key: "low", header: "Lowest batch", numeric: true, from: "md", sort: (p) => p.lowestPaise, cell: (p) => rate(p.lowestPaise, p.unit) },
          { key: "high", header: "Highest batch", numeric: true, from: "md", sort: (p) => p.highestPaise, cell: (p) => rate(p.highestPaise, p.unit) },
        ]}
      />

      <ReportTable
        title="Materials used"
        noun="material"
        rows={report.materials}
        rowKey={(m) => m.key}
        sortedBy={{ key: "cost", dir: "desc" }}
        empty="No material was used in this period."
        columns={[
          { key: "name", header: "Material", sort: (m) => m.name, cell: (m) => <span className="font-medium">{m.name}</span> },
          { key: "group", header: "Group", from: "md", sort: (m) => m.group, cell: (m) => m.group },
          { key: "batches", header: "Batches", numeric: true, from: "sm", sort: (m) => m.batches, cell: (m) => count(m.batches) },
          { key: "planned", header: "Recipe said", numeric: true, from: "md", sort: (m) => m.plannedQty, cell: (m) => formatQty(m.plannedQty, m.unit) },
          { key: "used", header: "Used", numeric: true, sort: (m) => m.usedQty, cell: (m) => formatQty(m.usedQty, m.unit) },
          {
            key: "over",
            header: "Over or under",
            numeric: true,
            from: "lg",
            sort: (m) => m.usedQty - m.plannedQty,
            cell: (m) => (m.usedQty === m.plannedQty ? "—" : `${m.usedQty > m.plannedQty ? "+" : "−"}${formatQty(Math.abs(m.usedQty - m.plannedQty), m.unit)}`),
          },
          { key: "cost", header: "Cost", numeric: true, sort: (m) => m.costPaise, cell: (m) => formatMoney(m.costPaise), total: formatMoney(totals.materialCostPaise) },
        ]}
      />
      {batches.length ? <p className="text-xs text-slate-500">{plural(batches.length, "batch", "batches")} made, costed at what the materials cost, oldest stock first.</p> : null}
    </div>
  );
}
