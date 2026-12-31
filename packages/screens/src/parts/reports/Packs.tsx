/** What sold by pack size: each sweet and box across the shop's packs, and every pack added up. */
import { formatWeight, packLabel, type PackItem, type PackReport, type PackTotal, type ReportQuery } from "@hetal/core";
import { BarList, ChartCard, DonutChart, Link, StatTile } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { compactRupees, plural, rupees, sumOf } from "../period";
import { chartTable, count, itemHref, share } from "./common";
import { Fetched } from "./Fetched";
import { ReportTable, type Column } from "./ReportTable";

const OTHER_PACKS: Record<string, string> = { each: "By the piece", other: "Other weights", mixed: "Mixed boxes", special: "Special boxes" };
const packName = (t: PackTotal) => (t.grams ? packLabel(t.grams) : (OTHER_PACKS[t.key] ?? t.key));
const weight = (grams: number) => (grams ? formatWeight(grams) : "—");
const number = (value: number) => (value ? count(value) : "—");

export function PackReportTab({ range }: { range: ReportQuery }) {
  return (
    <Fetched<PackReport> path="/api/reports/packs" range={range} topics={["orders"]}>
      {(report) => <PackView report={report} />}
    </Fetched>
  );
}

function PackView({ report }: { report: PackReport }) {
  const { nav } = useApp();
  const can = useCan()("catalogue");
  const { items, totals } = report;
  const packs = sumOf(totals, (t) => t.packs);
  const grams = sumOf(totals, (t) => t.weightGrams);
  const value = sumOf(totals, (t) => t.valuePaise);

  const amount = (key: string, header: string, read: (i: PackItem) => number, show: (value: number) => string, from?: Column<PackItem>["from"]): Column<PackItem> => ({
    key,
    header,
    numeric: true,
    from,
    sort: read,
    cell: (i) => show(read(i)),
    total: show(sumOf(items, read)),
  });
  // A column for something nobody bought in the period is left out.
  const when = (read: (i: PackItem) => number, column: () => Column<PackItem>) => (items.some((i) => read(i)) ? [column()] : []);

  const columns: Column<PackItem>[] = [
    {
      key: "name",
      header: "Item",
      sort: (i) => i.name,
      cell: (i) => (
        <span className="font-medium">
          {can ? (
            <Link href={itemHref(i.kind, i.ref)} className="hover:underline">
              {i.name}
            </Link>
          ) : (
            i.name
          )}
          {i.kind === "box" ? <span className="ml-1 text-xs font-normal text-slate-500">box</span> : null}
        </span>
      ),
    },
    ...(items.some((i) => i.code) ? [{ key: "code", header: "Code", from: "sm", sort: (i) => i.code, cell: (i) => <span className="tabular-nums">{i.code}</span> } satisfies Column<PackItem>] : []),
    ...report.sizes.map((size) => amount(`g${size}`, packLabel(size), (i) => i.packs[size] ?? 0, number)),
    ...when((i) => i.pieceQty, () => amount("each", "By piece", (i) => i.pieceQty, number)),
    ...when((i) => i.otherGrams, () => amount("other", "Other weights", (i) => i.otherGrams, weight)),
    ...when((i) => i.mixedGrams, () => amount("mixed", "In mixed boxes", (i) => i.mixedGrams, weight, "lg")),
    ...when((i) => i.specialPieces, () => ({ key: "special", header: "Pieces in special boxes", numeric: true, from: "xl", sort: (i) => i.specialPieces, cell: (i) => number(i.specialPieces) })),
    amount("packs", "Packs", (i) => i.boxes, number, "sm"),
    amount("weight", "Weight", (i) => i.weightGrams, weight, "sm"),
    amount("value", "Sales value", (i) => i.valuePaise, rupees),
  ];

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Packs and boxes" value={count(packs)} hint="Every pack sold" />
        <StatTile label="Weight sold" value={weight(grams)} hint="Packs by weight and mixed boxes" />
        <StatTile label="Sales of items" value={rupees(value)} hint="Without delivery fees" />
        <StatTile label="Items sold" value={count(items.length)} hint="Different sweets and boxes" />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ChartCard title="Packs sold by size">
          <BarList
            ariaLabel="Packs sold of each size"
            valueLabel="packs"
            maxRows={12}
            formatValue={count}
            emptyText="Nothing was sold in this period."
            items={totals.map((t) => ({ key: t.key, label: packName(t), value: t.packs, detail: t.weightGrams ? formatWeight(t.weightGrams) : rupees(t.valuePaise) }))}
          />
        </ChartCard>
        <ChartCard title="Value by pack size" table={chartTable("Pack size", totals, (t) => ({ key: t.key, name: packName(t) }), [["value", "Sales value", (t) => rupees(t.valuePaise)], ["share", "Share", (t) => share(t.valuePaise, value)]])}>
          <DonutChart ariaLabel="Sales value by pack size" segments={totals.map((t) => ({ key: t.key, label: packName(t), value: t.valuePaise }))} formatValue={rupees} formatShort={compactRupees} totalLabel="in sales" emptyText="Nothing was sold in this period." />
        </ChartCard>
      </div>

      <ReportTable
        title="Pack-wise summary"
        noun="pack size"
        rows={totals}
        rowKey={(t) => t.key}
        empty="Nothing was sold in this period."
        columns={[
          { key: "size", header: "Pack size", cell: (t) => <span className="font-medium">{packName(t)}</span> },
          { key: "packs", header: "Packs", numeric: true, sort: (t) => t.packs, cell: (t) => count(t.packs), total: count(packs) },
          { key: "weight", header: "Weight", numeric: true, sort: (t) => t.weightGrams, cell: (t) => weight(t.weightGrams), total: weight(grams) },
          { key: "value", header: "Sales value", numeric: true, sort: (t) => t.valuePaise, cell: (t) => rupees(t.valuePaise), total: rupees(value) },
          { key: "share", header: "Share", numeric: true, from: "sm", cell: (t) => share(t.valuePaise, value) },
        ]}
      />

      <ReportTable
        title="Item-wise by pack"
        noun="item"
        rows={items}
        rowKey={(i) => i.key}
        onOpen={can ? (i) => nav.push(itemHref(i.kind, i.ref)) : undefined}
        sortedBy={{ key: "value", dir: "desc" }}
        empty="Nothing was sold in this period."
        columns={columns}
      />
      <p className="text-xs text-slate-500">
        {plural(packs, "pack")} in all. Sizes count packs; a mixed box is shared by weight among its sweets, and a special box counts as itself, with its pieces noted against each sweet.
      </p>
    </div>
  );
}
