/**
 * Suppliers, orders and goods received. `/purchases` lists them, `/purchases?new=1` (with `&items=material:<id>,…`)
 * starts one, `/purchases/<ref>` opens one, `/purchases/supplier/<ref>` a supplier.
 */
import { useEffect, useState } from "react";
import { IndianRupee, Plus, ReceiptText, ShoppingBasket, TriangleAlert } from "lucide-react";
import { formatMoney, type PurchaseList, type PurchaseOptions, type PurchaseRow, type StockAlerts, type SupplierRow } from "@hetal/core";
import { Button, EmptyState, SearchInput, SegmentedControl, Tabs, useShortcuts } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { PeriodBar, useListPeriod } from "../parts/ListPeriod";
import { PurchaseDetailPage } from "../parts/PurchaseDetail";
import { SupplierDialog, blankSupplier, type SupplierValues } from "../parts/PurchaseDialogs";
import { PurchaseFormPage, type PurchasePreset } from "../parts/PurchaseForm";
import { SupplierPage, SupplierPayDialog, SuppliersTab } from "../parts/PurchaseSuppliers";
import { ToBuyTab, buyPath, lowRows } from "../parts/PurchaseToBuy";
import { KeyHint, PurchaseTable } from "../parts/purchaseShared";
import { LoadError, Loading, Page } from "../parts/shared";

export function PurchasesScreen() {
  const { nav } = useApp();
  const [, first, second] = nav.path.split("/").filter(Boolean);
  const params = new URLSearchParams(nav.search);
  const preset: PurchasePreset = {
    items: params.get("items")?.split(",").filter(Boolean) ?? [],
    supplierId: params.get("supplier") ?? "",
    receive: params.get("receive") === "1",
    again: params.get("again") ?? "",
  };

  if (first === "new" || (!first && params.get("new") === "1")) return <PurchaseFormPage key={nav.search} preset={preset} />;
  if (first === "supplier" && second) return <SupplierPage supplierRef={second} />;
  if (first && second === "edit") return <PurchaseFormPage editRef={first} preset={preset} />;
  if (first) return <PurchaseDetailPage purchaseRef={first} />;
  return <PurchaseHome />;
}

type TabKey = "purchases" | "buy" | "suppliers";
const TABS: TabKey[] = ["purchases", "buy", "suppliers"];
type View = "all" | "open" | "due";

function PurchaseHome() {
  const { client, nav } = useApp();
  const [tab, setTab] = useRemembered<TabKey>("purchases-tab", "purchases");
  const [view, setView] = useRemembered<View>("purchases-view", "all");
  const [search, setSearch] = useState("");
  const period = useListPeriod("purchases", "30d");
  const [editing, setEditing] = useState<SupplierValues | null>(null);
  const [paying, setPaying] = useState<SupplierRow | null>(null);

  const asked = new URLSearchParams(nav.search).get("tab") as TabKey | null;
  useEffect(() => {
    if (asked && TABS.includes(asked)) setTab(asked);
  }, [asked, setTab]);

  const list = useQuery(
    () => (period.problem && view === "all" ? Promise.resolve(null) : client.get<PurchaseList>("/api/purchases", { view, from: period.from, to: period.to })),
    [view, period.from, period.to],
    ["purchases"],
  );
  const suppliers = useQuery(() => client.get<SupplierRow[]>("/api/suppliers"), [], ["purchases"]);
  const low = useQuery(
    async () => {
      const [alerts, options] = await Promise.all([client.get<StockAlerts>("/api/stock/alerts"), client.get<PurchaseOptions>("/api/purchases/options")]);
      return { alerts, options };
    },
    [],
    ["stock", "purchases", "catalogue", "orders"],
  );
  const rows = low.data ? lowRows(low.data.alerts, low.data.options) : [];
  const toBuy = rows.filter((r) => !r.covered);

  const create = () => nav.push("/purchases?new=1");
  const cashBuy = () => nav.push("/purchases?new=1&receive=1");
  const buyLow = () => (toBuy.length ? nav.push(buyPath(toBuy.map((r) => r.key))) : setTab("buy"));
  const addSupplier = () => setEditing(blankSupplier(low.data?.options.stateCode ?? ""));
  const onSuppliers = tab === "suppliers";
  const at = TABS.indexOf(tab);

  useShortcuts([
    { keys: "alt+a", label: onSuppliers ? "Add supplier" : "New purchase", group: "Purchases", bar: true, run: onSuppliers ? addSupplier : create },
    { keys: "q", label: "Cash buy", group: "Purchases", bar: true, run: cashBuy },
    { keys: "l", label: "Buy what is low", group: "Purchases", bar: true, run: buyLow },
    { keys: "arrowleft", label: "Previous tab", group: "Purchases", run: () => setTab(TABS[(at - 1 + TABS.length) % TABS.length]!) },
    { keys: "arrowright", label: "Next tab", group: "Purchases", run: () => setTab(TABS[(at + 1) % TABS.length]!) },
    { keys: "/", label: "Search this list", group: "Purchases", run: () => document.querySelector<HTMLInputElement>('input[type="search"]')?.focus() },
  ]);

  const data = list.data;

  return (
    <Page
      wide
      title="Purchases"
      description={data ? `Owed to suppliers ${formatMoney(data.owedPaise)}${data.onOrderPaise ? ` · ${formatMoney(data.onOrderPaise)} on order` : ""}` : "Raw materials, packaging and bought-in goods"}
      actions={
        <>
          {onSuppliers ? (
            <Button variant="secondary" onClick={addSupplier}>
              <Plus size={16} /> Add supplier <KeyHint keys="alt+a" />
            </Button>
          ) : null}
          <Button variant="secondary" onClick={buyLow}>
            <TriangleAlert size={16} /> Buy what is low{toBuy.length ? ` · ${toBuy.length}` : ""} <KeyHint keys="l" />
          </Button>
          <Button variant="secondary" onClick={cashBuy} title="Bought and received now">
            <IndianRupee size={16} /> Cash buy <KeyHint keys="q" />
          </Button>
          <Button onClick={create}>
            <Plus size={16} /> New purchase {onSuppliers ? null : <KeyHint keys="alt+a" />}
          </Button>
        </>
      }
    >
      <Tabs
        label="Purchasing"
        value={tab}
        onChange={(key) => setTab(key as TabKey)}
        tabs={[
          { key: "purchases", label: "Purchases" },
          { key: "buy", label: "To buy", count: toBuy.length || undefined },
          { key: "suppliers", label: "Suppliers", count: suppliers.data?.length },
        ]}
      />
      <div className="mt-3 space-y-3">
        {tab === "purchases" ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl
                label="Show"
                size="sm"
                value={view}
                onChange={setView}
                options={[
                  { value: "all", label: "All" },
                  { value: "open", label: "Open", count: data?.openCount || undefined },
                  { value: "due", label: "To pay", count: data?.dueCount || undefined },
                ]}
              />
              {view === "all" ? <PeriodBar period={period} withAll group="Purchases" /> : null}
              <SearchInput className="w-full sm:ml-auto sm:w-72" delay={100} label="Search purchases" placeholder="Number, supplier, item or bill" value={search} onChange={setSearch} />
            </div>
            {period.problem && view === "all" ? <p className="text-sm text-status-warning-fg">{period.problem}</p> : null}
            {list.error ? <LoadError message={list.error} onRetry={list.reload} /> : null}
            {data ? <Purchases rows={data.rows} search={search} onNew={create} /> : list.error || list.data === null ? null : <Loading />}
          </>
        ) : tab === "buy" ? (
          <>
            {low.error ? <LoadError message={low.error} onRetry={low.reload} /> : null}
            {low.data ? <ToBuyTab rows={rows} finished={low.data.alerts.finished} /> : low.error ? null : <Loading />}
          </>
        ) : (
          <>
            {suppliers.error ? <LoadError message={suppliers.error} onRetry={suppliers.reload} /> : null}
            {suppliers.data ? <SuppliersTab rows={suppliers.data} onEdit={setEditing} onPay={setPaying} onAdd={addSupplier} /> : suppliers.error ? null : <Loading />}
          </>
        )}
      </div>

      {editing ? <SupplierDialog supplier={editing} onClose={() => setEditing(null)} onSaved={() => suppliers.reload()} /> : null}
      {paying ? (
        <SupplierPayDialog
          supplier={paying}
          onClose={() => setPaying(null)}
          onPaid={() => {
            suppliers.reload();
            list.reload();
          }}
        />
      ) : null}
    </Page>
  );
}

function Purchases({ rows, search, onNew }: { rows: PurchaseRow[]; search: string; onNew: () => void }) {
  const needle = search.trim().toLowerCase();
  const shown = rows.filter((r) => !needle || [r.purchaseNo, r.supplierName, r.itemNames, r.billNo].some((v) => v.toLowerCase().includes(needle)));
  if (shown.length) return <PurchaseTable rows={shown} />;
  return (
    <EmptyState
      className="panel"
      icon={needle ? ShoppingBasket : ReceiptText}
      title={needle ? "Nothing matches the search" : "No purchases here"}
      description={needle ? undefined : "Order from a supplier, or enter a cash buy such as the day's milk."}
      action={
        needle ? undefined : (
          <Button onClick={onNew}>
            <Plus size={16} /> New purchase
          </Button>
        )
      }
    />
  );
}
