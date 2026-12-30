/** One BOM: what it costs now, and what any quantity of it would need. */
import { useState, type KeyboardEvent } from "react";
import { CookingPot, Pencil } from "lucide-react";
import { formatMoney, formatQty, ratePerUnit, scaleBomCosts, scaleBomQty, type BomDetail, type BomRow } from "@hetal/core";
import { Button, Field, Modal, Notice, Skeleton, StatusBadge, keyLabel } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { BuyButton, Facts, QtyInput, itemId, perUnit, useEstimate } from "./BomFields";
import { hasMouse } from "./FormDialog";
import { AuditList } from "./History";
import { LoadError } from "./shared";

/** What is left of the selling price (without its GST) after the cost; null while either is not known. */
export function marginOf(bom: BomRow): { paise: number; percent: number } | null {
  if (bom.netSellPaise === null || !bom.netSellPaise || !bom.totalCostPaise || bom.lines.some((l) => l.unpriced)) return null;
  const paise = bom.netSellPaise - bom.unitCostPaise;
  return { paise, percent: Math.round((paise * 100) / bom.netSellPaise) };
}

export const planPath = (productId: string, qty: number) => `/production?new=1&product=${productId}&qty=${qty}`;

export function BomDetailModal({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (bom: BomRow) => void }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<BomDetail>(`/api/boms/${id}`), [id], ["production", "stock", "catalogue"]);
  const bom = query.data;
  return (
    <Modal open onClose={onClose} size="xl" title={bom ? `${bom.name}${bom.kind === "recipe" ? "" : " (packing)"}` : "BOM"}>
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {bom ? <Body bom={bom} onEdit={onEdit} /> : query.error ? null : <Skeleton className="h-48 w-full" />}
    </Modal>
  );
}

function Body({ bom, onEdit }: { bom: BomDetail; onEdit: (bom: BomRow) => void }) {
  const { nav } = useApp();
  const recipe = bom.kind === "recipe";
  const [wanted, setWanted] = useState(bom.outputQty);
  const scaled = bom.lines.map((l) => ({ ...l, qty: scaleBomQty(l.qty, wanted, bom.outputQty, l.unit) }));
  const costs = scaleBomCosts(bom.otherCosts, wanted, bom.outputQty);
  const estimate = useEstimate(scaled);
  const other = costs.reduce((sum, c) => sum + c.amountPaise, 0);
  const total = estimate.materialCostPaise + other;
  const margin = marginOf(bom);
  const per = perUnit(bom.unit);
  const plan = () => recipe && bom.productId && wanted > 0 && nav.push(planPath(bom.productId, wanted));

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey && e.code === "KeyE") {
      e.preventDefault();
      onEdit(bom);
    }
  };

  return (
    <div className="space-y-4" onKeyDown={keys}>
      {!bom.isActive ? <Notice tone="warning">Switched off: {recipe ? "new batches do not follow it." : "nothing is taken out of stock for this box."}</Notice> : null}
      <Facts
        facts={[
          recipe ? ["One batch makes", formatQty(bom.outputQty, bom.unit)] : null,
          [recipe ? "Cost of a batch" : "Cost per box", formatMoney(bom.totalCostPaise)],
          recipe ? [`Cost per ${per}`, formatMoney(bom.unitCostPaise)] : null,
          recipe ? [`Sells at, per ${per}`, bom.sellPaise === null ? "—" : formatMoney(bom.sellPaise)] : null,
          recipe
            ? [
                "Margin, without GST",
                margin ? (
                  <span key="m" className={margin.paise < 0 ? "text-status-error-fg" : "text-status-success-fg"}>
                    {formatMoney(margin.paise)} ({margin.percent}%)
                  </span>
                ) : (
                  "—"
                ),
              ]
            : null,
        ]}
      />

      <section className="space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <Field label={recipe ? "What is needed for" : "What is needed for this many boxes"} htmlFor="bom-scale" className="w-48">
            <QtyInput
              id="bom-scale"
              autoFocus={hasMouse()}
              value={wanted}
              unit={bom.unit}
              onChange={setWanted}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  plan();
                }
              }}
            />
          </Field>
          <span className="flex-1" />
          <BuyButton items={estimate.short} />
          <Button size="sm" variant="secondary" onClick={() => onEdit(bom)}>
            <Pencil size={16} /> Edit ({keyLabel("alt+e")})
          </Button>
          {recipe ? (
            <Button size="sm" disabled={wanted <= 0} onClick={plan}>
              <CookingPot size={16} /> Plan this batch (Enter)
            </Button>
          ) : null}
        </div>
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Material</th>
                <th className="text-right">Needed</th>
                <th className="text-right">In stock</th>
                <th className="text-right">Short</th>
                <th className="text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {scaled.map((line) => {
                const now = estimate.lines.get(itemId(line));
                const short = now?.shortQty ?? 0;
                return (
                  <tr key={itemId(line)}>
                    <td className="font-medium">{line.name}</td>
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatQty(line.qty, line.unit)}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">{formatQty(now?.onHandQty ?? line.onHandQty, line.unit)}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">{short > 0 ? <StatusBadge tone="warning">{formatQty(short, line.unit)}</StatusBadge> : <span className="text-slate-300">·</span>}</td>
                    <td className="text-right whitespace-nowrap tabular-nums">{!now ? "…" : now.unpriced ? <span className="text-xs text-status-warning-fg">no price yet</span> : formatMoney(now.costPaise)}</td>
                  </tr>
                );
              })}
              {costs.map((c) => (
                <tr key={c.label}>
                  <td colSpan={4} className="text-slate-600">
                    {c.label}
                  </td>
                  <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(c.amountPaise)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={4} className="font-semibold">
                  Total{recipe && wanted > 0 ? `, ${formatMoney(ratePerUnit(total, wanted, bom.unit))} per ${per}` : ""}
                </td>
                <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">Priced from the oldest stock first. What is not in stock is priced at the last rate paid.</p>
      </section>

      {bom.notes ? (
        <section>
          <h3 className="mb-1 text-sm font-semibold">Notes</h3>
          <p className="text-sm whitespace-pre-wrap">{bom.notes}</p>
        </section>
      ) : null}
      <section>
        <h3 className="mb-2 text-sm font-semibold">History</h3>
        <AuditList entries={bom.history} />
      </section>
    </div>
  );
}
