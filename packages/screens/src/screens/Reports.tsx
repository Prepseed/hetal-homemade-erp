/**
 * Reports over a chosen period: overview, income, items, customers, discounts, dues, purchases, stock, production and GST, each
 * with charts, full tables and its own Excel export. Every figure is calculated on the server.
 */
import { useEffect } from "react";
import { addDays, todayIso, type ExportKind, type GstReport, type MoneyReport, type ProductionReport, type PurchaseReport, type ReportSummary, type StockReport } from "@hetal/core";
import { Kbd, Notice, Spinner, Tabs, cn, useShortcuts } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { ExportMenu, type ExportChoice } from "../parts/ExportControls";
import { PRESETS, longDate, presetRange, shortDate } from "../parts/period";
import { ReportPeriodBar, useReportPeriod, useSteady } from "../parts/ReportPeriod";
import { REPORT_TABS, type ReportTab } from "../parts/reports/common";
import { Customers } from "../parts/reports/Customers";
import { Discounts } from "../parts/reports/Discounts";
import { Dues } from "../parts/reports/Dues";
import { Fetched, ReportSkeleton } from "../parts/reports/Fetched";
import { GstReportView } from "../parts/reports/Gst";
import { Income } from "../parts/reports/Income";
import { Items } from "../parts/reports/Items";
import { Overview } from "../parts/reports/Overview";
import { ProductionReportView } from "../parts/reports/Production";
import { PurchaseReportView } from "../parts/reports/Purchases";
import { StockReportView } from "../parts/reports/Stock";
import { LoadError, Page } from "../parts/shared";

/** What each report counts, for the line under the title. */
const BASIS: Record<ReportTab, string> = {
  overview: "confirmed orders, by the date they are needed",
  income: "money by the date it was paid",
  items: "confirmed orders, by the date they are needed",
  customers: "confirmed orders, by the date they are needed",
  discounts: "confirmed orders, by the date they are needed",
  dues: "Every unpaid balance on confirmed orders, as it stands now",
  purchases: "goods received, by the supplier's bill date",
  stock: "stock movements by the date entered, at cost",
  production: "batches, by the day they were made",
  gst: "sales by invoice date, purchases by bill date",
};

/** These ask for their own figures; the others share the sales and money reports. */
const OWN: ReportTab[] = ["purchases", "stock", "production", "gst"];

export function ReportsScreen() {
  const { client, nav } = useApp();
  const today = todayIso();
  const [remembered, setTab] = useRemembered<ReportTab>("report-tab", "overview");
  const tab = REPORT_TABS.some((t) => t.key === remembered) ? remembered : "overview";
  const period = useReportPeriod("30d");
  const { from, to, problem } = period;

  // A link from the Dashboard carries the report and the period: they are taken up once and the address is tidied.
  useEffect(() => {
    if (!nav.search) return;
    const params = new URLSearchParams(nav.search);
    const wanted = REPORT_TABS.find((t) => t.key === params.get("tab"));
    if (wanted) setTab(wanted.key);
    const range = { from: params.get("from") ?? "", to: params.get("to") ?? "" };
    if (range.from && range.to) {
      const known = PRESETS.find((p) => {
        if (p.value === "custom") return false;
        const preset = presetRange(p.value, today);
        return preset.from === range.from && preset.to === range.to;
      });
      if (known) period.choose(known.value);
      else period.setRange(range);
    }
    nav.replace("/reports");
  }, [nav.search]);

  // Dues ignore the period, so a half-typed one must not hide them.
  const own = OWN.includes(tab);
  const asked = own ? null : !problem ? { from, to } : tab === "dues" ? { from: today, to: today } : null;
  const overview = tab === "overview" && !problem;
  const summaryQuery = useQuery(() => (overview ? client.get<ReportSummary>("/api/reports", { from, to }) : Promise.resolve(null)), [from, to, overview]);
  const moneyQuery = useQuery(() => (asked ? client.get<MoneyReport>("/api/reports/money", asked) : Promise.resolve(null)), [asked?.from, asked?.to]);
  const summary = useSteady(summaryQuery, overview);
  const money = useSteady(moneyQuery, Boolean(asked));

  // A tab with its own figures does its own loading and errors.
  const shown = own ? { data: null, stale: false } : tab === "overview" ? summary : money;
  const failed = tab === "overview" ? summaryQuery : moneyQuery;
  // While two requests answer at different moments, money for another period must not be laid beside these sales.
  const beside = summary.data && money.data && money.data.from === summary.data.from && money.data.to === summary.data.to ? money.data : null;

  const at = REPORT_TABS.findIndex((t) => t.key === tab);
  const step = (by: number) => setTab(REPORT_TABS[(at + by + REPORT_TABS.length) % REPORT_TABS.length]!.key);
  useShortcuts([
    { keys: "[", label: "Previous report", group: "Reports", run: () => step(-1) },
    { keys: "]", label: "Next report", group: "Reports", bar: true, run: () => step(1) },
  ]);

  const between = `${shortDate(from)} to ${shortDate(to)}`;
  const tomorrow = addDays(today, 1);
  /** A workbook of the chosen period: left out while the dates make no sense. */
  const dated = (kind: ExportKind, label: string, what: string): ExportChoice[] => (problem ? [] : [{ kind, label, description: `${what} · ${between}`, params: { from, to } }]);
  const everyone: ExportChoice = { kind: "customers", label: "Customers", description: "Everyone, whatever the period" };
  const summarySheet = () => dated("sales", "Sales summary", "Totals, days, sweets, customers");
  const exports: Record<ReportTab, () => ExportChoice[]> = {
    overview: () => [
      ...summarySheet(),
      ...dated("orders", "Orders", "One row for each order"),
      ...dated("items", "Items", "What was ordered, line by line"),
      ...dated("payments", "Payments", "Money received, by method"),
      ...dated("invoices", "Invoices", "Bills of the period"),
      everyone,
      { kind: "production", label: "Kitchen sheet for tomorrow", description: `Quantities needed ${shortDate(tomorrow)}`, params: { date: tomorrow } },
    ],
    income: () => [...dated("collections", "Collections", "By payment date and who took it"), ...dated("payments", "Payments", "Money received, by method")],
    items: () => [...dated("items", "Items", "What was ordered, line by line"), ...summarySheet()],
    customers: () => [...summarySheet(), everyone],
    discounts: () => [...dated("discounts", "Discounts", "Offers used and one-off discounts"), ...dated("orders", "Orders", "One row for each order")],
    dues: () => [{ kind: "dues", label: "Dues", description: "Every unpaid order, as it stands now" }],
    purchases: () => dated("purchases", "Purchases", "Goods received, by supplier and item"),
    stock: () => dated("stock", "Stock", "Valuation, movement and wastage"),
    production: () => dated("batches", "Production", "Batches, costs and materials used"),
    gst: () => [...dated("gst", "GST return sheets", "B2B, cash, HSN and purchases"), ...dated("invoices", "GST invoices", "One row for each invoice")],
  };

  const heading = tab === "dues" ? BASIS.dues : problem ? BASIS[tab].replace(/^./, (c) => c.toUpperCase()) : `${longDate(from)} to ${longDate(to)} · ${BASIS[tab]}`;

  return (
    <Page wide title="Reports" description={heading} actions={<ExportMenu group="Reports" choices={exports[tab]()} />}>
      <div className="mb-4 flex min-w-0 items-end gap-3">
        <Tabs className="min-w-0 flex-1" label="Reports" idPrefix="report" tabs={REPORT_TABS.map((t) => ({ key: t.key, label: t.label }))} value={tab} onChange={(key) => setTab(key as ReportTab)} />
        <p className="hidden items-center gap-1 pb-2 text-xs text-slate-500 lg:flex">
          <Kbd>[</Kbd>
          <Kbd>]</Kbd>
          switch report
        </p>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        {tab === "dues" ? <p className="text-sm text-slate-600">Dues are shown as they stand now: there is no period to choose.</p> : <ReportPeriodBar period={period} />}
        {shown.stale ? <Spinner size="sm" /> : null}
      </div>

      <div role="tabpanel" id={`report-panel-${tab}`} aria-labelledby={`report-tab-${tab}`}>
        {problem && tab !== "dues" ? <Notice tone="warning">{problem}</Notice> : null}
        {own && !problem ? <OwnReport key={tab} tab={tab} range={{ from, to }} /> : null}
        {!own && failed.error && !shown.data ? <LoadError message={failed.error} onRetry={failed.reload} /> : null}
        {tab === "overview" && summary.data && moneyQuery.error && !beside ? (
          <div className="mb-4">
            <LoadError message={`Money figures: ${moneyQuery.error}`} onRetry={moneyQuery.reload} />
          </div>
        ) : null}
        {shown.data ? (
          <div key={tab} className={cn("transition-opacity duration-(--motion-base)", shown.stale && "opacity-60")} aria-busy={shown.stale || undefined}>
            {tab === "overview" ? (
              <Overview report={summary.data!} money={beside} onWiden={period.preset === "fy" ? undefined : () => period.choose("fy")} />
            ) : tab === "income" ? (
              <Income report={money.data!} />
            ) : tab === "items" ? (
              <Items report={money.data!} />
            ) : tab === "customers" ? (
              <Customers report={money.data!} />
            ) : tab === "discounts" ? (
              <Discounts report={money.data!} />
            ) : (
              <Dues report={money.data!} />
            )}
          </div>
        ) : own || (problem && tab !== "dues") || failed.error ? null : (
          <ReportSkeleton />
        )}
      </div>
    </Page>
  );
}

function OwnReport({ tab, range }: { tab: ReportTab; range: { from: string; to: string } }) {
  if (tab === "purchases")
    return (
      <Fetched<PurchaseReport> path="/api/reports/purchases" range={range} topics={["purchases", "stock"]}>
        {(report) => <PurchaseReportView report={report} />}
      </Fetched>
    );
  if (tab === "stock")
    return (
      <Fetched<StockReport> path="/api/reports/stock" range={range} topics={["stock"]}>
        {(report) => <StockReportView report={report} />}
      </Fetched>
    );
  if (tab === "production")
    return (
      <Fetched<ProductionReport> path="/api/reports/production" range={range} topics={["production", "stock"]}>
        {(report) => <ProductionReportView report={report} />}
      </Fetched>
    );
  return (
    <Fetched<GstReport> path="/api/reports/gst" range={range} topics={["orders", "purchases"]}>
      {(report) => <GstReportView report={report} />}
    </Fetched>
  );
}
