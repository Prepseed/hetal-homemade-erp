/**
 * What a GST return is filled in from: sales by invoice date, B2B and cash, with the tax split by rate and HSN, and
 * the purchase register. Cancelled invoices are listed but left out of every sum.
 */
import { useState } from "react";
import { GST_STATES, formatDay, formatMoney, type GstNote, type GstPurchase, type GstRateRow, type GstReport, type GstSale, type GstTax, type InvoiceType } from "@hetal/core";
import { ChartCard, Link, SegmentedControl, StatTile, StatusBadge, TrendChart, cn } from "@hetal/ui";
import { useApp, useCan } from "../../context";
import { compactRupees, groupByPeriod, partNote, plural, rupees, shortDate, sumOf } from "../period";
import { UNIT_HEADER, chartTable, count, fillDays, share } from "./common";
import { PortalSection } from "./Portals";
import { ReportTable, type Column } from "./ReportTable";

type Which = "all" | "gst" | "cash";
const WHICH: { value: Which; label: string }[] = [
  { value: "all", label: "All invoices" },
  { value: "gst", label: "B2B" },
  { value: "cash", label: "Cash" },
];
const TYPE_LABEL = { gst: "B2B", cash: "Cash" } as const;
const place = (code: string) => GST_STATES[code] ?? code;

/** The five tax columns every table here ends with. `left` marks a row that the sums leave out. */
function taxColumns<R extends GstTax>(rows: readonly R[], left: (row: R) => boolean = () => false): Column<R>[] {
  const total = (pick: (row: R) => number) => formatMoney(sumOf(rows, (r) => (left(r) ? 0 : pick(r))));
  const column = (key: keyof GstTax, header: string, from?: Column<R>["from"]): Column<R> => ({
    key,
    header,
    from,
    numeric: true,
    sort: (r) => r[key],
    cell: (r) => <span className={left(r) ? "text-slate-400 line-through" : undefined}>{formatMoney(r[key])}</span>,
    total: total((r) => r[key]),
  });
  return [column("taxablePaise", "Taxable"), column("cgstPaise", "CGST", "md"), column("sgstPaise", "SGST", "md"), column("igstPaise", "IGST", "md"), column("taxPaise", "GST", "sm")];
}

const rateColumns = <R extends GstRateRow>(rows: readonly R[]): Column<R>[] => [
  { key: "hsn", header: "HSN", sort: (r) => r.hsn, cell: (r) => r.hsn || "Not set" },
  { key: "rate", header: "GST rate", numeric: true, sort: (r) => r.gstRate, cell: (r) => `${r.gstRate}%` },
  ...taxColumns(rows),
];

/** Credit notes and debit notes read the same: what was corrected, whose it was and the tax it takes off. */
function noteColumns(notes: readonly GstNote[], against: string, who: string, href?: (n: GstNote) => string): Column<GstNote>[] {
  return [
    { key: "no", header: "Note", sort: (n) => n.noteNo, cell: (n) => <span className="font-medium whitespace-nowrap">{n.noteNo}</span> },
    { key: "date", header: "Date", sort: (n) => `${n.date}${n.noteNo}`, cell: (n) => <span className="whitespace-nowrap">{shortDate(n.date)}</span> },
    {
      key: "against",
      header: against,
      sort: (n) => n.againstNo,
      cell: (n) =>
        href ? (
          <Link href={href(n)} className="whitespace-nowrap hover:underline">
            {n.againstNo}
          </Link>
        ) : (
          <span className="whitespace-nowrap">{n.againstNo}</span>
        ),
    },
    {
      key: "name",
      header: who,
      sort: (n) => n.name,
      cell: (n) => (
        <>
          <span className="block">{n.name}</span>
          <span className="block text-xs text-slate-500">{n.gstin || "No GSTIN"}</span>
        </>
      ),
    },
    ...taxColumns(notes),
    { key: "total", header: "Total", numeric: true, sort: (n) => n.totalPaise, cell: (n) => <span className="font-medium">{formatMoney(n.totalPaise)}</span>, total: formatMoney(sumOf(notes, (n) => n.totalPaise)) },
  ];
}

export function GstReportView({ report }: { report: GstReport }) {
  const { nav } = useApp();
  const can = useCan();
  const [which, setWhich] = useState<Which>("all");
  const { sales, purchases } = report;
  const valid = sales.rows.filter((s) => !s.voidedOn);
  const voided = sales.rows.length - valid.length;
  const sum = (rows: readonly GstSale[], pick: (s: GstSale) => number) => sumOf(rows, pick);
  const taxable = sum(valid, (s) => s.taxablePaise);
  const tax = sum(valid, (s) => s.taxPaise);
  const total = sum(valid, (s) => s.totalPaise);
  const business = valid.filter((s) => s.type === "gst");
  const cash = valid.filter((s) => s.type === "cash");
  // The tiles are net of the notes; the registers and the day-by-day figures are what was issued.
  const credited = (pick: (n: GstNote) => number, type?: InvoiceType) => sumOf(sales.notes.filter((n) => !type || n.type === type), pick);
  const debited = (pick: (n: GstNote) => number) => sumOf(purchases.notes, pick);
  const lessNotes = sales.notes.length ? ` · less ${plural(sales.notes.length, "credit note")}` : "";
  const split = [
    ["CGST", sum(valid, (s) => s.cgstPaise) - credited((n) => n.cgstPaise)],
    ["SGST", sum(valid, (s) => s.sgstPaise) - credited((n) => n.sgstPaise)],
    ["IGST", sum(valid, (s) => s.igstPaise) - credited((n) => n.igstPaise)],
  ] as const;

  const byDate = new Map<string, { date: string; invoices: number; taxablePaise: number; taxPaise: number; totalPaise: number }>();
  for (const s of valid) {
    const day = byDate.get(s.date) ?? { date: s.date, invoices: 0, taxablePaise: 0, taxPaise: 0, totalPaise: 0 };
    day.invoices++;
    day.taxablePaise += s.taxablePaise;
    day.taxPaise += s.taxPaise;
    day.totalPaise += s.totalPaise;
    byDate.set(s.date, day);
  }
  const days = fillDays(report, [...byDate.values()], (date) => ({ date, invoices: 0, taxablePaise: 0, taxPaise: 0, totalPaise: 0 }));
  const { unit, groups } = groupByPeriod(days);
  const buckets = groups.map((g) => ({
    key: g.key,
    label: g.label,
    readout: g.readout,
    invoices: sumOf(g.days, (d) => d.invoices),
    taxable: sumOf(g.days, (d) => d.taxablePaise),
    tax: sumOf(g.days, (d) => d.taxPaise),
    total: sumOf(g.days, (d) => d.totalPaise),
  }));
  // Only days with a bill: the return has no use for empty ones.
  const billed = days.filter((d) => d.invoices > 0);
  const register = which === "all" ? sales.rows : sales.rows.filter((s) => s.type === which);
  const openSale = can("orders.view") ? (s: GstSale) => nav.push(`/orders/${s.orderRef}`) : undefined;
  const openPurchase = can("purchase") ? (p: GstPurchase) => nav.push(`/purchases/${p.ref}`) : undefined;

  return (
    <div className="stagger space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Taxable sales" value={rupees(taxable - credited((n) => n.taxablePaise))} hint={`${plural(valid.length, "invoice")}${voided ? ` · ${count(voided)} cancelled` : ""}${lessNotes}`} />
        <StatTile label="GST on sales" value={rupees(tax - credited((n) => n.taxPaise))} hint={split.filter(([, v]) => v).map(([name, v]) => `${name} ${rupees(v)}`).join(" · ") || "None"} />
        <StatTile label="B2B invoiced" value={rupees(sum(business, (s) => s.totalPaise) - credited((n) => n.totalPaise, "gst"))} hint={`${plural(business.length, "invoice")} to businesses`} />
        <StatTile label="Cash invoiced" value={rupees(sum(cash, (s) => s.totalPaise) - credited((n) => n.totalPaise, "cash"))} hint={plural(cash.length, "invoice")} />
        <StatTile
          label="GST on purchases"
          value={rupees(sumOf(purchases.rows, (p) => p.taxPaise) - debited((n) => n.taxPaise))}
          hint={`On ${rupees(sumOf(purchases.rows, (p) => p.taxablePaise) - debited((n) => n.taxablePaise))} of goods${purchases.notes.length ? ` · less ${plural(purchases.notes.length, "debit note")}` : ""}`}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <ChartCard
          title={`Invoiced by ${unit}`}
          footer={partNote(unit, report.from, report.to)}
          className="xl:col-span-2"
          table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), [
            ["invoices", "Invoices", (b) => b.invoices],
            ["taxable", "Taxable", (b) => rupees(b.taxable)],
            ["tax", "GST", (b) => rupees(b.tax)],
            ["total", "Total", (b) => rupees(b.total)],
          ])}
        >
          <TrendChart
            kind="stacked-columns"
            valueLabel="Invoiced"
            series={[
              { key: "taxable", label: "Taxable value" },
              { key: "tax", label: "GST", tone: "series-2" },
            ]}
            points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, values: { taxable: b.taxable, tax: b.tax } }))}
            labels="peak"
            formatValue={rupees}
            formatShort={compactRupees}
            height={170}
            emptyText="No invoice was raised in this period."
            ariaLabel={`Invoiced value by ${unit}, ${rupees(total)} in total`}
          />
        </ChartCard>
        <ChartCard title={`Invoices by ${unit}`} table={chartTable(UNIT_HEADER[unit], buckets, (b) => ({ key: b.key, name: b.readout }), [["invoices", "Invoices", (b) => b.invoices]])}>
          <TrendChart valueLabel="Invoices" points={buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, value: b.invoices }))} labels="peak" height={170} emptyText="No invoice was raised in this period." className="xl:pt-7" ariaLabel={`Invoices raised by ${unit}`} />
        </ChartCard>
      </div>

      {can("billing") ? <PortalSection from={report.from} to={report.to} /> : null}

      <ReportTable
        title="Sales by HSN and rate"
        noun="line"
        rows={sales.byRate}
        rowKey={(r) => `${r.type}|${r.hsn}|${r.gstRate}`}
        empty="No invoice was raised in this period."
        columns={[{ key: "type", header: "Sales", sort: (r) => TYPE_LABEL[r.type], cell: (r) => TYPE_LABEL[r.type] }, ...rateColumns(sales.byRate)]}
      />

      <SegmentedControl label="Which invoices the register shows" options={WHICH} value={which} onChange={setWhich} />

      <ReportTable
        key={which}
        title="Sales register"
        noun="invoice"
        rows={register}
        rowKey={(s) => s.key}
        onOpen={openSale}
        sortedBy={{ key: "date", dir: "asc" }}
        empty="No invoice was raised in this period."
        columns={[
          {
            key: "no",
            header: "Invoice",
            sort: (s) => s.invoiceNo,
            cell: (s) => (
              <>
                {openSale ? (
                  <Link href={`/orders/${s.orderRef}`} className="font-medium whitespace-nowrap hover:underline">
                    {s.invoiceNo}
                  </Link>
                ) : (
                  <span className="font-medium whitespace-nowrap">{s.invoiceNo}</span>
                )}
                <span className="block text-xs whitespace-nowrap text-slate-500">
                  {s.orderNo}
                  {s.channel === "pos" ? " · counter" : ""}
                </span>
              </>
            ),
          },
          { key: "date", header: "Date", sort: (s) => `${s.date}${s.invoiceNo}`, cell: (s) => <span className="whitespace-nowrap">{shortDate(s.date)}</span> },
          {
            key: "name",
            header: "Customer",
            sort: (s) => s.name,
            cell: (s) => (
              <>
                <span className={cn("block", s.voidedOn && "text-slate-500")}>{s.name}</span>
                {s.gstin ? <span className="block text-xs text-slate-500">{s.gstin}</span> : null}
                {s.voidedOn ? (
                  <StatusBadge tone="error" className="mt-0.5">
                    Cancelled {shortDate(s.voidedOn)}
                  </StatusBadge>
                ) : null}
              </>
            ),
          },
          { key: "type", header: "Type", from: "lg", sort: (s) => TYPE_LABEL[s.type], cell: (s) => TYPE_LABEL[s.type] },
          { key: "place", header: "Place of supply", from: "xl", sort: (s) => place(s.stateCode), cell: (s) => place(s.stateCode) },
          ...taxColumns(register, (s: GstSale) => Boolean(s.voidedOn)),
          {
            key: "total",
            header: "Total",
            numeric: true,
            sort: (s) => s.totalPaise,
            cell: (s) => <span className={s.voidedOn ? "text-slate-400 line-through" : "font-medium"}>{formatMoney(s.totalPaise)}</span>,
            total: formatMoney(sumOf(register, (s) => (s.voidedOn ? 0 : s.totalPaise))),
          },
        ]}
      />

      {sales.notes.length ? (
        <ReportTable
          title="Credit notes"
          noun="credit note"
          rows={sales.notes}
          rowKey={(n) => n.key}
          sortedBy={{ key: "date", dir: "asc" }}
          empty="Nothing came back in this period."
          columns={noteColumns(sales.notes, "Invoice", "Customer", can("orders.view") ? (n) => `/orders/${n.ref}` : undefined)}
        />
      ) : null}

      <ReportTable
        title="Purchase register"
        noun="purchase"
        rows={purchases.rows}
        rowKey={(p) => p.key}
        onOpen={openPurchase}
        sortedBy={{ key: "date", dir: "asc" }}
        empty="Nothing was received in this period."
        columns={[
          {
            key: "no",
            header: "Purchase",
            sort: (p) => p.purchaseNo,
            cell: (p) => (
              <>
                {openPurchase ? (
                  <Link href={`/purchases/${p.ref}`} className="font-medium whitespace-nowrap hover:underline">
                    {p.purchaseNo}
                  </Link>
                ) : (
                  <span className="font-medium whitespace-nowrap">{p.purchaseNo}</span>
                )}
                {p.billNo ? <span className="block text-xs text-slate-500">Bill {p.billNo}</span> : null}
              </>
            ),
          },
          { key: "date", header: "Date", sort: (p) => p.date, cell: (p) => <span className="whitespace-nowrap">{shortDate(p.date)}</span> },
          {
            key: "supplier",
            header: "Supplier",
            sort: (p) => p.supplier,
            cell: (p) => (
              <>
                <span className="block">{p.supplier}</span>
                <span className="block text-xs text-slate-500">{p.gstin || "No GSTIN"}</span>
              </>
            ),
          },
          { key: "place", header: "State", from: "xl", sort: (p) => place(p.stateCode), cell: (p) => place(p.stateCode) },
          ...taxColumns(purchases.rows),
          { key: "total", header: "Total", numeric: true, sort: (p) => p.totalPaise, cell: (p) => <span className="font-medium">{formatMoney(p.totalPaise)}</span>, total: formatMoney(sumOf(purchases.rows, (p) => p.totalPaise)) },
        ]}
      />

      {purchases.notes.length ? (
        <ReportTable
          title="Debit notes"
          noun="debit note"
          rows={purchases.notes}
          rowKey={(n) => n.key}
          sortedBy={{ key: "date", dir: "asc" }}
          empty="Nothing was sent back in this period."
          columns={noteColumns(purchases.notes, "Bill", "Supplier", can("purchase") ? (n) => `/purchases/${n.ref}` : undefined)}
        />
      ) : null}

      <ReportTable title="Purchases by HSN and rate" noun="line" rows={purchases.byRate} rowKey={(r) => `${r.hsn}|${r.gstRate}`} empty="Nothing was received in this period." columns={rateColumns(purchases.byRate)} />

      <ReportTable
        title="Invoiced day by day"
        noun="day"
        rows={billed}
        rowKey={(d) => d.date}
        sortedBy={{ key: "date", dir: "asc" }}
        empty="No invoice was raised in this period."
        columns={[
          { key: "date", header: "Invoice date", sort: (d) => d.date, cell: (d) => <span className="whitespace-nowrap">{formatDay(d.date)}</span> },
          { key: "invoices", header: "Invoices", numeric: true, sort: (d) => d.invoices, cell: (d) => d.invoices, total: count(valid.length) },
          { key: "taxable", header: "Taxable value", numeric: true, sort: (d) => d.taxablePaise, cell: (d) => formatMoney(d.taxablePaise), total: formatMoney(taxable) },
          { key: "tax", header: "GST", numeric: true, sort: (d) => d.taxPaise, cell: (d) => formatMoney(d.taxPaise), total: formatMoney(tax) },
          { key: "share", header: "Effective rate", numeric: true, from: "md", cell: (d) => share(d.taxPaise, d.taxablePaise), total: share(tax, taxable) },
          { key: "total", header: "Total", numeric: true, sort: (d) => d.totalPaise, cell: (d) => formatMoney(d.totalPaise), total: formatMoney(total) },
        ]}
      />
    </div>
  );
}
