/** Every sweet and box sold in the period, by value. */
import { CATEGORY_LABELS, formatWeight, type MoneyReport } from "@hetal/core";
import { BarList, ChartCard, DonutChart, Link, ScatterPlot, StatTile } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { compactRupees, plural, rupees, sumOf } from "../period";
import { chartTable, count, itemHref, share } from "./common";
import { ReportTable } from "./ReportTable";

type Item = MoneyReport["items"][number];

/** A box of chosen sweets belongs to no one category. */
const categoryOf = (item: Item) => (item.category ? CATEGORY_LABELS[item.category] : "Assorted boxes");
const typeOf = (item: Item) => (item.kind === "box" ? "Box" : "Sweet");
const weight = (grams: number) => (grams ? formatWeight(grams) : "—");
/** Beyond this many dots a plot is a smudge; the table has the rest. */
const PLOTTED = 120;

export function Items({ report }: { report: MoneyReport }) {
  const { nav } = useApp();
  const can = useCan();
  const items = [...report.items].sort((a, b) => b.valuePaise - a.valuePaise);
  const value = sumOf(items, (i) => i.valuePaise);
  const boxes = sumOf(items, (i) => i.boxes);
  const grams = sumOf(items, (i) => i.weightGrams);
  const pieces = sumOf(items, (i) => i.pieces);
  const open = can("catalogue")
    ? (item: Item) => {
        if (item.ref) nav.push(itemHref(item.kind, item.ref));
      }
    : undefined;
  const openKey = open
    ? (key: string) => {
        const item = items.find((i) => i.key === key);
        if (item) open(item);
      }
    : undefined;

  const byCategory = new Map<string, number>();
  for (const item of items) byCategory.set(categoryOf(item), (byCategory.get(categoryOf(item)) ?? 0) + item.valuePaise);
  const categories = [...byCategory].sort((a, b) => b[1] - a[1]).map(([name, amount]) => ({ key: name, label: name, value: amount }));
  const plotted = items.slice(0, PLOTTED);

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Items sold" value={count(items.length)} hint="Different sweets and boxes" />
        <StatTile label="Sales of items" value={rupees(value)} hint="Without delivery fees" />
        <StatTile label="Boxes" value={count(boxes)} hint={pieces ? `${count(pieces)} pieces in special boxes` : "Across all items"} />
        <StatTile label="Weight sold" value={weight(grams)} hint="Plain and mixed boxes, and loose" />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ChartCard title="Best sellers by value" description={open ? "Press one to open it." : undefined}>
          <BarList
            ariaLabel="Sweets and boxes by sales value, largest first"
            valueLabel="in sales"
            ranked
            maxRows={10}
            formatValue={rupees}
            emptyText="Nothing was sold in this period."
            items={items.slice(0, 10).map((i) => ({ key: i.key, label: i.name, value: i.valuePaise, detail: i.boxes ? plural(i.boxes, "box", "boxes") : weight(i.weightGrams) }))}
            onSelect={openKey ? (row) => openKey(row.key) : undefined}
          />
        </ChartCard>
        <ChartCard title="Share by category" table={chartTable("Category", categories, (c) => ({ key: c.key, name: c.label }), [["value", "Sales value", (c) => rupees(c.value)], ["share", "Share", (c) => share(c.value, value)]])}>
          <DonutChart ariaLabel="Sales value by category" segments={categories} formatValue={rupees} formatShort={compactRupees} totalLabel="in sales" emptyText="Nothing was sold in this period." />
        </ChartCard>
      </div>

      <ChartCard
        title="Which sell in numbers, and which earn"
        description="One dot for each item: further right sells more boxes, higher up brings in more."
        footer={items.length > PLOTTED ? `The ${PLOTTED} best by value are plotted. All ${items.length} are in the table below.` : undefined}
        table={chartTable("Item", plotted, (i) => ({ key: i.key, name: i.name }), [["boxes", "Boxes", (i) => i.boxes], ["value", "Sales value", (i) => rupees(i.valuePaise)]])}
      >
        <ScatterPlot
          ariaLabel="Boxes sold against sales value for each item"
          points={plotted.map((i) => ({ key: i.key, label: i.name, x: i.boxes, y: i.valuePaise, tone: i.kind === "box" ? ("series-2" as const) : ("primary" as const) }))}
          xLabel="Boxes"
          yLabel="Sales value"
          formatY={rupees}
          formatYShort={compactRupees}
          onSelect={openKey ? (point) => openKey(point.key) : undefined}
          height={220}
          emptyText="Nothing was sold in this period."
        />
        <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-600">
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: "var(--chart-1)" }} /> Sweets
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: "var(--chart-2)" }} /> Boxes
          </span>
        </p>
      </ChartCard>

      <ReportTable
        title="All items"
        noun="item"
        rows={items}
        rowKey={(i) => i.key}
        onOpen={open}
        sortedBy={{ key: "value", dir: "desc" }}
        empty="Nothing was sold in this period."
        columns={[
          {
            key: "name",
            header: "Item",
            sort: (i) => i.name,
            cell: (i) =>
              open && i.ref ? (
                <Link href={itemHref(i.kind, i.ref)} className="font-medium hover:underline">
                  {i.name}
                </Link>
              ) : (
                <span className="font-medium">{i.name}</span>
              ),
          },
          { key: "type", header: "Type", from: "md", sort: typeOf, cell: typeOf },
          { key: "category", header: "Category", from: "lg", sort: categoryOf, cell: categoryOf },
          { key: "boxes", header: "Boxes", numeric: true, sort: (i) => i.boxes, cell: (i) => count(i.boxes), total: count(boxes) },
          { key: "weight", header: "Weight", numeric: true, from: "sm", sort: (i) => i.weightGrams, cell: (i) => weight(i.weightGrams), total: weight(grams) },
          { key: "pieces", header: "Pieces", numeric: true, from: "md", sort: (i) => i.pieces, cell: (i) => (i.pieces ? count(i.pieces) : "—"), total: count(pieces) },
          { key: "value", header: "Sales value", numeric: true, sort: (i) => i.valuePaise, cell: (i) => rupees(i.valuePaise), total: rupees(value) },
          { key: "share", header: "Share", numeric: true, from: "sm", sort: (i) => i.valuePaise, cell: (i) => share(i.valuePaise, value) },
        ]}
      />
    </div>
  );
}
