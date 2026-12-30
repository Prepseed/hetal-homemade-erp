/** What is running low and needs buying, grouped by who it is usually bought from. Tick and start a purchase. */
import { useState } from "react";
import { CircleCheck, ShoppingCart } from "lucide-react";
import { perUnit, amountFor, formatMoney, formatQty, type ItemKey, type PurchaseItem, type PurchaseOptions, type StockAlert, type StockAlerts } from "@hetal/core";
import { Button, Checkbox, EmptyState, cn, useShortcuts } from "@hetal/ui";
import { useApp, useCan } from "../context";
import { Section } from "./Insights";
import { KeyHint } from "./purchaseShared";

export const itemKey = (i: ItemKey) => `${i.kind}:${i.itemId}`;

export interface LowRow {
  key: string;
  alert: StockAlert;
  item: PurchaseItem | undefined;
  /** What is still worth ordering, after what is already on the way. */
  buyQty: number;
  /** What is on the way brings it back above its level. */
  covered: boolean;
  supplierName: string;
}

/** Raw materials and packaging below their level. */
export function lowRows(alerts: StockAlerts, options: PurchaseOptions): LowRow[] {
  const items = new Map(options.items.map((i) => [itemKey(i), i]));
  const suppliers = new Map(options.suppliers.filter((s) => s.isActive).map((s) => [s.id, s.name]));
  return alerts.materials
    .map((alert) => {
      const item = items.get(itemKey(alert));
      const onOrder = item?.onOrderQty ?? 0;
      return {
        key: itemKey(alert),
        alert,
        item,
        buyQty: Math.max(0, alert.suggestQty - onOrder),
        covered: onOrder > 0 && alert.haveQty + onOrder >= alert.minQty,
        supplierName: (item?.supplierId && suppliers.get(item.supplierId)) || "",
      };
    })
    .sort((a, b) => (a.supplierName || "￿").localeCompare(b.supplierName || "￿") || a.alert.name.localeCompare(b.alert.name));
}

export const buyPath = (keys: string[]) => `/purchases?new=1&items=${keys.join(",")}`;

export function ToBuyTab({ rows, finished }: { rows: LowRow[]; finished: StockAlert[] }) {
  const { nav } = useApp();
  const can = useCan();
  /** Only what was ticked or unticked by hand: the rest follows what is low as it changes. */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const ticked = (r: LowRow) => chosen[r.key] ?? !r.covered;
  const picked = rows.filter(ticked);
  const all = rows.length > 0 && picked.length === rows.length;
  const markAll = (on: boolean) => setChosen(Object.fromEntries(rows.map((r) => [r.key, on])));
  const start = () => picked.length && nav.push(buyPath(picked.map((r) => r.key)));
  const cost = (r: LowRow) => (r.item ? amountFor(r.buyQty || r.alert.suggestQty, r.item.ratePaise, r.item.unit) : 0);

  useShortcuts([
    { keys: "a", label: all ? "Select none" : "Select all", group: "To buy", bar: true, disabled: !rows.length, run: () => markAll(!all) },
    { keys: "ctrl+enter", label: "Start purchase", group: "To buy", bar: true, disabled: !picked.length, run: start },
  ]);

  return (
    <div className="space-y-3">
      {rows.length ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-slate-600">
              {picked.length} of {rows.length} ticked · about {formatMoney(picked.reduce((sum, r) => sum + cost(r), 0))} before GST
            </p>
            <Button className="w-full sm:ml-auto sm:w-auto" disabled={!picked.length} onClick={start}>
              <ShoppingCart size={16} /> Start purchase <KeyHint keys="ctrl+enter" />
            </Button>
          </div>
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th className="w-10">
                    <Checkbox
                      aria-label="Select all"
                      checked={all}
                      ref={(el) => {
                        if (el) el.indeterminate = !all && picked.length > 0;
                      }}
                      onChange={(e) => markAll(e.target.checked)}
                    />
                  </th>
                  <th>Item</th>
                  <th className="max-sm:hidden">Usual supplier</th>
                  <th className="text-right">In stock</th>
                  <th className="text-right max-md:hidden">Level</th>
                  <th className="text-right max-sm:hidden">On order</th>
                  <th className="text-right">To buy</th>
                  <th className="text-right max-lg:hidden">Last rate</th>
                  <th className="text-right max-lg:hidden">About</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.key}
                    aria-selected={ticked(r)}
                    className="cursor-pointer"
                    onClick={(e) => !(e.target as HTMLElement).closest("a, input, label") && setChosen((c) => ({ ...c, [r.key]: !ticked(r) }))}
                  >
                    <td>
                      <Checkbox aria-label={`Buy ${r.alert.name}`} checked={ticked(r)} onChange={(e) => setChosen((c) => ({ ...c, [r.key]: e.target.checked }))} />
                    </td>
                    <td className="sm:min-w-36">
                      <span className="font-semibold">{r.alert.name}</span>
                      <span className="block text-xs text-slate-500">
                        {r.alert.group}
                        {r.supplierName ? <span className="sm:hidden"> · {r.supplierName}</span> : null}
                      </span>
                    </td>
                    <td className="min-w-28 max-sm:hidden">{r.supplierName || <span className="text-slate-400">Not set</span>}</td>
                    <td className={cn("text-right font-semibold whitespace-nowrap tabular-nums", r.alert.haveQty <= 0 ? "text-status-error-fg" : "text-status-warning-fg")}>{formatQty(r.alert.haveQty, r.alert.unit)}</td>
                    <td className="text-right whitespace-nowrap text-slate-600 tabular-nums max-md:hidden">{formatQty(r.alert.minQty, r.alert.unit)}</td>
                    <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{r.item?.onOrderQty ? formatQty(r.item.onOrderQty, r.alert.unit) : <span className="text-slate-400">—</span>}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">{r.covered ? <span className="text-slate-500">On the way</span> : formatQty(r.buyQty || r.alert.suggestQty, r.alert.unit)}</td>
                    <td className="text-right whitespace-nowrap text-slate-600 tabular-nums max-lg:hidden">{r.item?.ratePaise ? `${formatMoney(r.item.ratePaise)}/${perUnit(r.alert.unit)}` : "—"}</td>
                    {/* No cost against something already on the way, unless it is ticked to be bought again. */}
                    <td className="text-right whitespace-nowrap tabular-nums max-lg:hidden">{cost(r) && (ticked(r) || !r.covered) ? formatMoney(cost(r)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <EmptyState className="panel" icon={CircleCheck} title="No material or packaging is running low" description="Items appear here when stock falls below the level set for them in Materials." />
      )}

      {finished.length ? (
        <Section title="Finished goods running low" description="Make them, or buy them in.">
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="max-md:hidden">Category</th>
                  <th className="text-right">Free to sell</th>
                  <th className="text-right">Level</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {finished.map((a) => (
                  <tr key={a.itemId}>
                    <td className="min-w-36 font-semibold">{a.name}</td>
                    <td className="text-slate-600 max-md:hidden">{a.group}</td>
                    <td className="text-right whitespace-nowrap text-status-warning-fg tabular-nums">{formatQty(a.haveQty, a.unit)}</td>
                    <td className="text-right whitespace-nowrap text-slate-600 tabular-nums">{formatQty(a.minQty, a.unit)}</td>
                    <td className="text-right whitespace-nowrap">
                      <span className="inline-flex gap-1">
                        {can("production") ? (
                          <Button size="sm" variant="secondary" onClick={() => nav.push(`/production?new=1&product=${a.itemId}&qty=${a.suggestQty}`)}>
                            Make
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" onClick={() => nav.push(buyPath([itemKey(a)]))}>
                          Buy in
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}
    </div>
  );
}
