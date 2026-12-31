/** The add and edit forms of a sweet and a special box, used by the catalogue list and by each item's own page. */
import { useState } from "react";
import { ImageOff } from "lucide-react";
import { CATEGORIES, CATEGORY_LABELS, DISPLAY_UNIT, fromBase, stockUnit, toBase, type BoxType, type Category, type Product } from "@hetal/core";
import { Checkbox, Combobox, Field, Input, Textarea } from "@hetal/ui";
import { useApp } from "../context";
import { MoreDetails } from "./MoreDetails";
import { codeText } from "./itemCode";
import { PhotoField } from "./PhotoField";
import { RecordModal, paise, rupees } from "./RecordModal";

export type ProductForm = Omit<Product, "id"> & { id?: string };
export type BoxForm = Omit<BoxType, "id"> & { id?: string };

export const newProduct: ProductForm = {
  name: "",
  category: "katli",
  price250Paise: null,
  price300Paise: null,
  price500Paise: null,
  price1000Paise: null,
  priceEachPaise: null,
  unitLabel: "",
  piecesPer250g: null,
  shelfLifeMinDays: null,
  shelfLifeMaxDays: null,
  ingredients: "",
  chocolateContent: "",
  description: "",
  tags: [],
  imageUrl: "",
  priceNote: "",
  isActive: true,
  gstRate: null,
  hsn: "",
  minStockQty: null,
  code: "",
};
export const newBox: BoxForm = { name: "", pieces: 16, varietyCount: null, piecesPerVariety: null, allowedCategory: null, pricePaise: 0, isActive: true };

export const PRICES = [
  ["price250Paise", "250 g"],
  ["price300Paise", "300 g"],
  ["price500Paise", "500 g"],
  ["price1000Paise", "1 kg"],
  ["priceEachPaise", "By piece"],
] as const;

export const CATEGORY_OPTIONS = CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }));

const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/\D/g, "")));
/** Digits and one point, as far as typed. */
const decimal = (v: string) => /^\d*(\.\d{0,3})?/.exec(v.replace(/[^\d.]/g, ""))![0];
const numberOrNull = (v: string) => (v === "" || v === "." ? null : Number(v));

export function Photo({ src, size = 40 }: { src: string | undefined; size?: number }) {
  return src ? (
    <img src={src} alt="" loading="lazy" width={size} height={size} className="shrink-0 rounded-lg object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="flex shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-slate-400" style={{ width: size, height: size }}>
      <ImageOff size={16} />
    </span>
  );
}

/** "10 days", "7 to 10 days", or a dash where the shop has not said. */
export function shelfLife({ shelfLifeMinDays: min, shelfLifeMaxDays: max }: { shelfLifeMinDays: number | null; shelfLifeMaxDays: number | null }): string {
  const days = max ?? min;
  if (days === null) return "—";
  return min !== null && max !== null && min !== max ? `${min} to ${max} days` : `${days} days`;
}

/** The two figures that are typed with a point are held as typed, so "2." can go on to become "2.5". */
type Typed = ProductForm & { minStock: string; gst: string };

export function ProductModal({ product, onClose, onSaved }: { product: ProductForm; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  const [uploading, setUploading] = useState(false);
  const initial: Typed = {
    ...product,
    minStock: product.minStockQty == null ? "" : String(fromBase(product.minStockQty, stockUnit(product))),
    gst: product.gstRate == null ? "" : String(product.gstRate),
  };
  const save = async ({ id, ref: _ref, minStock, gst, ...typed }: Typed) => {
    const level = numberOrNull(minStock);
    // Kept in grams or pieces; typed in kilos or pieces.
    const body = { ...typed, gstRate: numberOrNull(gst), hsn: typed.hsn?.trim() ?? "", minStockQty: level === null ? null : toBase(level, stockUnit(typed)) };
    await (id ? client.patch(`/api/products/${id}`, body) : client.post("/api/products", body));
    onSaved();
  };
  return (
    <RecordModal title={product.id ? product.name : "New item"} initial={initial} onClose={onClose} save={save} blocked={uploading ? "Uploading photo…" : undefined}>
      {(v, set, errors) => (
        <>
          <div className="flex flex-col gap-3 sm:flex-row">
            <PhotoField value={v.imageUrl} name={v.name} onChange={(imageUrl) => set({ imageUrl })} onBusy={setUploading} error={errors.imageUrl} />
            <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)]">
              <Field label="Name" htmlFor="p-name" error={errors.name}>
                <Input id="p-name" autoFocus value={v.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Code" htmlFor="p-code" optional error={errors.code}>
                <Input id="p-code" autoComplete="off" spellCheck={false} value={v.code ?? ""} onChange={(e) => set({ code: codeText(e.target.value) })} />
              </Field>
              <Field label="Category" htmlFor="p-cat">
                <Combobox id="p-cat" searchPlaceholder="Search categories…" value={v.category} options={CATEGORY_OPTIONS} onChange={(value) => set({ category: value as Category })} />
              </Field>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {PRICES.map(([field, label], i) => (
              <Field key={field} label={`${label} (₹)`} htmlFor={field} error={errors[field]} hint={i === 0 ? "Blank = not sold" : undefined}>
                <Input id={field} inputMode="decimal" defaultValue={rupees(v[field])} onChange={(e) => set({ [field]: paise(e.target.value) })} />
              </Field>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {v.priceEachPaise !== null || v.unitLabel ? (
              <Field label="One piece is" htmlFor="p-unit" hint="500 ml bottle" optional>
                <Input id="p-unit" value={v.unitLabel} onChange={(e) => set({ unitLabel: e.target.value })} />
              </Field>
            ) : null}
            <Field label={`Low-stock level (${DISPLAY_UNIT[stockUnit(v)]})`} htmlFor="p-low" hint="Warns when free finished stock is below this" optional error={errors.minStockQty}>
              <Input id="p-low" inputMode="decimal" value={v.minStock} onChange={(e) => set({ minStock: decimal(e.target.value) })} />
            </Field>
          </div>
          {/* Shown while there is something to confirm. */}
          {product.priceNote ? (
            <Field label="Price note" htmlFor="p-note" hint="Clear it once the price is confirmed" optional error={errors.priceNote}>
              <Input id="p-note" value={v.priceNote} onChange={(e) => set({ priceNote: e.target.value })} />
            </Field>
          ) : null}
          <MoreDetails forceOpen={Boolean(errors.description || errors.ingredients || errors.piecesPer250g || errors.shelfLifeMinDays || errors.shelfLifeMaxDays || errors.gstRate || errors.hsn)}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="GST rate (%)" htmlFor="p-gst" hint="Blank = the shop's usual rate" optional error={errors.gstRate}>
                <Input id="p-gst" inputMode="decimal" value={v.gst} onChange={(e) => set({ gst: decimal(e.target.value) })} />
              </Field>
              <Field label="HSN code" htmlFor="p-hsn" hint="Blank = the shop's usual code" optional error={errors.hsn}>
                <Input id="p-hsn" inputMode="numeric" maxLength={10} value={v.hsn ?? ""} onChange={(e) => set({ hsn: e.target.value })} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Shelf life from (days)" htmlFor="p-min">
                <Input id="p-min" inputMode="numeric" value={v.shelfLifeMinDays ?? ""} onChange={(e) => set({ shelfLifeMinDays: num(e.target.value) })} />
              </Field>
              <Field label="to (days)" htmlFor="p-max">
                <Input id="p-max" inputMode="numeric" value={v.shelfLifeMaxDays ?? ""} onChange={(e) => set({ shelfLifeMaxDays: num(e.target.value) })} />
              </Field>
              <Field label="Pieces per 250 g" htmlFor="p-pcs" optional>
                <Input id="p-pcs" inputMode="numeric" value={v.piecesPer250g ?? ""} onChange={(e) => set({ piecesPer250g: num(e.target.value) })} />
              </Field>
            </div>
            <Field label="Ingredients" htmlFor="p-ing" optional>
              <Input id="p-ing" value={v.ingredients} onChange={(e) => set({ ingredients: e.target.value })} />
            </Field>
            <Field label="Description" htmlFor="p-desc" optional error={errors.description}>
              <Textarea id="p-desc" rows={3} value={v.description} onChange={(e) => set({ description: e.target.value })} />
            </Field>
          </MoreDetails>
          <Checkbox label="Offered on new orders" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
        </>
      )}
    </RecordModal>
  );
}

export function BoxModal({ box, onClose, onSaved }: { box: BoxForm; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  // The photo and the usual contents are not on this form, so they are not sent and stay as they are.
  const save = async ({ id, ref: _ref, imageUrl: _image, contents: _contents, ...body }: BoxForm) => {
    await (id ? client.patch(`/api/box-types/${id}`, body) : client.post("/api/box-types", body));
    onSaved();
  };
  return (
    <RecordModal title={box.id ? box.name : "New box type"} initial={box} onClose={onClose} save={save}>
      {(v, set, errors) => (
        <>
          <Field label="Name" htmlFor="b-name" error={errors.name}>
            <Input id="b-name" autoFocus value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Pieces" htmlFor="b-pieces" error={errors.pieces}>
              <Input id="b-pieces" inputMode="numeric" value={v.pieces || ""} onChange={(e) => set({ pieces: num(e.target.value) ?? 0 })} />
            </Field>
            <Field label="Exact varieties" htmlFor="b-var" hint="Blank = any" error={errors.varietyCount}>
              <Input id="b-var" inputMode="numeric" value={v.varietyCount ?? ""} onChange={(e) => set({ varietyCount: num(e.target.value) })} />
            </Field>
            <Field label="Pieces each" htmlFor="b-each" hint="Blank = any" error={errors.piecesPerVariety}>
              <Input id="b-each" inputMode="numeric" value={v.piecesPerVariety ?? ""} onChange={(e) => set({ piecesPerVariety: num(e.target.value) })} />
            </Field>
            <Field label="Price (₹)" htmlFor="b-price" error={errors.pricePaise}>
              <Input id="b-price" inputMode="decimal" defaultValue={rupees(v.pricePaise)} onChange={(e) => set({ pricePaise: paise(e.target.value) ?? 0 })} />
            </Field>
          </div>
          <Field label="Only this category" htmlFor="b-cat">
            <Combobox
              id="b-cat"
              searchPlaceholder="Search categories…"
              value={v.allowedCategory ?? ""}
              options={[{ value: "", label: "Any sweet" }, ...CATEGORY_OPTIONS]}
              onChange={(value) => set({ allowedCategory: (value || null) as Category | null })}
            />
          </Field>
          <Checkbox label="Offered on new orders" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
        </>
      )}
    </RecordModal>
  );
}
