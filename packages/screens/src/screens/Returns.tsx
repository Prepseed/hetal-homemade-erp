/** Every credit note (sales returns) and debit note (purchase returns) of a period, in full, ready to print. */
import { Printer } from "lucide-react";
import { formatDay, formatMoney, type PurchaseReturn, type SalesReturn } from "@hetal/core";
import { Button, Link, Notice, Tabs } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { ExportButton } from "../parts/ExportControls";
import { PeriodBar, useListPeriod } from "../parts/ListPeriod";
import { givenBack, noteItems, useNotePrint } from "../parts/ReturnNotes";
import { plural, sumOf } from "../parts/period";
import { ReportTable, type Column } from "../parts/reports/ReportTable";
import { LoadError, Loading, Page } from "../parts/shared";

type Tab = "sales" | "purchases";

export function ReturnsScreen() {
  const can = useCan();
  const buys = can("purchase");
  const [chosen, setTab] = useRemembered<Tab>("returns-tab", "sales");
  const tab: Tab = buys ? chosen : "sales";
  const period = useListPeriod("returns", "30d");

  return (
    <Page
      wide
      title="Returns"
      description="Make one from the order, the counter bill or the purchase it belongs to."
      actions={<ExportButton kind={tab === "sales" ? "creditnotes" : "debitnotes"} group="Returns" params={{ from: period.from, to: period.to }} disabled={Boolean(period.problem)} />}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        {buys ? (
          <Tabs
            label="Which notes"
            value={tab}
            onChange={(next) => setTab(next as Tab)}
            tabs={[
              { key: "sales", label: "Credit notes (sales)" },
              { key: "purchases", label: "Debit notes (purchases)" },
            ]}
          />
        ) : (
          <h2 className="text-base font-semibold">Credit notes (sales)</h2>
        )}
        <PeriodBar period={period} group="Returns" />
      </div>
      {period.problem ? <Notice tone="warning">{period.problem}</Notice> : <Notes key={tab} tab={tab} from={period.from} to={period.to} />}
    </Page>
  );
}

function Notes({ tab, from, to }: { tab: Tab; from: string; to: string }) {
  const { client, nav } = useApp();
  const can = useCan();
  const note = useNotePrint();
  const query = useQuery(() => client.get<(SalesReturn & PurchaseReturn)[]>(`/api/returns/${tab}`, { from, to }), [tab, from, to], ["orders", "purchases"]);

  if (!query.data) return query.error ? <LoadError message={query.error} onRetry={query.reload} /> : <Loading />;
  const rows = query.data;

  const printButton = (id: string) => (
    <Button size="sm" variant="ghost" onClick={() => void note.print(tab, id)}>
      <Printer size={14} /> Print
    </Button>
  );
  /** The columns both kinds of note share, after who it is about. */
  const common = <R extends SalesReturn | PurchaseReturn>(list: readonly R[]): Column<R>[] => [
    { key: "items", header: "Items", cell: (n) => <span className="block min-w-40">{noteItems(n.lines)}</span> },
    { key: "reason", header: "Why", from: "md", cell: (n) => <span className="block min-w-28">{n.reason}</span> },
    { key: "tax", header: "GST in it", numeric: true, from: "2xl", sort: (n) => n.taxPaise, cell: (n) => formatMoney(n.taxPaise), total: formatMoney(sumOf(list, (n) => n.taxPaise)) },
    { key: "total", header: "Value", numeric: true, sort: (n) => n.totalPaise, cell: (n) => <span className="font-semibold">{formatMoney(n.totalPaise)}</span>, total: formatMoney(sumOf(list, (n) => n.totalPaise)) },
  ];
  const first = <R extends SalesReturn | PurchaseReturn>(): Column<R>[] => [
    { key: "no", header: "Note", sort: (n) => n.returnNo, cell: (n) => <span className="font-semibold whitespace-nowrap">{n.returnNo}</span> },
    { key: "date", header: "Date", sort: (n) => `${n.date}${n.returnNo}`, cell: (n) => <span className="whitespace-nowrap">{formatDay(n.date)}</span> },
  ];
  const last = <R extends SalesReturn | PurchaseReturn>(): Column<R>[] => [
    { key: "by", header: "By", from: "2xl", sort: (n) => n.by, cell: (n) => <span className="whitespace-nowrap">{n.by}</span> },
    { key: "print", header: "", cell: (n) => printButton(n.id) },
  ];

  if (tab === "sales") {
    const notes: SalesReturn[] = rows;
    const refunded = sumOf(notes, (n) => n.refundPaise);
    return (
      <>
        <p className="mb-2 text-sm text-slate-600">
          {plural(notes.length, "credit note")} · {formatMoney(sumOf(notes, (n) => n.totalPaise))} returned · {formatMoney(refunded)} handed back
        </p>
        <ReportTable
          title="Credit notes"
          noun="credit note"
          rows={notes}
          rowKey={(n) => n.id}
          onOpen={can("orders.view") ? (n) => nav.push(`/orders/${n.orderRef}`) : undefined}
          sortedBy={{ key: "date", dir: "desc" }}
          empty="Nothing came back in this period."
          columns={[
            ...first<SalesReturn>(),
            {
              key: "against",
              header: "Order",
              sort: (n) => n.orderNo,
              cell: (n) => (
                <>
                  <Link href={`/orders/${n.orderRef}`} className="font-medium whitespace-nowrap hover:underline">
                    {n.orderNo}
                  </Link>
                  <span className="block text-xs whitespace-nowrap text-slate-500">{n.invoiceNo}</span>
                </>
              ),
            },
            {
              key: "customer",
              header: "Customer",
              sort: (n) => n.customerName,
              cell: (n) => (
                <>
                  <span className="block">{n.customerName}</span>
                  {n.phone ? <span className="block text-xs text-slate-500 tabular-nums">{n.phone}</span> : null}
                </>
              ),
            },
            ...common(notes),
            {
              key: "money",
              header: "Money",
              sort: (n) => n.refundPaise,
              cell: (n) => <span className="whitespace-nowrap">{givenBack(n)}</span>,
              total: formatMoney(refunded),
            },
            { key: "stock", header: "Stock", from: "lg", cell: (n) => <span className="whitespace-nowrap">{n.restocked ? "Back in stock" : "Not restocked"}</span> },
            ...last<SalesReturn>(),
          ]}
        />
        {note.sheet}
      </>
    );
  }

  const notes: PurchaseReturn[] = rows;
  return (
    <>
      <p className="mb-2 text-sm text-slate-600">
        {plural(notes.length, "debit note")} · {formatMoney(sumOf(notes, (n) => n.totalPaise))} sent back to suppliers
      </p>
      <ReportTable
        title="Debit notes"
        noun="debit note"
        rows={notes}
        rowKey={(n) => n.id}
        onOpen={(n) => nav.push(`/purchases/${n.purchaseRef}`)}
        sortedBy={{ key: "date", dir: "desc" }}
        empty="Nothing was sent back in this period."
        columns={[
          ...first<PurchaseReturn>(),
          {
            key: "against",
            header: "Purchase",
            sort: (n) => n.purchaseNo,
            cell: (n) => (
              <>
                <Link href={`/purchases/${n.purchaseRef}`} className="font-medium whitespace-nowrap hover:underline">
                  {n.purchaseNo}
                </Link>
                {n.billNo ? <span className="block text-xs whitespace-nowrap text-slate-500">Bill {n.billNo}</span> : null}
              </>
            ),
          },
          { key: "supplier", header: "Supplier", sort: (n) => n.supplierName, cell: (n) => n.supplierName || "Cash buy" },
          ...common(notes),
          ...last<PurchaseReturn>(),
        ]}
      />
      {note.sheet}
    </>
  );
}
