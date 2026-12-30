/**
 * "Made": how much came out and what really went in. Used to finish a planned batch, and on its own for one made
 * without planning. The materials start as the plan (or the recipe), so usually only the quantity made needs a look.
 */
import { useState } from "react";
import { bestBefore, formatMoney, formatQty, ratePerUnit, shelfDays, stockUnit, todayIso, type BomRow, type Catalogue, type RunDetail } from "@hetal/core";
import { Combobox, Field, Notice, Picker, Textarea } from "@hetal/ui";
import { useApp } from "../context";
import { WorkDialog } from "./BomDialog";
import { BuyButton, CostRows, Facts, ItemLines, QtyInput, blankLine, costSum, fromCostDraft, fromDraft, itemId, listedTwice, perUnit, toCostDraft, toDraft, useEstimate, useStockItems, type DraftLine } from "./BomFields";
import { hasMouse, useSave } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";
import { productOptions, recipeFor, scaled } from "./ProductionPlan";

export function MadeDialog({ run, catalogue, boms, onClose, onSaved }: { run?: RunDetail; catalogue: Catalogue; boms: BomRow[]; onClose: () => void; onSaved: (run: RunDetail) => void }) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const stock = useStockItems();
  const [productId, setProductId] = useState<string | null>(run?.productId ?? null);
  const [madeQty, setMadeQty] = useState(run?.plannedQty ?? 0);
  const [date, setDate] = useState(todayIso());
  const product = catalogue.products.find((p) => p.id === productId);
  const unit = product ? stockUnit(product) : (run?.unit ?? "weight");

  /** The plan's own figures; for a batch without any, the recipe for the quantity made. */
  const planned = run?.inputs.length ? run : null;
  const fromRecipe = scaled(recipeFor(boms, productId), madeQty);
  // Until a line is changed by hand, the lines follow the quantity made.
  const [edited, setEdited] = useState<DraftLine[] | null>(() => (planned ? toDraft(planned.inputs.map((i) => ({ ...i, qty: i.plannedQty }))) : null));
  const [editedCosts, setEditedCosts] = useState(() => (run?.otherCosts.length ? toCostDraft(run.otherCosts) : null));
  const followed = fromRecipe.lines.length ? toDraft(fromRecipe.lines).map((l, i) => ({ ...l, key: l.item || `blank-${i}` })) : [{ ...blankLine(), key: "blank" }];
  const lines = edited ?? followed;
  const costs = editedCosts ?? toCostDraft(fromRecipe.otherCosts).map((c, i) => ({ ...c, key: `cost-${i}` }));

  const days = product ? shelfDays(product) : null;
  const [expiry, setExpiry] = useState<string | null>(null);
  const expiresOn = expiry ?? bestBefore(date, days) ?? "";
  const [notes, setNotes] = useState(run?.notes ?? "");

  const chosen = fromDraft(lines);
  const estimate = useEstimate(chosen);
  const other = costSum(costs);
  const total = estimate.materialCostPaise + other;
  const twice = listedTwice(lines);
  const nothingUsed = !chosen.some((l) => l.qty > 0);

  const submit = () =>
    void save(
      async () => {
        const body = { madeQty, date, inputs: chosen, otherCosts: fromCostDraft(costs), expiresOn: expiresOn || null, notes };
        const saved = await (run ? client.post<RunDetail>(`/api/production/${run.id}/done`, body) : client.post<RunDetail>("/api/production/made", { ...body, productId }));
        onSaved(saved);
        onClose();
      },
      `${product?.name ?? "Batch"}: ${formatQty(madeQty, unit)} added to finished stock`,
    );

  return (
    <WorkDialog
      title={run ? `Made: ${run.productName} (${run.runNo})` : "Made it now"}
      submit="Save as made"
      busy={busy}
      error={error ?? stock.error}
      disabled={!productId || madeQty <= 0 || !date || twice}
      onClose={onClose}
      onSubmit={submit}
    >
      <div className={run ? "grid gap-3 sm:grid-cols-3" : "grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_11rem_11rem]"}>
        {run ? null : (
          <Field label="Item" htmlFor="made-item" error={fields.productId}>
            <Combobox
              mode="type"
              id="made-item"
              autoFocus={hasMouse()}
              placeholder="Type the item's name"
              value={productId}
              options={productOptions(catalogue, boms, productId)}
              onChange={(id) => {
                setProductId(id);
                setEdited(null);
                setEditedCosts(null);
                setExpiry(null);
              }}
            />
          </Field>
        )}
        <Field label={run ? `Quantity made (planned ${formatQty(run.plannedQty, run.unit)})` : "Quantity made"} htmlFor="made-qty" error={fields.madeQty}>
          <QtyInput key={unit} id="made-qty" autoFocus={Boolean(run) && hasMouse()} value={madeQty} unit={unit} onChange={setMadeQty} />
        </Field>
        <Field label="Made on" htmlFor="made-date" error={fields.date}>
          <Picker id="made-date" aria-label="Made on" clearable={false} max={todayIso()} value={date} onChange={setDate} />
        </Field>
        <Field label="Best before" htmlFor="made-expiry" error={fields.expiresOn} hint={days === null ? "No shelf life set" : `Keeps ${days} days`}>
          <Picker id="made-expiry" aria-label="Best before" min={date} value={expiresOn} onChange={setExpiry} />
        </Field>
      </div>

      <ItemLines
        lines={lines}
        onChange={(next) => setEdited(next)}
        items={stock.data ?? []}
        costs={estimate.lines}
        planned={planned ? new Map(planned.inputs.map((i) => [itemId(i), i.plannedQty])) : undefined}
        exclude={productId ? `product:${productId}` : undefined}
        heading="Material used"
        quantity="Used"
      />
      {twice ? <Notice tone="warning">An item is listed twice. Keep one line for it.</Notice> : null}
      {fields.inputs ? <Notice tone="error">{fields.inputs}</Notice> : null}
      {nothingUsed && productId && madeQty > 0 ? <Notice tone="warning">No materials are listed, so none will be taken out of stock.</Notice> : null}
      {estimate.short.length ? (
        <Notice tone="warning" action={<BuyButton items={estimate.short} />}>
          More is used than stock shows for {estimate.short.map((l) => l.name).join(", ")}. It can still be saved: stock shows the shortfall until the purchase is entered, and its cost is added then.
        </Notice>
      ) : null}

      <CostRows costs={costs} onChange={(next) => setEditedCosts(next)} />

      <Facts
        className="rounded-control bg-surface-sunken px-3 py-2"
        facts={[
          ["Materials, oldest first", formatMoney(estimate.materialCostPaise)],
          ["Other costs", formatMoney(other)],
          ["Cost of the batch", formatMoney(total)],
          [`Cost per ${perUnit(unit)}`, madeQty > 0 ? formatMoney(ratePerUnit(total, madeQty, unit)) : "—"],
        ]}
      />

      <MoreDetails startOpen={Boolean(notes)}>
        <Field label="Notes" htmlFor="made-notes" optional>
          <Textarea id="made-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </MoreDetails>
    </WorkDialog>
  );
}
