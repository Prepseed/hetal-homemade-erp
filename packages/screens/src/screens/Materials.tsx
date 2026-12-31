/** Raw materials and packaging: what is bought to make and pack with, how much is there and what to buy. */
import { useEffect, useState, type CSSProperties } from "react";
import { PackagePlus, Plus, ShoppingBag, Wheat } from "lucide-react";
import { DISPLAY_UNIT, MATERIAL_KIND_LABELS, addDays, formatMoney, formatQty, todayIso, type Material, type MaterialKind, type MaterialList, type StockAction, type StockAlerts } from "@hetal/core";
import { Button, Checkbox, EmptyState, Notice, SearchInput, SegmentedControl, StatusBadge, Switch, Tabs, cn, keyLabel, useContextMenu, useShortcuts } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { codeFirst } from "../parts/itemCode";
import { longDate, plural } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";
import { StockAlertStrip, type AlertGroup } from "../parts/StockAlertStrip";
import { LevelCell, StockEntryDialog, StockLevelDialog, type EntryRequest } from "../parts/StockDialogs";
import { StockHistory } from "../parts/StockHistory";
import { MaterialForm, blankMaterial, materialValues, type MaterialValues } from "../parts/StockMaterialForm";
import { StockOpeningSheet } from "../parts/StockOpeningSheet";
import { buyPath, expiryText, useRowCursor, type StockTarget } from "../parts/stockInput";

const toTarget = (m: Material): StockTarget => ({ kind: "material", itemId: m.id, name: m.name, unit: m.unit, onHandQty: m.onHandQty, ratePaise: m.ratePaise, minQty: m.minQty });

/** Only what needs a word: nothing for stock that is fine. */
function LowBadge({ material: m }: { material: Material }) {
  if (m.onHandQty < 0) return <StatusBadge tone="error">Used more than entered</StatusBadge>;
  if (!m.low) return null;
  return m.onHandQty === 0 ? <StatusBadge tone="error">Out of stock</StatusBadge> : <StatusBadge tone="warning">Running low</StatusBadge>;
}

export function MaterialsScreen() {
  const { client, nav } = useApp();
  const can = useCan();
  const today = todayIso();
  const query = useQuery(() => client.get<MaterialList>("/api/materials"), [], ["stock"]);
  const alerts = useQuery(() => client.get<StockAlerts>("/api/stock/alerts"), [], ["stock", "orders"]);
  const all = query.data?.materials ?? [];

  const [tab, setTab] = useRemembered<"all" | MaterialKind>("materials-tab", "all");
  const [view, setView] = useRemembered<"all" | "low">("materials-view", "all");
  const [search, setSearch] = useRemembered<string>("materials-search", "");
  const [off, setOff] = useRemembered<"show" | "hide">("materials-off", "hide");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [form, setForm] = useState<MaterialValues | null>(null);
  const [entry, setEntry] = useState<EntryRequest | null>(null);
  const [history, setHistory] = useState<string>("");
  const [levels, setLevels] = useState<StockTarget[] | null>(null);
  /** The row whose level is being typed. */
  const [levelAt, setLevelAt] = useState("");
  const [sheet, setSheet] = useState(false);
  const { openMenu, menu } = useContextMenu();

  const words = search.trim().toLowerCase();
  const rows = codeFirst(
    all.filter((m) => (tab === "all" || m.kind === tab) && (off === "show" || m.isActive) && (view === "all" || m.low) && (!words || `${m.code ?? ""} ${m.name} ${m.supplierName} ${m.notes} ${m.hsn}`.toLowerCase().includes(words))),
    words,
    (m) => m.code,
  );
  const cursor = useRowCursor(rows.map((m) => m.id));
  const current = rows.find((m) => m.id === cursor.id);
  const chosen = rows.filter((m) => picked.has(m.id));
  const low = all.filter((m) => m.low);
  const opened = all.find((m) => m.id === history);
  const value = rows.reduce((sum, m) => sum + m.valuePaise, 0);
  const canBuy = can("purchase");

  // A link from elsewhere straight to a new material.
  useEffect(() => {
    if (new URLSearchParams(nav.search).get("new") !== "1") return;
    setForm(blankMaterial);
    nav.replace("/materials");
  }, [nav.search]);

  const addNew = () => setForm({ ...blankMaterial, ...(tab === "packaging" ? { kind: "packaging", unit: "count" } : {}) });
  const act = (action: StockAction, m: Material) => setEntry({ action, target: toTarget(m) });
  const buy = (list: Material[]) => list.length && canBuy && nav.push(buyPath(list.map((m) => ({ kind: "material" as const, itemId: m.id }))));
  /** What is ticked, else everything that is low. */
  const toBuy = chosen.length ? chosen : low;
  const setLevel = () => (chosen.length ? setLevels(chosen.map(toTarget)) : current ? setLevelAt(current.id) : undefined);
  const pick = (ids: string[], on: boolean) =>
    setPicked((before) => {
      const next = new Set(before);
      for (const id of ids) if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  useShortcuts([
    { keys: "alt+a", label: "Add material", group: "Materials", bar: true, run: addNew },
    { keys: "arrowdown", label: "Next material", group: "Materials", disabled: !rows.length, run: () => cursor.move(1) },
    { keys: "arrowup", label: "Previous material", group: "Materials", disabled: !rows.length, run: () => cursor.move(-1) },
    { keys: "enter", label: "History", group: "Materials", bar: true, disabled: !current, run: () => current && setHistory(current.id) },
    { keys: "o", label: "Opening", group: "Materials", bar: true, disabled: !current, run: () => current && act("opening", current) },
    { keys: "c", label: "Count", group: "Materials", bar: true, disabled: !current, run: () => current && act("count", current) },
    { keys: "w", label: "Wastage", group: "Materials", bar: true, disabled: !current, run: () => current && act("waste", current) },
    { keys: "e", label: "Edit", group: "Materials", bar: true, disabled: !current, run: () => current && setForm(materialValues(current)) },
    { keys: "l", label: "Warn level", group: "Materials", bar: true, disabled: !current, run: setLevel },
    { keys: "space", label: "Tick", group: "Materials", disabled: !current, run: () => current && pick([current.id], !picked.has(current.id)) },
    { keys: "b", label: "Buy", group: "Materials", bar: true, disabled: !canBuy || !toBuy.length, run: () => void buy(toBuy) },
    { keys: "shift+o", label: "Stock sheet", group: "Materials", bar: true, disabled: !all.length, run: () => setSheet(true) },
    { keys: "/", label: "Search materials", group: "Materials", run: () => document.querySelector<HTMLInputElement>('input[aria-label="Search materials"]')?.focus() },
  ]);

  const add = (
    <Button onClick={addNew}>
      <Plus size={16} /> Add material <span className="pointer-coarse:hidden">({keyLabel("alt+a")})</span>
    </Button>
  );

  const byId = new Map(all.map((m) => [m.id, m]));
  const groups: AlertGroup[] = [
    {
      key: "low",
      title: "Running low",
      items: (alerts.data?.materials ?? []).map((a) => ({
        key: a.itemId,
        name: a.name,
        detail: `${formatQty(a.haveQty, a.unit)} left${a.minQty ? ` · warns below ${formatQty(a.minQty, a.unit)}` : ""}`,
        action: canBuy ? { label: "Buy", run: () => nav.push(buyPath([a])) } : undefined,
      })),
      action: canBuy && (alerts.data?.materials.length ?? 0) > 1 ? { label: "Buy all", run: () => nav.push(buyPath(alerts.data!.materials)) } : undefined,
    },
    {
      key: "expiring",
      title: "Expired or expiring",
      items: (alerts.data?.expiring ?? [])
        .filter((e) => e.kind === "material")
        .map((e, i) => {
          const m = byId.get(e.itemId);
          return {
            key: `${e.itemId}-${i}`,
            name: e.name,
            detail: `${formatQty(e.qty, e.unit)} · ${expiryText(e.expiresOn, today)}`,
            action: m ? { label: "Write off", run: () => setEntry({ action: "waste", target: toTarget(m), expiresOn: e.expiresOn }) } : undefined,
          };
        }),
    },
  ];

  const allTicked = rows.length > 0 && chosen.length === rows.length;
  const count = (kind: MaterialKind) => all.filter((m) => m.kind === kind && (off === "show" || m.isActive)).length;

  return (
    <Page
      wide
      title="Materials"
      description="Raw materials and packaging. The oldest stock is used first."
      actions={
        <>
          <Button variant="secondary" disabled={!all.length} onClick={() => setSheet(true)}>
            <PackagePlus size={16} /> Opening stock <span className="pointer-coarse:hidden">({keyLabel("shift+o")})</span>
          </Button>
          {add}
        </>
      }
    >
      {alerts.data && all.length ? <StockAlertStrip groups={groups} quiet="Nothing is running low or about to expire." /> : null}
      <Tabs
        label="Materials"
        value={tab}
        onChange={(key) => setTab(key as "all" | MaterialKind)}
        tabs={[
          { key: "all", label: "All", count: count("raw") + count("packaging") },
          { key: "raw", label: "Raw materials", count: count("raw") },
          { key: "packaging", label: "Packaging", count: count("packaging") },
        ]}
      />
      <div className="mt-3 space-y-2">
        {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
        {all.length && all.every((m) => !m.onHandQty) ? (
          <Notice
            tone="info"
            action={
              <Button size="sm" variant="secondary" onClick={() => setSheet(true)}>
                Enter opening stock
              </Button>
            }
          >
            No stock is entered yet. Type what is on the shelves to start.
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <SearchInput className="w-full sm:w-64" delay={100} label="Search materials" placeholder="Code, name or supplier…" value={search} onChange={setSearch} />
          <SegmentedControl
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: "all", label: "All" },
              { value: "low", label: "Running low", count: low.length },
            ]}
          />
          <Switch size="sm" label="Show switched off" checked={off === "show"} onChange={(next) => setOff(next ? "show" : "hide")} />
          <span className="ml-auto text-xs text-slate-500 tabular-nums">
            {plural(rows.length, "material")} · stock worth <span className="font-semibold text-ink">{formatMoney(value)}</span>
          </span>
        </div>

        {chosen.length ? (
          <div className="flex flex-wrap items-center gap-2 rounded-card bg-brand-50 px-3 py-1.5 text-sm ring-1 ring-brand-200">
            <span className="font-semibold">{chosen.length} ticked</span>
            {canBuy ? (
              <Button size="sm" onClick={() => buy(chosen)}>
                <ShoppingBag size={14} /> Buy these (B)
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => setLevels(chosen.map(toTarget))}>
              Set low-stock level (L)
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
              Clear
            </Button>
          </div>
        ) : null}

        {!query.data ? (
          query.error ? null : <Loading />
        ) : !all.length ? (
          <EmptyState className="panel" icon={Wheat} title="No materials yet" description="Add what you buy to make and pack with: cashew, sugar, mava, boxes, ribbon." action={add} />
        ) : (
          <>
            <div className="table-card">
              <table className="table-quiet">
                <thead>
                  <tr>
                    <th className="w-8">
                      <Checkbox
                        aria-label="Tick all"
                        checked={allTicked}
                        ref={(el) => {
                          if (el) el.indeterminate = !allTicked && chosen.length > 0;
                        }}
                        onChange={(e) => pick(rows.map((m) => m.id), e.target.checked)}
                      />
                    </th>
                    <th className="max-sm:hidden">Code</th>
                    <th>Material</th>
                    <th className="text-right">In stock</th>
                    <th>Warn below</th>
                    <th className="text-right max-xl:hidden">Usually buy</th>
                    <th className="text-right max-md:hidden">Oldest rate</th>
                    <th className="text-right max-sm:hidden">Value</th>
                    <th className="max-lg:hidden">Batches</th>
                    <th className="max-xl:hidden">Supplier</th>
                    <th className="max-2xl:hidden">HSN · GST</th>
                    <th className="max-sm:hidden" />
                  </tr>
                </thead>
                <tbody ref={cursor.body}>
                  {rows.map((m, i) => (
                    <tr
                      key={m.id}
                      aria-selected={m.id === cursor.id}
                      className={cn("cursor-pointer", i < 12 && "row-enter")}
                      style={i < 12 ? ({ "--i": Math.min(i, 6) } as CSSProperties) : undefined}
                      onMouseDown={() => cursor.setId(m.id)}
                      onClick={(e) => !(e.target as HTMLElement).closest("button, input, label, a") && setHistory(m.id)}
                      onContextMenu={(e) => {
                        cursor.setId(m.id);
                        openMenu(e, [
                          { label: "History", keys: "Enter", run: () => setHistory(m.id) },
                          { label: "Opening stock", keys: "O", run: () => act("opening", m) },
                          { label: "Correct the count", keys: "C", run: () => act("count", m) },
                          { label: "Wastage", keys: "W", disabled: m.onHandQty <= 0, run: () => act("waste", m) },
                          { label: "Buy", keys: "B", disabled: !canBuy, run: () => void buy([m]) },
                          { label: "Edit", keys: "E", run: () => setForm(materialValues(m)) },
                        ]);
                      }}
                    >
                      <td onClick={(e) => e.stopPropagation()}>
                        <Checkbox aria-label={`Tick ${m.name}`} checked={picked.has(m.id)} onChange={(e) => pick([m.id], e.target.checked)} />
                      </td>
                      <td className="whitespace-nowrap text-slate-600 tabular-nums max-sm:hidden">{m.code || <span className="text-slate-300">·</span>}</td>
                      <td className="min-w-36">
                        <button type="button" className="text-left font-semibold" onClick={() => setHistory(m.id)}>
                          {m.name}
                        </button>
                        <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                          {m.code ? <span className="tabular-nums sm:hidden">{m.code}</span> : null}
                          {tab === "all" ? <span>{MATERIAL_KIND_LABELS[m.kind]}</span> : null}
                          {m.notes ? <span className="line-clamp-1 max-w-48">{m.notes}</span> : null}
                          {m.isActive ? null : <StatusBadge tone="neutral">Off</StatusBadge>}
                        </span>
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <span className={cn("block font-semibold tabular-nums", m.low && "text-status-warning-fg", m.onHandQty < 0 && "text-status-error-fg")}>{formatQty(m.onHandQty, m.unit)}</span>
                        <LowBadge material={m} />
                      </td>
                      <td>
                        <LevelCell target={toTarget(m)} editing={levelAt === m.id} onEdit={(on) => setLevelAt(on ? m.id : "")} />
                      </td>
                      <td className="text-right whitespace-nowrap text-slate-600 tabular-nums max-xl:hidden">{m.reorderQty ? formatQty(m.reorderQty, m.unit) : "—"}</td>
                      <td className="text-right whitespace-nowrap tabular-nums max-md:hidden">
                        {m.ratePaise ? (
                          <>
                            {formatMoney(m.ratePaise)}
                            <span className="text-xs text-slate-500">/{m.unit === "count" ? "pc" : DISPLAY_UNIT[m.unit]}</span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{m.valuePaise ? formatMoney(m.valuePaise) : "—"}</td>
                      <td
                        className="whitespace-nowrap max-lg:hidden"
                        title={m.batches.map((b) => `${formatQty(b.qty, m.unit)} at ${formatMoney(b.ratePaise)}, came ${longDate(b.receivedAt.slice(0, 10))}${b.expiresOn ? `, ${expiryText(b.expiresOn, today).toLowerCase()}` : ""}`).join("\n")}
                      >
                        {m.batches.length ? plural(m.batches.length, "batch", "batches") : <span className="text-slate-400">—</span>}
                        {m.expiresOn ? (
                          <span className={cn("block text-xs", m.expiresOn <= addDays(today, 3) ? "font-semibold text-status-error-fg" : "text-slate-500")}>{expiryText(m.expiresOn, today)}</span>
                        ) : null}
                      </td>
                      <td className="max-w-40 min-w-28 text-slate-600 max-xl:hidden">
                        <span className="line-clamp-1" title={m.supplierName}>
                          {m.supplierName || "—"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-slate-600 max-2xl:hidden">
                        {m.hsn || "—"} · {m.gstRate}%
                      </td>
                      <td className="text-right whitespace-nowrap max-sm:hidden">
                        {m.low && canBuy ? (
                          <Button size="sm" variant="secondary" onClick={() => void buy([m])}>
                            Buy
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" title="Correct the count (C)" onClick={() => act("count", m)}>
                          Count
                        </Button>
                        <Button size="sm" variant="ghost" title="Wastage (W)" disabled={m.onHandQty <= 0} onClick={() => act("waste", m)}>
                          Waste
                        </Button>
                        <Button size="sm" variant="ghost" title="Edit details (E)" onClick={() => setForm(materialValues(m))}>
                          Edit
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length ? <EmptyState variant="line" tone="neutral" title={view === "low" && !low.length ? "Nothing is running low." : "Nothing matches these filters."} /> : null}
            </div>
          </>
        )}
      </div>
      {menu}

      {/* Opened under the dialogs below, which may be asked for from inside it. */}
      {opened ? (
        <StockHistory
          target={toTarget(opened)}
          onClose={() => setHistory("")}
          onAction={(action) => act(action, opened)}
          onEdit={() => {
            setHistory("");
            setForm(materialValues(opened));
          }}
        />
      ) : null}
      {form ? <MaterialForm material={form} suppliers={query.data?.suppliers ?? []} onClose={() => setForm(null)} onSaved={query.reload} /> : null}
      {entry ? <StockEntryDialog {...entry} onClose={() => setEntry(null)} onDone={query.reload} /> : null}
      {levels ? (
        <StockLevelDialog
          targets={levels}
          onClose={() => setLevels(null)}
          onDone={() => {
            setPicked(new Set());
            query.reload();
          }}
        />
      ) : null}
      {sheet ? (
        <StockOpeningSheet
          title="Opening stock: materials"
          items={all.filter((m) => m.isActive).map((m) => ({ kind: "material", itemId: m.id, code: m.code, name: m.name, group: MATERIAL_KIND_LABELS[m.kind], unit: m.unit, onHandQty: m.onHandQty }))}
          onClose={() => setSheet(false)}
          onSaved={query.reload}
        />
      ) : null}
    </Page>
  );
}
