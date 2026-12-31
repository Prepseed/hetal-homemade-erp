/** Planning a batch: what, how much, which day, and whether the materials are there. */
import { useState } from "react";
import { formatMoney, formatQty, ratePerUnit, scaleBomCosts, scaleBomQty, stockUnit, todayIso, type BomRow, type Catalogue, type RunDetail } from "@hetal/core";
import { Button, Combobox, Field, Notice, Picker, StatusBadge, Textarea } from "@hetal/ui";
import { useApp } from "../context";
import { WorkDialog } from "./BomDialog";
import { BuyButton, QtyInput, itemId, perUnit, useEstimate } from "./BomFields";
import { hasMouse, useSave } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";

export interface PlanStart {
  /** A product's id, or its `ref`. */
  productId?: string;
  qty?: number;
}

/** Items with a recipe come first: they are what is usually planned. */
export function productOptions(catalogue: Catalogue, boms: BomRow[], chosen: string | null) {
  const made = new Set(boms.filter((b) => b.kind === "recipe" && b.isActive).map((b) => b.productId));
  return catalogue.products
    .filter((p) => p.isActive || p.id === chosen)
    .sort((a, z) => Number(made.has(z.id)) - Number(made.has(a.id)) || a.name.localeCompare(z.name))
    .map((p) => ({ value: p.id, label: p.name, code: p.code, hint: made.has(p.id) ? "Has recipe" : undefined }));
}

export const recipeFor = (boms: BomRow[], productId: string | null | undefined) => boms.find((b) => b.kind === "recipe" && b.isActive && b.productId === productId);

/** A recipe stretched to the quantity wanted. */
export const scaled = (recipe: BomRow | undefined, qty: number) => ({
  lines: recipe?.lines.map((l) => ({ kind: l.kind, itemId: l.itemId, name: l.name, unit: l.unit, qty: scaleBomQty(l.qty, qty, recipe.outputQty, l.unit), onHandQty: l.onHandQty })) ?? [],
  otherCosts: recipe ? scaleBomCosts(recipe.otherCosts, qty, recipe.outputQty) : [],
});

export function PlanDialog({ start, catalogue, boms, onClose, onPlanned }: { start: PlanStart; catalogue: Catalogue; boms: BomRow[]; onClose: () => void; onPlanned: (run: RunDetail) => void }) {
  const { client, nav } = useApp();
  const { save, busy, error, fields } = useSave();
  const asked = catalogue.products.find((p) => p.id === start.productId || p.ref === start.productId);
  const [productId, setProductId] = useState<string | null>(asked?.id ?? null);
  const [qty, setQty] = useState(start.qty || recipeFor(boms, asked?.id)?.outputQty || 0);
  const [date, setDate] = useState(todayIso());
  const [notes, setNotes] = useState("");

  const product = catalogue.products.find((p) => p.id === productId);
  const unit = product ? stockUnit(product) : "weight";
  const recipe = recipeFor(boms, productId);
  const { lines, otherCosts } = scaled(recipe, qty);
  const estimate = useEstimate(lines, { date, skip: !date });
  const total = estimate.materialCostPaise + otherCosts.reduce((sum, c) => sum + c.amountPaise, 0);
  // Opened with everything already chosen: Enter alone plans it.
  const ready = Boolean(asked && (start.qty ?? 0) > 0);

  const submit = () =>
    void save(
      async () => {
        const run = await client.post<RunDetail>("/api/production", { productId, qty, date, notes });
        onPlanned(run);
        onClose();
      },
      `Batch planned: ${product?.name ?? ""}, ${formatQty(qty, unit)}`,
    );

  return (
    <WorkDialog title="Plan a batch" submit="Plan batch" size="lg" focusSubmit={ready} busy={busy} error={error} disabled={!product || qty <= 0 || !date} onClose={onClose} onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_12rem]">
        <Field label="Item" htmlFor="plan-item" error={fields.productId}>
          <Combobox
            mode="type"
            id="plan-item"
            autoFocus={!product && hasMouse()}
            placeholder="Type the item's name"
            value={productId}
            options={productOptions(catalogue, boms, productId)}
            onChange={(id) => {
              setProductId(id);
              setQty(recipeFor(boms, id)?.outputQty ?? 0);
            }}
          />
        </Field>
        <Field label="Quantity" htmlFor="plan-qty" error={fields.qty}>
          <QtyInput key={unit} id="plan-qty" autoFocus={Boolean(product) && !ready && hasMouse()} value={qty} unit={unit} onChange={setQty} />
        </Field>
        <Field label="On" htmlFor="plan-date" error={fields.date}>
          <Picker id="plan-date" aria-label="Day to make it" clearable={false} min={todayIso()} value={date} onChange={setDate} />
        </Field>
      </div>

      {product && !recipe ? (
        <Notice
          tone="info"
          action={
            <Button type="button" size="sm" variant="secondary" onClick={() => nav.push(`/boms?new=1&product=${product.id}`)}>
              Add recipe
            </Button>
          }
        >
          {product.name} has no recipe, so the materials are entered when it is made.
        </Notice>
      ) : null}

      {lines.length && qty > 0 ? (
        <>
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Material</th>
                  <th className="text-right">Needed</th>
                  <th className="text-right">In stock</th>
                  <th className="text-right">Short</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const now = estimate.lines.get(itemId(line));
                  return (
                    <tr key={itemId(line)}>
                      <td className="font-medium">{line.name}</td>
                      <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatQty(line.qty, line.unit)}</td>
                      <td className="text-right whitespace-nowrap tabular-nums">
                        {formatQty(now?.onHandQty ?? line.onHandQty, line.unit)}
                        {now?.otherPlannedQty ? <span className="block text-xs text-slate-500">{formatQty(now.otherPlannedQty, line.unit)} for batches ahead</span> : null}
                      </td>
                      <td className="text-right whitespace-nowrap">{now && now.shortQty > 0 ? <StatusBadge tone="warning">{formatQty(now.shortQty, line.unit)}</StatusBadge> : <span className="text-slate-300">·</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-slate-600">
              About <span className="font-semibold text-slate-900">{formatMoney(total)}</span> ({formatMoney(ratePerUnit(total, qty, unit))} per {perUnit(unit)})
            </p>
            <span className="flex-1" />
            <BuyButton items={estimate.short} />
          </div>
        </>
      ) : null}

      <MoreDetails>
        <Field label="Notes" htmlFor="plan-notes" optional>
          <Textarea id="plan-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </MoreDetails>
    </WorkDialog>
  );
}
