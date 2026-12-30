/**
 * Batches: what has to be made today, what is planned, and what was made with its cost. Planning takes one key from the
 * list at the top; marking a batch made takes its materials out of stock and puts the sweets in.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, CookingPot, Plus, SearchX } from "lucide-react";
import { formatMoney, formatQty, relativeDay, todayIso, type BomRow, type Catalogue, type ProductionStatus, type RunDetail, type RunRow, type StockAlerts, type UnitKind } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, EmptyState, Kbd, StatusBadge, Tabs, cn, keyLabel, useConfirm, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { buyPath, perUnit, useStockItems } from "../parts/BomFields";
import { PeriodBar, useListPeriod } from "../parts/ListPeriod";
import { RunDetailModal } from "../parts/ProductionDetail";
import { MadeDialog } from "../parts/ProductionMade";
import { PlanDialog, recipeFor, type PlanStart } from "../parts/ProductionPlan";
import { LoadError, Loading, Page } from "../parts/shared";

const enter = (i: number) => (i < 12 ? { className: "row-enter", style: { "--i": Math.min(i, 6) } as CSSProperties } : { className: undefined, style: undefined });

/** Something that wants making: orders due today that stock does not cover, or finished stock running low. */
interface Wanted {
  productId: string;
  name: string;
  unit: UnitKind;
  urgent: boolean;
  why: string;
  needQty: number;
  plannedQty: number;
}

function wantedList(alerts: StockAlerts, planned: RunRow[]): Wanted[] {
  const today = todayIso();
  const already = (productId: string, byToday: boolean) => planned.filter((r) => r.productId === productId && (!byToday || r.date <= today)).reduce((sum, r) => sum + r.plannedQty, 0);
  const due = alerts.toMake.map((t) => ({ productId: t.productId, name: t.name, unit: t.unit, urgent: true, why: "Orders due today", needQty: t.qty, plannedQty: already(t.productId, true) }));
  const low = alerts.finished
    .filter((f) => !alerts.toMake.some((t) => t.productId === f.itemId))
    .map((f) => ({
      productId: f.itemId,
      name: f.name,
      unit: f.unit,
      urgent: false,
      why: `${formatQty(f.haveQty, f.unit)} free, level ${formatQty(f.minQty, f.unit)}`,
      needQty: f.suggestQty,
      plannedQty: already(f.itemId, false),
    }));
  return [...due, ...low];
}

export function ProductionScreen() {
  const { client, nav } = useApp();
  const can = useCan();
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useRemembered<ProductionStatus>("production-tab", "planned");
  const period = useListPeriod("production", "30d");
  const [selected, setSelected] = useState(0);
  /** A batch's own address opens it. */
  const [openId, setOpenId] = useState<string | null>(() => nav.path.split("/")[2] ?? null);
  const [planning, setPlanning] = useState<PlanStart | null>(null);
  /** "new" for one made without planning, else the planned batch being finished. */
  const [making, setMaking] = useState<RunDetail | "new" | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);

  const planned = useQuery(() => client.get<RunRow[]>("/api/production", { status: "planned" }), [], ["production", "stock"]);
  const past = useQuery(
    () =>
      tab === "planned" || (tab === "done" && period.problem)
        ? Promise.resolve([] as RunRow[])
        : client.get<RunRow[]>("/api/production", { status: tab, ...(tab === "done" ? { from: period.from, to: period.to } : {}) }),
    [tab, period.from, period.to],
    ["production", "stock"],
  );
  const alerts = useQuery(() => client.get<StockAlerts>("/api/stock/alerts"), [], ["stock", "orders", "production", "catalogue"]);
  const catalogue = useQuery(() => client.get<Catalogue>("/api/catalogue"), [], ["catalogue"]);
  const boms = useQuery(() => client.get<BomRow[]>("/api/boms"), [], ["production", "stock", "catalogue"]);
  // Read now so the dialogs open with stock already there.
  useStockItems();
  const ready = Boolean(catalogue.data && boms.data);

  // "/production?new=1&product=<id>&qty=<base units>": plan that batch. Taken up once.
  useEffect(() => {
    const params = new URLSearchParams(nav.search);
    if (params.get("new") !== "1" || !ready) return;
    setPlanning({ productId: params.get("product") ?? undefined, qty: Math.round(Number(params.get("qty"))) || 0 });
    nav.replace("/production");
  }, [nav.search, ready]);

  const today = todayIso();
  const list = (tab === "planned" ? planned.data : past.data) ?? [];
  const at = Math.min(selected, Math.max(0, list.length - 1));
  const current = list[at];
  const wanted = alerts.data && planned.data ? wantedList(alerts.data, planned.data) : [];
  const still = (w: Wanted) => Math.max(0, w.needQty - w.plannedQty);
  /** The rows that get a number key: those still wanting a batch, the first nine. */
  const numbered = wanted.filter((w) => still(w) > 0).slice(0, 9);

  const plan = (w?: Wanted) => ready && setPlanning(w ? { productId: w.productId, qty: still(w) } : {});
  const madeNow = () => ready && setMaking("new");
  const change = (next: ProductionStatus) => {
    setTab(next);
    setSelected(0);
  };
  const move = (by: number) => {
    const next = Math.max(0, Math.min(list.length - 1, at + by));
    setSelected(next);
    body.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };
  const closeDetail = () => {
    setOpenId(null);
    if (nav.path !== "/production") nav.replace("/production");
  };

  /** A row does not carry its materials: they are read before the form opens. */
  const record = async (run: RunRow) => {
    try {
      const detail = await client.get<RunDetail>(`/api/production/${run.id}`);
      if (detail.status !== "planned") return toast.info(`${detail.runNo} is no longer waiting to be made`);
      setMaking(detail);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const cancel = async (run: RunRow) => {
    const ok = await confirm({ title: `Cancel ${run.runNo}?`, message: `${run.productName}, ${formatQty(run.plannedQty, run.unit)}. Nothing has been taken out of stock.`, confirmLabel: "Cancel batch", cancelLabel: "Keep it", tone: "danger" });
    if (!ok) return;
    try {
      await client.post(`/api/production/${run.id}/cancel`, {});
      toast.success(`${run.runNo} cancelled`);
      closeDetail();
    } catch (err) {
      toast.error(errorMessage(err));
    }
    planned.reload();
  };

  const saved = () => {
    planned.reload();
    past.reload();
    alerts.reload();
    boms.reload();
  };

  useShortcuts([
    { keys: "alt+a", label: "Plan a batch", group: "Production", bar: true, run: () => plan() },
    { keys: "alt+n", label: "Made it now", group: "Production", bar: true, run: madeNow },
    { keys: "arrowdown", label: "Next batch", group: "Production", run: () => move(1) },
    { keys: "arrowup", label: "Previous batch", group: "Production", run: () => move(-1) },
    { keys: "enter", label: "Open", group: "Production", bar: true, disabled: !current, run: () => current && setOpenId(current.id) },
    { keys: "m", label: "Mark made", group: "Production", bar: true, disabled: current?.status !== "planned", run: () => current && void record(current) },
    { keys: "c", label: "Cancel batch", group: "Production", bar: true, disabled: current?.status !== "planned", run: () => current && void cancel(current) },
    { keys: "arrowleft", label: "Planned", group: "Production", run: () => change("planned") },
    { keys: "arrowright", label: "Made", group: "Production", run: () => change("done") },
    // Digits choose the period on the other tabs.
    ...(tab === "planned" ? numbered.map((w, i) => ({ keys: String(i + 1), label: `Plan ${w.name}`, group: "To make", run: () => plan(w) })) : []),
  ]);

  const madeCost = tab === "done" ? list.reduce((sum, r) => sum + r.totalCostPaise, 0) : 0;
  const loading = tab === "planned" ? !planned.data : !past.data;
  const error = planned.error ?? past.error ?? alerts.error ?? catalogue.error ?? boms.error;

  return (
    <Page
      wide
      title="Production"
      description="Plan a batch, then record what was made."
      actions={
        <>
          <Button variant="secondary" disabled={!ready} onClick={madeNow}>
            <Check size={16} /> Made it now ({keyLabel("alt+n")})
          </Button>
          <Button disabled={!ready} onClick={() => plan()}>
            <Plus size={16} /> Plan a batch ({keyLabel("alt+a")})
          </Button>
        </>
      }
    >
      {error ? (
        <div className="mb-3">
          <LoadError
            message={error}
            onRetry={() => {
              saved();
              catalogue.reload();
            }}
          />
        </div>
      ) : null}

      {wanted.length ? (
        <section className="mb-4" aria-label="To make">
          <h2 className="mb-1.5 text-sm font-semibold">To make</h2>
          <div className="table-card max-h-80 overflow-y-auto">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="max-sm:hidden">Why</th>
                  <th className="text-right max-sm:hidden">Needed</th>
                  <th className="text-right max-sm:hidden">Already planned</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {wanted.map((w) => {
                  const key = numbered.indexOf(w) + 1;
                  const left = still(w);
                  const hasRecipe = Boolean(recipeFor(boms.data ?? [], w.productId));
                  return (
                    <tr key={w.productId}>
                      <td className="font-semibold sm:min-w-36">
                        {w.name}
                        <span className="block text-xs font-normal text-slate-500 sm:hidden">{w.urgent ? "Due today" : `Low: ${w.why}`}</span>
                      </td>
                      <td className="min-w-36 max-sm:hidden">
                        <StatusBadge tone={w.urgent ? "error" : "warning"}>{w.urgent ? "Due today" : "Low"}</StatusBadge>
                        {w.urgent ? null : <span className="ml-1.5 text-xs text-slate-500">{w.why}</span>}
                      </td>
                      <td className="text-right font-semibold whitespace-nowrap tabular-nums max-sm:hidden">{formatQty(w.needQty, w.unit)}</td>
                      <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{w.plannedQty ? formatQty(w.plannedQty, w.unit) : "—"}</td>
                      <td className="text-right whitespace-nowrap">
                        <span className="flex justify-end gap-1">
                          {/* Something with no recipe may simply be bought in. */}
                          {boms.data && !hasRecipe && left > 0 && can("purchase") ? (
                            <Button size="sm" variant="ghost" className="max-sm:hidden" onClick={() => nav.push(buyPath([{ kind: "product", itemId: w.productId }]))}>
                              Buy
                            </Button>
                          ) : null}
                          {left > 0 ? (
                            <Button size="sm" variant="secondary" disabled={!ready} onClick={() => plan(w)}>
                              <CookingPot size={16} /> Plan {formatQty(left, w.unit)}
                              {tab === "planned" && key ? <Kbd>{key}</Kbd> : null}
                            </Button>
                          ) : (
                            <StatusBadge tone="success">Planned</StatusBadge>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <Tabs
        label="Batches"
        value={tab}
        onChange={(key) => change(key as ProductionStatus)}
        tabs={[
          { key: "planned", label: "Planned", count: planned.data?.length },
          { key: "done", label: "Made" },
          { key: "cancelled", label: "Cancelled" },
        ]}
      />

      <div className="mt-3 space-y-3">
        {tab === "done" ? (
          <div className="flex flex-wrap items-center gap-3">
            <PeriodBar period={period} group="Production" />
            {list.length ? (
              <span className="ml-auto text-sm text-slate-600 tabular-nums">
                {list.length} {list.length === 1 ? "batch" : "batches"} · cost <span className="font-semibold text-slate-900">{formatMoney(madeCost)}</span>
              </span>
            ) : null}
          </div>
        ) : null}
        {tab === "done" && period.problem ? <p className="text-sm text-status-warning-fg">{period.problem}</p> : null}

        {loading ? (
          error ? null : <Loading />
        ) : !list.length ? (
          <EmptyState
            className="panel"
            icon={tab === "planned" ? CookingPot : SearchX}
            title={tab === "planned" ? "Nothing planned" : tab === "done" ? "Nothing made in this period" : "No cancelled batches"}
            description={tab === "planned" ? "Plan a batch to see whether the materials are there." : undefined}
            action={
              tab === "planned" ? (
                <Button disabled={!ready} onClick={() => plan()}>
                  <Plus size={16} /> Plan a batch ({keyLabel("alt+a")})
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th className="max-sm:hidden">{tab === "planned" ? "Day" : tab === "done" ? "Made on" : "Was for"}</th>
                  <th>Item</th>
                  <th className={cn("text-right", tab === "done" && "max-sm:hidden")}>Planned</th>
                  {tab === "done" ? <th className="text-right">Made</th> : null}
                  {tab === "planned" ? <th className="max-sm:hidden">Materials</th> : null}
                  {tab === "cancelled" ? null : (
                    <>
                      <th className="text-right">Cost</th>
                      <th className="text-right max-sm:hidden">Per kg / pc</th>
                    </>
                  )}
                  <th className="max-md:hidden">{tab === "planned" ? "Planned by" : tab === "done" ? "Made by" : "Cancelled by"}</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody ref={body}>
                {list.map((run, i) => {
                  const look = enter(i);
                  const about = run.status === "planned" ? "≈ " : "";
                  return (
                    <tr
                      key={run.id}
                      aria-selected={i === at}
                      className={cn("cursor-pointer", look.className)}
                      style={look.style}
                      onMouseDown={() => setSelected(i)}
                      onClick={(e) => !(e.target as HTMLElement).closest("button") && setOpenId(run.id)}
                    >
                      <td className="whitespace-nowrap max-sm:hidden">
                        <span className="block">{relativeDay(run.date)}</span>
                        {run.status === "planned" && run.date < today ? <StatusBadge tone="error">Overdue</StatusBadge> : null}
                      </td>
                      <td className="sm:min-w-36">
                        <span className="block font-semibold">{run.productName}</span>
                        <span className="block text-xs text-slate-500">
                          {run.runNo}
                          <span className="sm:hidden"> · {relativeDay(run.date)}</span>
                          {run.status === "planned" && run.shortCount ? <span className="text-status-warning-fg sm:hidden"> · {run.shortCount} short</span> : null}
                        </span>
                      </td>
                      <td className={cn("text-right whitespace-nowrap tabular-nums", tab === "done" && "max-sm:hidden")}>{formatQty(run.plannedQty, run.unit)}</td>
                      {tab === "done" ? <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatQty(run.madeQty ?? 0, run.unit)}</td> : null}
                      {tab === "planned" ? (
                        <td className="whitespace-nowrap max-sm:hidden">
                          {run.shortCount ? <StatusBadge tone="warning">{run.shortCount} short</StatusBadge> : run.materialCostPaise ? <StatusBadge tone="success">In stock</StatusBadge> : <span className="text-slate-400">—</span>}
                        </td>
                      ) : null}
                      {tab === "cancelled" ? null : (
                        <>
                          <td className="text-right whitespace-nowrap tabular-nums">
                            {run.totalCostPaise ? `${about}${formatMoney(run.totalCostPaise)}` : "—"}
                            {run.status === "done" && run.shortCount ? <span className="block text-xs text-status-warning-fg">cost to come</span> : null}
                          </td>
                          <td className="text-right font-semibold whitespace-nowrap tabular-nums max-sm:hidden">
                            {run.totalCostPaise ? (
                              <>
                                {about}
                                {formatMoney(run.unitCostPaise)}
                                <span className="font-normal text-slate-500"> /{perUnit(run.unit)}</span>
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                        </>
                      )}
                      <td className="whitespace-nowrap text-slate-600 max-md:hidden">{run.doneBy ?? run.createdBy}</td>
                      <td className="text-right">
                        {run.status === "planned" ? (
                          <span className="flex justify-end gap-1">
                            <Button size="sm" variant="secondary" onClick={() => void record(run)}>
                              Made
                            </Button>
                            <Button size="sm" variant="ghost" className="max-sm:hidden" onClick={() => void cancel(run)}>
                              Cancel
                            </Button>
                          </span>
                        ) : (
                          <Button size="sm" variant="ghost" className="max-sm:hidden" onClick={() => setOpenId(run.id)}>
                            Open
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {openId ? (
        <RunDetailModal
          id={openId}
          onClose={closeDetail}
          onRecord={(run) => {
            setOpenId(null);
            setMaking(run);
          }}
          onCancel={(run) => void cancel(run)}
        />
      ) : null}
      {planning && catalogue.data && boms.data ? <PlanDialog start={planning} catalogue={catalogue.data} boms={boms.data} onClose={() => setPlanning(null)} onPlanned={() => (change("planned"), saved())} /> : null}
      {making && catalogue.data && boms.data ? (
        <MadeDialog run={making === "new" ? undefined : making} catalogue={catalogue.data} boms={boms.data} onClose={() => setMaking(null)} onSaved={saved} />
      ) : null}
    </Page>
  );
}
