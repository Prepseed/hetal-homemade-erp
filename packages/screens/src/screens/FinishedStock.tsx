/**
 * What is ready to sell, live: what is on the shelf, what is set aside for orders, what is free for anyone else and
 * what has to be made. It re-reads itself as orders are booked, sold and handed over.
 */
import { useState, type CSSProperties } from "react";
import { Boxes, PackagePlus } from "lucide-react";
import { CATEGORY_LABELS, addDays, formatMoney, formatQty, todayIso, type Category, type FinishedRow, type StockAction, type StockAlerts } from "@hetal/core";
import { Button, Checkbox, Combobox, EmptyState, Link, Notice, SearchInput, SegmentedControl, StatusBadge, cn, keyLabel, useContextMenu, useShortcuts } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { codeFirst } from "../parts/itemCode";
import { plural, shortDate } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";
import { StockAlertStrip, type AlertGroup } from "../parts/StockAlertStrip";
import { LevelCell, StockEntryDialog, StockLevelDialog, type EntryRequest } from "../parts/StockDialogs";
import { StockHistory } from "../parts/StockHistory";
import { StockOpeningSheet } from "../parts/StockOpeningSheet";
import { buyPath, expiryText, makePath, useRowCursor, type StockTarget } from "../parts/stockInput";

type View = "all" | "stock" | "action" | "aside";

const toTarget = (r: FinishedRow): StockTarget => ({ kind: "product", itemId: r.productId, name: r.name, unit: r.unit, onHandQty: r.onHandQty, ratePaise: r.ratePaise, minQty: r.minQty });

/** What of today's orders the shelf can actually hold back: no more than is on it. */
const aside = (r: FinishedRow) => Math.min(r.blockedQty, Math.max(0, r.onHandQty));

/** What needs doing first: short today, then low, then whatever has stock or orders, then the rest. */
const urgency = (r: FinishedRow) => (r.toMakeQty ? 0 : r.low ? 1 : r.onHandQty || r.blockedQty || r.upcomingQty ? 2 : 3);

export function FinishedStockScreen() {
  const { client, nav } = useApp();
  const can = useCan();
  const today = todayIso();
  const soon = addDays(today, 3);
  const query = useQuery(() => client.get<FinishedRow[]>("/api/stock/finished"), [], ["stock", "orders", "catalogue"]);
  const alerts = useQuery(() => client.get<StockAlerts>("/api/stock/alerts"), [], ["stock", "orders", "catalogue"]);
  const all = query.data ?? [];

  const [view, setView] = useRemembered<View>("finished-view", "all");
  const [search, setSearch] = useRemembered<string>("finished-search", "");
  const [category, setCategory] = useRemembered<Category | "">("finished-category", "");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [entry, setEntry] = useState<EntryRequest | null>(null);
  const [history, setHistory] = useState("");
  const [levels, setLevels] = useState<StockTarget[] | null>(null);
  const [levelAt, setLevelAt] = useState("");
  /** The row whose orders are all listed. */
  const [expanded, setExpanded] = useState("");
  const [sheet, setSheet] = useState(false);
  const { openMenu, menu } = useContextMenu();

  const needsAction = (r: FinishedRow) => r.toMakeQty > 0 || r.low || Boolean(r.expiresOn && r.expiresOn <= soon);
  const words = search.trim().toLowerCase();
  const found = all
    .filter(
      (r) =>
        (!category || r.category === category) &&
        (!words || `${r.code ?? ""} ${r.name} ${r.group}`.toLowerCase().includes(words)) &&
        (view === "all" || (view === "stock" ? r.onHandQty !== 0 : view === "action" ? needsAction(r) : r.blockedQty > 0 || r.upcomingQty > 0)),
    )
    .sort((a, b) => urgency(a) - urgency(b));
  const rows = codeFirst(found, words, (r) => r.code);
  const cursor = useRowCursor(rows.map((r) => r.productId));
  const current = rows.find((r) => r.productId === cursor.id);
  const chosen = rows.filter((r) => picked.has(r.productId));
  const opened = all.find((r) => r.productId === history);
  const value = rows.reduce((sum, r) => sum + r.valuePaise, 0);
  const canMake = can("production");
  const canBuy = can("purchase");
  const categories = [...new Set(all.map((r) => r.category))];

  const act = (action: StockAction, r: FinishedRow) => setEntry({ action, target: toTarget(r) });
  const make = (r: FinishedRow) => canMake && nav.push(makePath(r.productId, r.suggestQty));
  /** Some things are bought in ready made. */
  const buy = (list: FinishedRow[]) => list.length && canBuy && nav.push(buyPath(list.map((r) => ({ kind: "product" as const, itemId: r.productId }))));
  const toBuy = chosen.length ? chosen : current ? [current] : [];
  const setLevel = () => (chosen.length ? setLevels(chosen.map(toTarget)) : current ? setLevelAt(current.productId) : undefined);
  const pick = (ids: string[], on: boolean) =>
    setPicked((before) => {
      const next = new Set(before);
      for (const id of ids) if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  useShortcuts([
    { keys: "arrowdown", label: "Next item", group: "Finished stock", disabled: !rows.length, run: () => cursor.move(1) },
    { keys: "arrowup", label: "Previous item", group: "Finished stock", disabled: !rows.length, run: () => cursor.move(-1) },
    { keys: "enter", label: "History", group: "Finished stock", bar: true, disabled: !current, run: () => current && setHistory(current.productId) },
    { keys: "m", label: "Make it", group: "Finished stock", bar: true, disabled: !current || !canMake, run: () => current && void make(current) },
    { keys: "o", label: "Opening", group: "Finished stock", bar: true, disabled: !current, run: () => current && act("opening", current) },
    { keys: "c", label: "Count", group: "Finished stock", bar: true, disabled: !current, run: () => current && act("count", current) },
    { keys: "w", label: "Wastage", group: "Finished stock", bar: true, disabled: !current, run: () => current && act("waste", current) },
    { keys: "l", label: "Warn level", group: "Finished stock", bar: true, disabled: !current, run: setLevel },
    { keys: "space", label: "Tick", group: "Finished stock", disabled: !current, run: () => current && pick([current.productId], !picked.has(current.productId)) },
    { keys: "b", label: "Buy", group: "Finished stock", disabled: !canBuy || !toBuy.length, run: () => void buy(toBuy) },
    { keys: "shift+o", label: "Stock sheet", group: "Finished stock", bar: true, disabled: !all.length, run: () => setSheet(true) },
    { keys: "/", label: "Search finished stock", group: "Finished stock", run: () => document.querySelector<HTMLInputElement>('input[aria-label="Search finished stock"]')?.focus() },
  ]);

  const byId = new Map(all.map((r) => [r.productId, r]));
  const groups: AlertGroup[] = [
    {
      key: "make",
      title: "To make today",
      items: (alerts.data?.toMake ?? []).map((t) => ({
        key: t.productId,
        name: t.name,
        detail: `${formatQty(t.qty, t.unit)} short for today's orders`,
        action: canMake ? { label: "Make it", run: () => nav.push(makePath(t.productId, t.qty)) } : undefined,
      })),
    },
    {
      key: "low",
      title: "Running low",
      items: (alerts.data?.finished ?? []).map((a) => ({
        key: a.itemId,
        name: a.name,
        detail: `${formatQty(a.haveQty, a.unit)} free · warns below ${formatQty(a.minQty, a.unit)}`,
        action: canMake
          ? { label: "Make", run: () => nav.push(makePath(a.itemId, a.suggestQty)) }
          : canBuy
            ? { label: "Buy", run: () => nav.push(buyPath([a])) }
            : undefined,
      })),
    },
    {
      key: "expiring",
      title: "Expired or expiring",
      items: (alerts.data?.expiring ?? [])
        .filter((e) => e.kind === "product")
        .map((e, i) => {
          const r = byId.get(e.itemId);
          return {
            key: `${e.itemId}-${i}`,
            name: e.name,
            detail: `${formatQty(e.qty, e.unit)} · ${expiryText(e.expiresOn, today)}`,
            action: r ? { label: "Write off", run: () => setEntry({ action: "waste", target: toTarget(r), expiresOn: e.expiresOn }) } : undefined,
          };
        }),
    },
  ];

  const allTicked = rows.length > 0 && chosen.length === rows.length;
  const nothingEntered = all.length > 0 && all.every((r) => !r.onHandQty);
  const toMake = all.filter((r) => r.toMakeQty > 0).length;

  return (
    <Page
      wide
      title="Finished stock"
      description="Ready to sell. Stock for orders due today is set aside; the rest is free."
      actions={
        <Button variant="secondary" disabled={!all.length} onClick={() => setSheet(true)}>
          <PackagePlus size={16} /> Opening stock <span className="pointer-coarse:hidden">({keyLabel("shift+o")})</span>
        </Button>
      }
    >
      {alerts.data && all.length ? <StockAlertStrip groups={groups} quiet="Nothing to make today, nothing running low or about to expire." /> : null}
      <div className="space-y-2">
        {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
        {nothingEntered ? (
          <Notice
            tone="info"
            action={
              <Button size="sm" variant="secondary" onClick={() => setSheet(true)}>
                Enter opening stock
              </Button>
            }
          >
            No finished stock is entered yet. Type what is on the shelves to start.
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <SearchInput className="w-full sm:w-64" delay={100} label="Search finished stock" placeholder="Search code or name…" value={search} onChange={setSearch} />
          <Combobox
            className="w-full sm:w-52"
            aria-label="Category"
            searchPlaceholder="Search categories…"
            value={category}
            options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))]}
            onChange={(next) => setCategory(next as Category | "")}
          />
          <SegmentedControl
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: "all", label: "All" },
              { value: "stock", label: "In stock" },
              { value: "action", label: "Needs action", count: all.filter(needsAction).length },
              { value: "aside", label: "On order" },
            ]}
          />
          <span className="ml-auto text-xs text-slate-500 tabular-nums">
            {plural(rows.length, "item")}
            {toMake ? ` · ${toMake} to make today` : ""} · stock worth <span className="font-semibold text-ink">{formatMoney(value)}</span>
          </span>
        </div>

        {chosen.length ? (
          <div className="flex flex-wrap items-center gap-2 rounded-card bg-brand-50 px-3 py-1.5 text-sm ring-1 ring-brand-200">
            <span className="font-semibold">{chosen.length} ticked</span>
            <Button size="sm" onClick={() => setLevels(chosen.map(toTarget))}>
              Set low-stock level (L)
            </Button>
            {canBuy ? (
              <Button size="sm" variant="secondary" onClick={() => buy(chosen)}>
                Buy these (B)
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
              Clear
            </Button>
          </div>
        ) : null}

        {!query.data ? (
          query.error ? null : <Loading />
        ) : !all.length ? (
          <EmptyState className="panel" icon={Boxes} title="No items yet" description="Items are added in the Catalogue." />
        ) : (
          <>
            <div className="table-card">
              <table className="table-quiet">
                <thead>
                  <tr>
                    <th className="w-8 max-sm:hidden">
                      <Checkbox
                        aria-label="Tick all"
                        checked={allTicked}
                        ref={(el) => {
                          if (el) el.indeterminate = !allTicked && chosen.length > 0;
                        }}
                        onChange={(e) => pick(rows.map((r) => r.productId), e.target.checked)}
                      />
                    </th>
                    <th className="max-sm:hidden">Code</th>
                    <th>Item</th>
                    <th className="text-right">On hand</th>
                    <th className="max-lg:hidden">Set aside</th>
                    <th className="text-right">Free to sell</th>
                    <th className="max-lg:hidden">Next 7 days</th>
                    <th className="text-right">To make</th>
                    <th className="max-sm:hidden">Warn below</th>
                    <th className="text-right max-2xl:hidden">Value</th>
                    <th className="max-sm:hidden" />
                  </tr>
                </thead>
                <tbody ref={cursor.body}>
                  {rows.map((r, i) => {
                    const listed = expanded === r.productId ? r.blockedFor : r.blockedFor.slice(0, 2);
                    return (
                      <tr
                        key={r.productId}
                        aria-selected={r.productId === cursor.id}
                        className={cn("cursor-pointer", i < 12 && "row-enter")}
                        style={i < 12 ? ({ "--i": Math.min(i, 6) } as CSSProperties) : undefined}
                        onMouseDown={() => cursor.setId(r.productId)}
                        onClick={(e) => !(e.target as HTMLElement).closest("button, input, label, a") && setHistory(r.productId)}
                        onContextMenu={(e) => {
                          cursor.setId(r.productId);
                          openMenu(e, [
                            { label: "History", keys: "Enter", run: () => setHistory(r.productId) },
                            { label: "Make it", keys: "M", disabled: !canMake, run: () => void make(r) },
                            { label: "Buy it in", keys: "B", disabled: !canBuy, run: () => void buy([r]) },
                            { label: "Opening stock", keys: "O", run: () => act("opening", r) },
                            { label: "Correct the count", keys: "C", run: () => act("count", r) },
                            { label: "Wastage", keys: "W", disabled: r.onHandQty <= 0, run: () => act("waste", r) },
                          ]);
                        }}
                      >
                        <td className="max-sm:hidden" onClick={(e) => e.stopPropagation()}>
                          <Checkbox aria-label={`Tick ${r.name}`} checked={picked.has(r.productId)} onChange={(e) => pick([r.productId], e.target.checked)} />
                        </td>
                        <td className="whitespace-nowrap text-slate-600 tabular-nums max-sm:hidden">{r.code || <span className="text-slate-300">·</span>}</td>
                        <td className="min-w-24 sm:min-w-32">
                          <button type="button" className="text-left font-semibold" onClick={() => setHistory(r.productId)}>
                            {r.name}
                          </button>
                          <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                            {r.code ? <span className="tabular-nums sm:hidden">{r.code}</span> : null}
                            <span>{r.group}</span>
                            {r.expiresOn && r.expiresOn <= soon ? <span className="font-semibold text-status-error-fg">{expiryText(r.expiresOn, today)}</span> : null}
                            {r.isActive ? null : <StatusBadge tone="neutral">Off sale</StatusBadge>}
                          </span>
                        </td>
                        <td className={cn("text-right font-semibold whitespace-nowrap tabular-nums", r.onHandQty < 0 && "text-status-error-fg", !r.onHandQty && "font-normal text-slate-400")}>
                          {formatQty(r.onHandQty, r.unit)}
                          {r.blockedQty ? <span className="block text-xs font-normal text-slate-500 lg:hidden">{formatQty(aside(r), r.unit)} set aside</span> : null}
                        </td>
                        <td className="whitespace-nowrap max-lg:hidden">
                          {r.blockedQty ? (
                            <>
                              <span className="font-semibold tabular-nums">{formatQty(aside(r), r.unit)}</span>
                              {r.blockedQty > aside(r) ? <span className="text-xs text-slate-500"> of {formatQty(r.blockedQty, r.unit)} due</span> : null}
                              {listed.map((b) => (
                                <span key={b.orderRef} className="block text-xs text-slate-500">
                                  <Link href={`/orders/${b.orderRef}`} className="font-semibold text-brand-700 hover:underline">
                                    {b.orderNo}
                                  </Link>{" "}
                                  {formatQty(b.qty, r.unit)}
                                  <span className="max-2xl:hidden"> · {b.customerName}</span>
                                  {b.requiredDate < today ? <span className="font-semibold text-status-warning-fg"> · due {shortDate(b.requiredDate)}</span> : null}
                                </span>
                              ))}
                              {r.blockedFor.length > 2 ? (
                                <button type="button" className="block text-xs font-semibold text-brand-700 hover:underline" aria-expanded={expanded === r.productId} onClick={() => setExpanded(expanded === r.productId ? "" : r.productId)}>
                                  {expanded === r.productId ? "Show fewer" : `+${r.blockedFor.length - 2} more orders`}
                                </button>
                              ) : null}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <span className={cn("block font-semibold tabular-nums", r.low && "text-status-warning-fg", !r.freeQty && !r.low && "font-normal text-slate-400")}>{formatQty(r.freeQty, r.unit)}</span>
                          {r.low ? <StatusBadge tone="warning">Low</StatusBadge> : null}
                        </td>
                        <td className="whitespace-nowrap max-lg:hidden">
                          {r.upcomingQty ? (
                            <>
                              <span className={cn("tabular-nums", r.upcomingQty > r.freeQty && "font-semibold text-status-warning-fg")}>{formatQty(r.upcomingQty, r.unit)}</span>
                              {/* A day to a line: side by side they push the row's buttons off a laptop screen. */}
                              <span className="block text-xs text-slate-500" title={r.days.map((d) => `${shortDate(d.date)}: ${formatQty(d.qty, r.unit)}`).join("\n")}>
                                {r.days.slice(0, 2).map((d) => (
                                  <span key={d.date} className="block">
                                    {shortDate(d.date)}: {formatQty(d.qty, r.unit)}
                                  </span>
                                ))}
                                {r.days.length > 2 ? <span className="block">+{plural(r.days.length - 2, "day")}</span> : null}
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                          {r.unconfirmedQty ? <span className="block text-xs text-slate-500">{formatQty(r.unconfirmedQty, r.unit)} not confirmed</span> : null}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          {r.toMakeQty ? <span className="font-semibold text-status-error-fg tabular-nums">{formatQty(r.toMakeQty, r.unit)}</span> : <span className="text-slate-400">—</span>}
                          {r.toMakeQty && canMake ? (
                            <Button size="sm" variant="ghost" className="ml-auto block sm:hidden" onClick={() => void make(r)}>
                              Make
                            </Button>
                          ) : null}
                        </td>
                        <td className="max-sm:hidden">
                          <LevelCell target={toTarget(r)} editing={levelAt === r.productId} onEdit={(on) => setLevelAt(on ? r.productId : "")} />
                        </td>
                        <td className="text-right whitespace-nowrap tabular-nums max-2xl:hidden">{r.valuePaise ? formatMoney(r.valuePaise) : "—"}</td>
                        <td className="text-right whitespace-nowrap max-sm:hidden">
                          {canMake ? (
                            <Button size="sm" variant={r.suggestQty ? "secondary" : "ghost"} title="Plan a batch (M)" onClick={() => void make(r)}>
                              Make{r.suggestQty ? <span className="max-2xl:hidden">&nbsp;{formatQty(r.suggestQty, r.unit)}</span> : null}
                            </Button>
                          ) : null}
                          <Button size="sm" variant="ghost" title="Correct the count (C)" onClick={() => act("count", r)}>
                            Count
                          </Button>
                          <Button size="sm" variant="ghost" title="Wastage (W)" disabled={r.onHandQty <= 0} onClick={() => act("waste", r)}>
                            Waste
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!rows.length ? <EmptyState variant="line" tone="neutral" title={view === "action" && !search && !category ? "Nothing needs doing." : "Nothing matches these filters."} /> : null}
            </div>
          </>
        )}
      </div>
      {menu}

      {opened ? <StockHistory target={toTarget(opened)} onClose={() => setHistory("")} onAction={(action) => act(action, opened)} /> : null}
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
          title="Opening stock: finished items"
          items={all
            .filter((r) => r.isActive)
            .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name))
            .map((r) => ({ kind: "product", itemId: r.productId, code: r.code, name: r.name, group: r.group, unit: r.unit, onHandQty: r.onHandQty }))}
          onClose={() => setSheet(false)}
          onSaved={query.reload}
        />
      ) : null}
    </Page>
  );
}
