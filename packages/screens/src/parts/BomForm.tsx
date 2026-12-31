/** Writing a BOM: what one batch of an item uses, or what one box uses up. */
import { useState } from "react";
import { formatMoney, formatQty, packKeyLabel, ratePerUnit, sellPerUnit, stockUnit, type BomRow, type Catalogue } from "@hetal/core";
import { Combobox, Field, Notice, Switch, Textarea } from "@hetal/ui";
import { useApp } from "../context";
import { WorkDialog } from "./BomDialog";
import { CostRows, Facts, ItemLines, QtyInput, blankLine, costSum, fromCostDraft, fromDraft, listedTwice, perUnit, toCostDraft, toDraft, useEstimate, useStockItems } from "./BomFields";
import { hasMouse, useSave } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";

export interface BomStart {
  kind: "recipe" | "packing";
  /** Set when changing a BOM. */
  bom?: BomRow;
  productId?: string | null;
  packKey?: string | null;
}

export function BomForm({
  start,
  boms,
  catalogue,
  packKeys,
  onClose,
  onSaved,
}: {
  start: BomStart;
  boms: BomRow[];
  catalogue: Catalogue;
  /** Every box that can have a packing BOM. */
  packKeys: string[];
  onClose: () => void;
  onSaved: (bom: BomRow) => void;
}) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const stock = useStockItems();
  const { bom, kind } = start;
  const [productId, setProductId] = useState<string | null>(bom?.productId ?? start.productId ?? null);
  const [packKey, setPackKey] = useState<string | null>(bom?.packKey ?? start.packKey ?? null);
  const product = catalogue.products.find((p) => p.id === productId);
  const unit = product ? stockUnit(product) : "weight";
  const [outputQty, setOutputQty] = useState(() => bom?.outputQty ?? (product && stockUnit(product) === "count" ? 1 : 1000));
  const [lines, setLines] = useState(() => (bom ? toDraft(bom.lines) : [blankLine()]));
  const [costs, setCosts] = useState(() => toCostDraft(bom?.otherCosts ?? []));
  const [notes, setNotes] = useState(bom?.notes ?? "");
  const [isActive, setActive] = useState(bom?.isActive ?? true);

  const chosen = fromDraft(lines);
  const estimate = useEstimate(chosen);
  const other = costSum(costs);
  const total = estimate.materialCostPaise + other;
  const sell = product ? sellPerUnit(product, unit) : null;
  const recipe = kind === "recipe";
  const taken = new Set(boms.map((b) => (recipe ? b.productId : b.packKey)));

  const twice = listedTwice(lines);
  const incomplete = !(recipe ? product && outputQty > 0 : packKey) || !chosen.length || chosen.some((l) => l.qty <= 0) || twice;
  const name = recipe ? product?.name : packKey ? packKeyLabel(packKey, catalogue) : "";

  const submit = () =>
    void save(
      async () => {
        const body = { kind, productId: recipe ? productId : null, packKey: recipe ? null : packKey, outputQty: recipe ? outputQty : 1, lines: chosen, otherCosts: fromCostDraft(costs), notes, isActive };
        const saved = await (bom ? client.patch<BomRow>(`/api/boms/${bom.id}`, body) : client.post<BomRow>("/api/boms", body));
        onSaved(saved);
        onClose();
      },
      bom ? "BOM saved" : "BOM added",
    );

  return (
    <WorkDialog
      title={bom ? `Edit: ${bom.name}` : recipe ? "New recipe" : "New packing BOM"}
      submit={bom ? "Save BOM" : "Add BOM"}
      busy={busy}
      error={error ?? stock.error}
      disabled={incomplete}
      onClose={onClose}
      onSubmit={submit}
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        {recipe ? (
          <>
            <Field label="Makes" htmlFor="bom-item" error={fields.productId}>
              <Combobox
                mode="type"
                id="bom-item"
                autoFocus={!productId && hasMouse()}
                disabled={Boolean(bom)}
                placeholder="Type the item's name"
                value={productId}
                options={catalogue.products.filter((p) => p.id === productId || (p.isActive && !taken.has(p.id))).map((p) => ({ value: p.id, label: p.name, code: p.code }))}
                onChange={(id) => {
                  setProductId(id);
                  const next = catalogue.products.find((p) => p.id === id);
                  // A batch of bottles is counted, a batch of sweets weighed.
                  if (next && stockUnit(next) !== unit) setOutputQty(stockUnit(next) === "count" ? 1 : 1000);
                }}
              />
            </Field>
            <Field label="One batch makes" htmlFor="bom-output" error={fields.outputQty}>
              <QtyInput key={unit} id="bom-output" autoFocus={Boolean(productId) && !bom && hasMouse()} value={outputQty} unit={unit} onChange={setOutputQty} />
            </Field>
          </>
        ) : (
          <Field label="Box" htmlFor="bom-box" error={fields.packKey} hint="One box. Taken out of stock by itself when an order or counter bill leaves.">
            <Combobox
              id="bom-box"
              autoFocus={!packKey && hasMouse()}
              disabled={Boolean(bom)}
              value={packKey}
              placeholder="Choose the box"
              options={packKeys.filter((k) => k === packKey || !taken.has(k)).map((k) => ({ value: k, label: packKeyLabel(k, catalogue) }))}
              onChange={setPackKey}
            />
          </Field>
        )}
      </div>

      <ItemLines
        lines={lines}
        onChange={setLines}
        items={stock.data ?? []}
        costs={estimate.lines}
        exclude={recipe && productId ? `product:${productId}` : undefined}
        heading={recipe ? "Material" : "Uses"}
        quantity={recipe ? "Per batch" : "Per box"}
        first={recipe ? "Raw material" : "Packaging"}
        autoFocus={!recipe && Boolean(packKey) && hasMouse()}
      />
      {twice ? <Notice tone="warning">An item is listed twice. Keep one line for it.</Notice> : null}
      {fields.lines ? <Notice tone="error">{fields.lines}</Notice> : null}

      <CostRows costs={costs} onChange={setCosts} />

      {chosen.length ? (
        <Facts
          className="rounded-control bg-surface-sunken px-3 py-2"
          facts={[
            ["Materials, oldest first", formatMoney(estimate.materialCostPaise)],
            ["Other costs", formatMoney(other)],
            [recipe ? `Cost of ${formatQty(outputQty, unit)}` : "Cost per box", formatMoney(total)],
            recipe ? [`Cost per ${perUnit(unit)}`, outputQty ? formatMoney(ratePerUnit(total, outputQty, unit)) : "—"] : null,
            recipe && sell !== null ? [`Sells at, per ${perUnit(unit)}`, formatMoney(sell)] : null,
          ]}
        />
      ) : null}
      {estimate.unpriced.length ? <Notice tone="warning">No price yet for {estimate.unpriced.map((l) => l.name).join(", ")}, so the cost is not complete. It fills in once a purchase is entered.</Notice> : null}

      <MoreDetails startOpen={Boolean(name && (notes || !isActive))} forceOpen={Boolean(fields.notes)}>
        <Field label="Notes" htmlFor="bom-notes" optional error={fields.notes}>
          <Textarea id="bom-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Switch checked={isActive} onChange={setActive} label={recipe ? "In use (new batches follow it)" : "In use (taken out of stock as orders leave)"} />
      </MoreDetails>
    </WorkDialog>
  );
}
