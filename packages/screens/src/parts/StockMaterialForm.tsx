/** Adding a raw material or a packaging item, and keeping it up to date. */
import { DISPLAY_UNIT, MATERIAL_KINDS, MATERIAL_KIND_LABELS, UNIT_KINDS, type Material, type MaterialInput, type MaterialKind, type MaterialList, type UnitKind } from "@hetal/core";
import { Checkbox, Combobox, Field, Input, SegmentedControl, Textarea } from "@hetal/ui";
import { useApp } from "../context";
import { MoreDetails } from "./MoreDetails";
import { codeText } from "./itemCode";
import { RecordModal } from "./RecordModal";
import { MoneyInput, QtyInput, parsePaise, parseQty, qtyText } from "./stockInput";

export interface MaterialValues {
  id?: string;
  ref?: string;
  name: string;
  code: string;
  kind: MaterialKind;
  unit: UnitKind;
  min: string;
  reorder: string;
  supplierId: string;
  hsn: string;
  gst: string;
  notes: string;
  isActive: boolean;
  openQty: string;
  openRate: string;
}

export const blankMaterial: MaterialValues = { name: "", code: "", kind: "raw", unit: "weight", min: "", reorder: "", supplierId: "", hsn: "", gst: "", notes: "", isActive: true, openQty: "", openRate: "" };

export const materialValues = (m: Material): MaterialValues => ({
  id: m.id,
  ref: m.ref,
  name: m.name,
  code: m.code ?? "",
  kind: m.kind,
  unit: m.unit,
  min: qtyText(m.minQty, m.unit),
  reorder: qtyText(m.reorderQty, m.unit),
  supplierId: m.supplierId ?? "",
  hsn: m.hsn,
  gst: m.gstRate ? String(m.gstRate) : "",
  notes: m.notes,
  isActive: m.isActive,
  openQty: "",
  openRate: "",
});

const UNITS: Record<UnitKind, string> = { weight: "kg", volume: "Litres", count: "Pieces" };

export function MaterialForm({ material, suppliers, onClose, onSaved }: { material: MaterialValues; suppliers: MaterialList["suppliers"]; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  const isNew = !material.id;

  const save = async (v: MaterialValues) => {
    const opening = isNew ? parseQty(v.openQty, v.unit) : null;
    const body: MaterialInput = {
      name: v.name,
      code: v.code,
      kind: v.kind,
      unit: v.unit,
      minQty: parseQty(v.min, v.unit),
      reorderQty: parseQty(v.reorder, v.unit),
      supplierId: v.supplierId || null,
      hsn: v.hsn,
      gstRate: Number(v.gst) || 0,
      notes: v.notes,
      isActive: v.isActive,
      opening: opening ? { qty: opening, ratePaise: parsePaise(v.openRate) } : null,
    };
    await (v.ref ? client.patch(`/api/materials/${v.ref}`, body) : client.post("/api/materials", body));
    onSaved();
  };

  return (
    <RecordModal title={isNew ? "Add material" : `Edit ${material.name}`} initial={material} onClose={onClose} save={save}>
      {(v, set, errors) => (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
            <Field label="Name" htmlFor="m-name" error={errors.name}>
              <Input id="m-name" autoFocus placeholder={v.kind === "raw" ? "Cashew W320, Mava, Sugar…" : "250 g box, Sleeve, Ribbon…"} value={v.name} onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Code" htmlFor="m-code" optional error={errors.code}>
              <Input id="m-code" autoComplete="off" spellCheck={false} value={v.code} onChange={(e) => set({ code: codeText(e.target.value) })} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <Field label="Kind">
              <SegmentedControl
                label="Kind"
                value={v.kind}
                options={MATERIAL_KINDS.map((k) => ({ value: k, label: MATERIAL_KIND_LABELS[k] }))}
                // Boxes are counted, ingredients weighed: a new one follows its kind until told otherwise.
                onChange={(kind) => set(isNew ? { kind, unit: kind === "packaging" ? "count" : "weight" } : { kind })}
              />
            </Field>
            <Field label="Measured in" error={errors.unit}>
              <SegmentedControl label="Measured in" value={v.unit} options={UNIT_KINDS.map((u) => ({ value: u, label: UNITS[u] }))} onChange={(unit) => set({ unit })} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Warn when below" htmlFor="m-min" error={errors.minQty} hint="Blank = no warning">
              <QtyInput id="m-min" unit={v.unit} value={v.min} onChange={(min) => set({ min })} />
            </Field>
            <Field label="Usually buy" htmlFor="m-reorder" error={errors.reorderQty}>
              <QtyInput id="m-reorder" unit={v.unit} value={v.reorder} onChange={(reorder) => set({ reorder })} />
            </Field>
            <Field label="Usual supplier" htmlFor="m-supplier" error={errors.supplierId}>
              <Combobox
                id="m-supplier"
                searchPlaceholder="Search suppliers…"
                value={v.supplierId}
                options={[{ value: "", label: "None" }, ...suppliers.filter((s) => s.isActive || s.id === v.supplierId).map((s) => ({ value: s.id, label: s.name }))]}
                onChange={(supplierId) => set({ supplierId })}
              />
            </Field>
          </div>
          {isNew ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="In stock now" htmlFor="m-open" optional error={errors["opening.qty"]}>
                <QtyInput id="m-open" unit={v.unit} value={v.openQty} onChange={(openQty) => set({ openQty })} />
              </Field>
              <Field label={`Rate per ${v.unit === "count" ? "piece" : DISPLAY_UNIT[v.unit]}`} htmlFor="m-rate" error={errors["opening.ratePaise"]} hint={v.openQty ? "What it cost" : undefined}>
                <MoneyInput id="m-rate" value={v.openRate} onChange={(openRate) => set({ openRate })} />
              </Field>
            </div>
          ) : null}
          <MoreDetails forceOpen={Boolean(errors.hsn || errors.gstRate || errors.notes)}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="HSN code" htmlFor="m-hsn" optional error={errors.hsn}>
                <Input id="m-hsn" inputMode="numeric" maxLength={10} value={v.hsn} onChange={(e) => set({ hsn: e.target.value })} />
              </Field>
              <Field label="GST rate (%)" htmlFor="m-gst" optional error={errors.gstRate}>
                <Input id="m-gst" inputMode="decimal" placeholder="0" value={v.gst} onChange={(e) => set({ gst: e.target.value.replace(/[^\d.]/g, "") })} />
              </Field>
            </div>
            <Field label="Notes" htmlFor="m-notes" optional error={errors.notes}>
              <Textarea id="m-notes" rows={2} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
            </Field>
            {isNew ? null : <Checkbox label="In use" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} />}
          </MoreDetails>
        </>
      )}
    </RecordModal>
  );
}
