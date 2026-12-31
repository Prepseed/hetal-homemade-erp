/** A special box, or a mixed one, made up at the counter. Enter goes field by field; the last one adds it to the bill. */
import { useState } from "react";
import { MIXED_PACKS, boxRows, formatMoney, isSweet, mixedVarietyCounts, packLabel, priceForPack, priceLines, validateLines, type Catalogue, type OrderLine, type PackGrams, type Variety } from "@hetal/core";
import { Button, Checkbox, Combobox, Field, Input, Modal, SegmentedControl, enterAdvance } from "@hetal/ui";
import { MoreDetails } from "./MoreDetails";
import { Warning } from "./shared";
import { counterLine } from "./counterState";

const blank = (n: number, from: Variety[] = []): Variety[] => Array.from({ length: n }, (_, i) => from[i] ?? { productId: "", pieces: null });

export function BoxDialog({
  kind,
  boxTypeId,
  initial,
  catalogue,
  onDone,
  onClose,
}: {
  kind: "special" | "mixed";
  boxTypeId: string | null;
  /** A line already on the bill, being changed. */
  initial?: OrderLine;
  catalogue: Catalogue;
  onDone: (line: OrderLine) => void;
  onClose: () => void;
}) {
  const box = catalogue.boxTypes.find((b) => b.id === (initial?.boxTypeId ?? boxTypeId));
  const [line, setLine] = useState<OrderLine>(
    () => initial ?? (kind === "special" ? counterLine({ kind, boxTypeId, varieties: box ? boxRows(box, catalogue) : [] }) : counterLine({ kind, packGrams: 500, varieties: blank(2) })),
  );
  // Where the cursor starts: the first sweet still to be chosen, else the number of boxes (the usual assortment is in already).
  const [firstEmpty] = useState(() => line.varieties.findIndex((v) => !v.productId));
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<OrderLine>) => setLine((was) => ({ ...was, ...patch }));
  const setVariety = (at: number, patch: Partial<Variety>) => set({ varieties: line.varieties.map((v, i) => (i === at ? { ...v, ...patch } : v)) });

  const sweets = catalogue.products
    .filter((p) => isSweet(p) && (!box?.allowedCategory || kind !== "special" || p.category === box.allowedCategory) && (kind !== "mixed" || (line.packGrams !== null && priceForPack(p, line.packGrams) !== null)))
    .map((p) => ({ value: p.id, label: p.name, code: p.code, hint: kind === "mixed" && line.packGrams ? formatMoney(priceForPack(p, line.packGrams)) : undefined }));

  // The rule for how many boxes may be mixed in 250 g is the whole bill's: it is checked there.
  const issue = validateLines([line], catalogue, { mixed250MoreThanBoxes: 0 })[0]?.message;
  const priced = priceLines([line], catalogue)[0]!;
  const pieces = line.varieties.reduce((sum, v) => sum + (v.pieces ?? 0), 0);
  const submit = () => {
    if (issue) return setTried(true);
    onDone(line);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={kind === "mixed" ? "Mixed box" : (box?.name ?? "Special box")}
      footer={
        <>
          <span className="mr-auto self-center text-sm font-semibold tabular-nums">{priced.unitPricePaise ? `${formatMoney(priced.unitPricePaise * line.boxes)}${line.boxes > 1 ? ` (${formatMoney(priced.unitPricePaise)} each)` : ""}` : ""}</span>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={submit}>{initial ? "Update" : "Add to bill"}</Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          if (e.defaultPrevented) return;
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey || (e.target as HTMLElement).dataset.last !== undefined)) {
            e.preventDefault();
            return submit();
          }
          if ((e.ctrlKey || e.metaKey) && ["s", "p"].includes(e.key.toLowerCase())) e.preventDefault();
          enterAdvance(e);
        }}
      >
        {kind === "mixed" ? (
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              label="Box weight"
              value={String(line.packGrams)}
              options={MIXED_PACKS.map((g) => ({ value: String(g), label: packLabel(g) }))}
              onChange={(value) => {
                const packGrams = Number(value) as PackGrams;
                set({ packGrams, varieties: blank(mixedVarietyCounts(packGrams).includes(line.varieties.length) ? line.varieties.length : 2, line.varieties) });
              }}
            />
            {line.packGrams === 1000 ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => set({ varieties: blank(line.varieties.length === 2 ? 4 : 2, line.varieties) })}>
                Use {line.varieties.length === 2 ? "four" : "two"} sweets
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-2 sm:grid-cols-2">
          {line.varieties.map((v, at) => (
            <div key={at} className="flex gap-1.5">
              <div className="min-w-0 flex-1">
                <Combobox mode="type" autoFocus={at === firstEmpty} aria-label={`Sweet ${at + 1}`} placeholder={`Sweet ${at + 1}…`} value={v.productId || null} options={sweets} onChange={(productId) => setVariety(at, { productId })} />
              </div>
              {kind === "special" ? (
                <input
                  className="input w-16 text-center"
                  inputMode="numeric"
                  aria-label={`Pieces of sweet ${at + 1}`}
                  value={v.pieces ?? ""}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setVariety(at, { pieces: Number(e.target.value.replace(/\D/g, "")) || null })}
                />
              ) : null}
            </div>
          ))}
        </div>

        {kind === "special" && box ? (
          <p className="flex flex-wrap items-center gap-3 text-xs">
            <span className={pieces === box.pieces ? "font-semibold text-status-success-fg" : "font-semibold text-status-warning-fg"}>
              {pieces} of {box.pieces} pieces
            </span>
            {box.varietyCount === null ? (
              <>
                <button type="button" className="font-semibold text-brand-700 underline" onClick={() => set({ varieties: [...line.varieties, { productId: "", pieces: Math.max(1, box.pieces - pieces) }] })}>
                  Add a sweet
                </button>
                {line.varieties.length > 1 ? (
                  <button type="button" className="underline" onClick={() => set({ varieties: line.varieties.slice(0, -1) })}>
                    Remove last
                  </button>
                ) : null}
              </>
            ) : null}
          </p>
        ) : null}

        <div className="flex flex-wrap items-end gap-2">
          <Field label="Packing note" htmlFor="box-note" className="min-w-48 flex-1">
            <Input id="box-note" maxLength={500} placeholder="What the packer must know" value={line.note} onChange={(e) => set({ note: e.target.value })} />
          </Field>
          <Field label="Boxes" htmlFor="box-qty" className="w-20">
            <Input
              id="box-qty"
              data-last
              autoFocus={firstEmpty < 0}
              inputMode="numeric"
              className="text-center font-semibold"
              value={line.boxes || ""}
              onFocus={(e) => e.target.select()}
              onChange={(e) => set({ boxes: Math.min(5000, Number(e.target.value.replace(/\D/g, "")) || 0) })}
            />
          </Field>
        </div>

        <MoreDetails startOpen={Boolean(line.sticker || line.sleeve || line.separateBag)}>
          <Field label="Sticker text" htmlFor="box-sticker">
            <Input id="box-sticker" maxLength={200} value={line.sticker} onChange={(e) => set({ sticker: e.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-4">
            <Checkbox label="Sleeve" checked={line.sleeve} onChange={(e) => set({ sleeve: e.target.checked })} />
            <Checkbox label="Separate carry bag" checked={line.separateBag} onChange={(e) => set({ separateBag: e.target.checked })} />
          </div>
        </MoreDetails>
        {tried && issue ? <Warning>{issue}</Warning> : null}
      </form>
    </Modal>
  );
}
