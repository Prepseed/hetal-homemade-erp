/** The items of an order, used by the staff form and by the customer's WhatsApp form alike. */
import { useEffect, useRef, useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import { CATEGORY_LABELS, EACH, MIXED_PACKS, WEIGHT_PACKS, addDays, bookedListPrice, boxRows, formatMoney, formatQty, isSweet, mixedVarietyCounts, orderNeeds, packLabel, packsOf, priceForPack, priceLines, pricePerKg, priceMoved, todayIso, unitPrice, type AvailabilityRow, type BoxType, type Catalogue, type LineIssue, type OrderLine, type PackGrams, type PricedLine, type Product, type UnitKind, type Variety } from "@hetal/core";
import { Button, Checkbox, Combobox, IconButton, Stepper, cn, useShortcuts, type ComboboxOption } from "@hetal/ui";
import { BY_HAND_KEYS, OwnPriceBox } from "./byHand";
import { SizeChips, stepSize } from "./packSizes";
import { Warning } from "./shared";

export const newLineId = () => Math.random().toString(36).slice(2, 10);

const KINDS: { value: OrderLine["kind"]; label: string }[] = [
  { value: "single", label: "Single item" },
  { value: "mixed", label: "Mixed box" },
  { value: "special", label: "Special box" },
];
/** A bulk order, "15 kg of Walnut Crunchy": staff only. */
const BY_WEIGHT: (typeof KINDS)[number] = { value: "loose", label: "By weight" };

export function emptyLine(kind: OrderLine["kind"] = "single"): OrderLine {
  return {
    id: newLineId(),
    kind,
    productId: null,
    boxTypeId: null,
    packGrams: kind === "special" || kind === "loose" ? null : 500,
    ...(kind === "loose" ? { grams: null } : {}),
    boxes: 1,
    varieties: kind === "mixed" ? blank(2) : [],
    sleeve: false,
    separateBag: false,
    sticker: "",
    note: "",
  };
}

const blank = (n: number): Variety[] => Array.from({ length: n }, () => ({ productId: "", pieces: null }));
const resize = (list: Variety[], n: number): Variety[] => Array.from({ length: n }, (_, i) => list[i] ?? { productId: "", pieces: null });

/* ---------------------------------------------------------------- what finished stock covers */

export interface Cover {
  /** What is not there for this item, by sweet. Empty: stock covers it. */
  short: { name: string; qty: number; unit: UnitKind }[];
  /** Ordered by the piece, but the catalogue does not say how much a piece weighs. */
  unweighed: string[];
}

/**
 * Whether finished stock covers each item. Orders confirmed and due by the same day are served first, and the items of
 * this order one after another. `saved` is this order as it already stands confirmed, so it does not count against itself.
 */
export function stockCover(lines: readonly OrderLine[], catalogue: Catalogue, rows: readonly AvailabilityRow[], date: string, saved?: { requiredDate: string; lines: readonly OrderLine[] }): Map<string, Cover> {
  const today = todayIso();
  const by = date > today ? date : today;
  // The figures carry orders up to a week ahead: only one already counted in them is given its own quantity back.
  const own = saved && saved.requiredDate <= by && saved.requiredDate <= addDays(today, 7) ? orderNeeds(saved.lines, catalogue).qty : null;
  const stock = new Map(rows.map((r) => [r.productId, r]));
  const left = new Map<string, number>();
  const nameOf = (id: string) => catalogue.products.find((p) => p.id === id)?.name ?? "Unknown sweet";

  const out = new Map<string, Cover>();
  for (const line of lines) {
    const { qty, unweighed } = orderNeeds([line], catalogue);
    const cover: Cover = { short: [], unweighed: [...unweighed].map(nameOf) };
    for (const [id, needed] of qty) {
      const row = stock.get(id);
      if (!row || !needed) continue;
      const ahead = row.blockedQty + row.days.reduce((sum, d) => (d.date <= by ? sum + d.qty : sum), 0) - (own?.get(id) ?? 0);
      const free = left.get(id) ?? Math.max(0, row.onHandQty - ahead);
      const used = Math.min(free, needed);
      left.set(id, free - used);
      if (needed > used) cover.short.push({ name: row.name, qty: needed - used, unit: row.unit });
    }
    if (cover.unweighed.length || [...qty.values()].some(Boolean)) out.set(line.id, cover);
  }
  return out;
}

export function CoverNote({ cover }: { cover: Cover }) {
  if (!cover.short.length && !cover.unweighed.length) {
    return (
      <p className="flex items-center gap-1 text-xs font-medium text-status-success-fg">
        <Check size={14} className="shrink-0" /> In finished stock
      </p>
    );
  }
  return (
    <Warning>
      {cover.short.length ? `Not in stock: ${cover.short.map((s) => `${formatQty(s.qty, s.unit)} ${s.name}`).join(", ")}` : ""}
      {cover.short.length && cover.unweighed.length ? ". " : ""}
      {cover.unweighed.length ? `Stock not checked for ${cover.unweighed.join(", ")}: set “pieces per 250 g” in the catalogue` : ""}
    </Warning>
  );
}

/** Kilos typed, grams kept. The box holds what was typed, so "1." can go on to become "1.5". */
function WeightInput({ grams, sizes, invalid, onChange }: { grams: number | null | undefined; sizes: readonly number[]; invalid?: boolean; onChange: (grams: number | null) => void }) {
  const shown = (g: number | null | undefined) => (g ? String(g / 1000) : "");
  const [text, setText] = useState(() => shown(grams));
  useEffect(() => {
    if (Math.round((Number(text) || 0) * 1000) !== (grams ?? 0)) setText(shown(grams));
  }, [grams]);
  return (
    <div className="relative">
      <input
        className="input w-full pr-8 text-right"
        inputMode="decimal"
        aria-label="Weight in kilos"
        aria-invalid={invalid || undefined}
        placeholder="0"
        value={text}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (!sizes.length || e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          onChange(stepSize(sizes, grams, e.key === "ArrowUp"));
        }}
        onChange={(e) => {
          const next = /^\d*(\.\d{0,3})?/.exec(e.target.value.replace(/[^\d.]/g, ""))![0];
          setText(next);
          onChange(Math.round((Number(next) || 0) * 1000) || null);
        }}
      />
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-slate-500">kg</span>
    </div>
  );
}

/* ---------------------------------------------------------------- the editor */

export function LineEditor({
  lines,
  onChange,
  catalogue,
  issues,
  autoFocusFirst,
  startAdding,
  previous,
  bulk,
  cover,
  byHand,
  coupon,
}: {
  lines: OrderLine[];
  onChange: (lines: OrderLine[]) => void;
  catalogue: Catalogue;
  issues: LineIssue[];
  autoFocusFirst?: boolean;
  /** Put the cursor on a blank line as the form opens, adding one if the last is in use. */
  startAdding?: boolean;
  /** The lines as they were booked, when amending: an unchanged one keeps its agreed price. */
  previous?: readonly PricedLine[];
  /** Offer selling by weight. */
  bulk?: boolean;
  /** What finished stock covers, by line id. */
  cover?: ReadonlyMap<string, Cover>;
  /** Offer a price of one's own and "complimentary" on each line: staff who bill. */
  byHand?: boolean;
  /** The coupon typed for the order, so a line shows what it takes off. */
  coupon?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  /** The item to put the cursor on after one is added or removed. */
  const focusAt = useRef<number | null>(null);

  const add = () => {
    focusAt.current = lines.length;
    onChange([...lines, emptyLine(lines.at(-1)?.kind)]);
  };
  const remove = (id: string) => {
    focusAt.current = Math.max(0, lines.findIndex((l) => l.id === id) - 1);
    onChange(lines.length > 1 ? lines.filter((l) => l.id !== id) : [emptyLine()]);
  };

  /** The first box of a line that is typed in (the item; the number of boxes where there is none), so typing can start at once. */
  const focusLine = (at: number) => {
    const line = root.current?.querySelectorAll("[data-line]")[at];
    line?.querySelector<HTMLElement>('input:not([type="checkbox"])')?.focus();
  };

  useEffect(() => {
    if (focusAt.current === null) return;
    focusLine(focusAt.current);
    focusAt.current = null;
  }, [lines]);

  const asked = useRef(false);
  useEffect(() => {
    if (!startAdding || asked.current) return;
    asked.current = true;
    const last = lines.at(-1)!;
    const blankLine = !last.productId && !last.boxTypeId && !last.varieties.some((v) => v.productId);
    setTimeout(() => (blankLine ? focusLine(lines.length - 1) : add()), 0);
  }, [startAdding]);

  /** The item the cursor is in, or the last one. */
  const here = () => {
    const id = (document.activeElement?.closest("[data-line]") as HTMLElement | null)?.dataset.line ?? lines.at(-1)!.id;
    return root.current?.querySelector<HTMLElement>(`[data-line="${id}"]`);
  };

  useShortcuts([
    ...(byHand
      ? [
          { keys: BY_HAND_KEYS.price, label: "Own price", group: "Order form", run: () => here()?.querySelector<HTMLInputElement>("input[data-own-price]")?.focus() },
          { keys: BY_HAND_KEYS.free, label: "Item free / charged", group: "Order form", run: () => here()?.querySelector<HTMLInputElement>("input[data-free]")?.click() },
        ]
      : []),
    { keys: "alt+a", label: "Add item", group: "Order form", bar: true, run: add },
    {
      keys: "alt+d",
      label: "Remove item",
      group: "Order form",
      bar: true,
      run: () => {
        const id = (document.activeElement?.closest("[data-line]") as HTMLElement | null)?.dataset.line;
        remove(id ?? lines.at(-1)!.id);
      },
    },
  ]);

  return (
    <div ref={root} className="space-y-3">
      {lines.map((line, i) => (
        <Line
          key={line.id}
          index={i}
          line={line}
          catalogue={catalogue}
          previous={previous}
          bulk={bulk}
          byHand={byHand}
          coupon={coupon}
          cover={cover?.get(line.id)}
          issue={issues.find((x) => x.line === i)?.message}
          autoFocus={autoFocusFirst && i === 0}
          onChange={(next) => onChange(lines.map((l) => (l.id === line.id ? next : l)))}
          onRemove={() => remove(line.id)}
        />
      ))}
      <Button type="button" variant="secondary" onClick={add}>
        <Plus size={16} /> Add item
      </Button>
    </div>
  );
}

function Line({
  index,
  line,
  catalogue,
  previous,
  bulk,
  byHand,
  coupon,
  cover,
  issue,
  autoFocus,
  onChange,
  onRemove,
}: {
  index: number;
  line: OrderLine;
  catalogue: Catalogue;
  previous?: readonly PricedLine[];
  bulk?: boolean;
  byHand?: boolean;
  coupon?: string;
  cover?: Cover;
  issue?: string;
  autoFocus?: boolean;
  onChange: (line: OrderLine) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<OrderLine>) => onChange({ ...line, ...patch });
  const box = catalogue.boxTypes.find((b) => b.id === line.boxTypeId);

  const sweets = (category: string | null, pack: PackGrams | null): ComboboxOption[] =>
    catalogue.products
      .filter((p) => p.isActive && isSweet(p) && (!category || p.category === category) && (pack === null || priceForPack(p, pack) !== null))
      .map((p) => ({ value: p.id, label: p.name, code: p.code, hint: pack !== null ? formatMoney(priceForPack(p, pack)) : CATEGORY_LABELS[p.category] }));

  /** A single item can be anything on sale; choosing it then offers only the packs it is sold in. */
  const chosen = catalogue.products.find((p) => p.id === line.productId);
  const packName = (pack: PackGrams, p: Product | undefined) => (pack === EACH ? p?.unitLabel || "Each" : packLabel(pack));
  const items: ComboboxOption[] = catalogue.products
    .filter((p) => p.isActive && packsOf(p).length)
    .map((p) => {
      const pack = line.packGrams !== null && priceForPack(p, line.packGrams) !== null ? line.packGrams : packsOf(p)[0]!;
      return { value: p.id, label: p.name, code: p.code, hint: `${packName(pack, p)} ${formatMoney(priceForPack(p, pack))}` };
    });
  const choose = (productId: string) => {
    const packs = packsOf(catalogue.products.find((p) => p.id === productId)!);
    const keep = line.packGrams !== null && packs.includes(line.packGrams);
    // A price typed for one thing does not carry over to another.
    set({ productId, packGrams: keep ? line.packGrams : packs.includes(500) ? 500 : packs[0]!, ...(productId === line.productId ? {} : { ownPricePaise: null }) });
  };
  const packChoices: readonly PackGrams[] = line.kind === "mixed" ? MIXED_PACKS : chosen ? packsOf(chosen) : WEIGHT_PACKS;
  const perKg = chosen ? pricePerKg(chosen) : null;
  const weighed: ComboboxOption[] = catalogue.products
    .filter((p) => p.isActive && pricePerKg(p) !== null)
    .map((p) => ({ value: p.id, label: p.name, code: p.code, hint: `${formatMoney(pricePerKg(p))} / kg` }));

  /** Changing the kind keeps what still makes sense: the packing wishes, and the sweet between single and by weight. */
  const changeKind = (kind: OrderLine["kind"]) => {
    const next: OrderLine = { ...emptyLine(kind), id: line.id, boxes: line.boxes, sleeve: line.sleeve, separateBag: line.separateBag, sticker: line.sticker, note: line.note, complimentary: line.complimentary };
    if (chosen && kind === "loose" && perKg !== null) next.productId = chosen.id;
    if (chosen && kind === "single" && line.kind === "loose") {
      const packs = packsOf(chosen);
      next.productId = chosen.id;
      next.packGrams = packs.includes(500) ? 500 : packs[0]!;
    }
    onChange(next);
  };

  const setVariety = (at: number, patch: Partial<Variety>) => set({ varieties: line.varieties.map((v, i) => (i === at ? { ...v, ...patch } : v)) });
  const pieces = line.varieties.reduce((s, v) => s + (v.pieces ?? 0), 0);
  // What the order will charge for it: today's list price less the best offer, or the price already agreed.
  const priced = priceLines([line], catalogue, previous, coupon)[0]!;
  const list = bookedListPrice(priced);
  const each = priced.unitPricePaise;
  const off = list - each;
  const free = Boolean(line.complimentary);
  const own = !free && Boolean(line.ownPricePaise);
  const moved = priceMoved(priced, catalogue);

  return (
    <fieldset data-line={line.id} className="rise-in min-w-0 rounded-card border border-border bg-surface p-2.5 shadow-sm transition-colors duration-(--motion-base) focus-within:border-brand-300">
      <legend className="sr-only">Item {index + 1}</legend>
      {/* One row where there is room; otherwise what it is on the first, how much of it on the second. */}
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex min-w-0 flex-[3_1_18rem] items-start gap-2 max-[359px]:flex-col max-[359px]:items-stretch">
        <Combobox
          className="w-32 shrink-0 max-[359px]:w-full"
          aria-label="Type of item"
          autoFocus={autoFocus}
          options={bulk || line.kind === "loose" ? [...KINDS, BY_WEIGHT] : KINDS}
          value={line.kind}
          onChange={(value) => changeKind(value as OrderLine["kind"])}
        />

        <div className="min-w-0 flex-1 self-stretch [&>p]:flex [&>p]:h-full [&>p]:items-center">
        {line.kind === "single" ? (
          <Combobox mode="type" aria-label="Item" placeholder="Sweet, coffee, combo…" value={line.productId} options={items} onChange={choose} />
        ) : line.kind === "loose" ? (
          <Combobox mode="type" aria-label="Item" placeholder="Sold by weight…" value={line.productId} options={weighed} onChange={(productId) => set({ productId, ...(productId === line.productId ? {} : { ownPricePaise: null }) })} />
        ) : line.kind === "special" ? (
          <Combobox
            mode="type"
            aria-label="Box type"
            placeholder="Box type…"
            value={line.boxTypeId}
            options={catalogue.boxTypes.filter((b) => b.isActive).map((b) => ({ value: b.id, label: b.name, hint: `${b.pieces} pc · ${formatMoney(b.pricePaise)}` }))}
            onChange={(id) => {
              const next = catalogue.boxTypes.find((b) => b.id === id);
              if (next && id !== line.boxTypeId) set({ boxTypeId: id, varieties: boxRows(next, catalogue), ownPricePaise: null });
            }}
          />
        ) : (
          <p className="text-sm text-slate-600">Choose the varieties below</p>
        )}
        </div>
        </div>
        <div className="flex min-w-0 flex-[1_1_20rem] items-center gap-2 max-sm:flex-wrap max-sm:gap-1.5">
        <div className="w-28 shrink-0 max-sm:w-auto max-sm:min-w-18 max-sm:flex-1">

        {line.kind === "special" ? (
          <p className="text-center text-sm text-slate-600">{box ? `${box.pieces} pieces` : ""}</p>
        ) : line.kind === "loose" ? (
          <WeightInput grams={line.grams} sizes={catalogue.packSizes ?? []} invalid={Boolean(issue && !line.grams)} onChange={(grams) => set({ grams })} />
        ) : (
          <Combobox
            aria-label="Pack weight"
            placeholder="Pack…"
            value={String(line.packGrams ?? 500)}
            options={packChoices.map((g) => {
              const paise = line.kind === "single" && chosen ? priceForPack(chosen, g) : null;
              return { value: String(g), label: packName(g, chosen), hint: paise === null ? undefined : formatMoney(paise) };
            })}
            onChange={(value) => {
              const packGrams = Number(value) as PackGrams;
              set({ packGrams, ...(packGrams === line.packGrams ? {} : { ownPricePaise: null }), ...(line.kind === "mixed" ? { varieties: resize(line.varieties, mixedVarietyCounts(packGrams).includes(line.varieties.length) ? line.varieties.length : 2) } : {}) });
            }}
          />
        )}
        </div>

        <div className="w-28 shrink-0">
          <Stepper aria-label={line.kind === "loose" ? "Number of packs of this weight" : "Number of boxes"} value={line.boxes} min={0} onChange={(boxes) => set({ boxes })} />
        </div>
        <div className="flex min-w-26 flex-1 items-center gap-1">
        <p className="min-w-0 flex-1 text-right text-sm font-semibold tabular-nums">
          {list && off !== 0 ? <s className="block text-xs font-normal text-slate-500">{formatMoney(list * line.boxes)}</s> : null}
          {free ? <span className="block text-status-warning-fg">Complimentary</span> : list || each ? formatMoney(each * line.boxes) : "—"}
          {!free && each && line.boxes > 1 ? <span className="block text-xs font-normal text-slate-500">{formatMoney(each)} each</span> : null}
          {line.kind === "loose" && perKg !== null ? <span className="block text-xs font-normal text-slate-500">{formatMoney(perKg)} / kg</span> : null}
        </p>
        <IconButton type="button" tabIndex={-1} icon={<Trash2 size={16} />} label="Remove item" variant="ghost" onClick={onRemove} />
        </div>
        </div>
      </div>

      {line.kind === "loose" ? <SizeChips className="mt-1.5" sizes={catalogue.packSizes ?? []} grams={line.grams} onPick={(grams) => set({ grams })} /> : null}

      {off !== 0 || moved ? (
        <p className="mt-1.5 flex flex-wrap justify-end gap-x-3 text-right text-xs">
          {own && off !== 0 ? (
            <span className="font-semibold text-status-warning-fg">
              Own price: {formatMoney(Math.abs(off))} {off > 0 ? "less" : "more"} on each box
            </span>
          ) : null}
          {off > 0 && !own && !free ? (
            <span className="font-semibold text-status-success-fg">
              {priced.offerName ?? "Offer"}: {formatMoney(off)} off each box
            </span>
          ) : null}
          {moved ? <span className="text-status-warning-fg">Booked price kept. The list price is now {formatMoney(unitPrice(line, catalogue))}.</span> : null}
        </p>
      ) : null}

      {line.kind === "mixed" || (line.kind === "special" && box) ? (
        <div className="mt-1.5 rounded-lg bg-surface-sunken p-1.5">
          <div className="grid gap-1.5 sm:grid-cols-2 2xl:grid-cols-4">
            {line.varieties.map((v, at) => (
              <div key={at} className="flex gap-1.5">
                <div className="min-w-0 flex-1">
                  <Combobox
                    mode="type"
                    aria-label={`Variety ${at + 1}`}
                    placeholder={`Variety ${at + 1}…`}
                    value={v.productId || null}
                    options={sweets(line.kind === "special" ? (box?.allowedCategory ?? null) : null, line.kind === "mixed" ? line.packGrams : null)}
                    onChange={(productId) => setVariety(at, { productId })}
                  />
                </div>
                {line.kind === "special" ? (
                  <input
                    className="input w-16 text-center"
                    inputMode="numeric"
                    aria-label={`Pieces of variety ${at + 1}`}
                    value={v.pieces ?? ""}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setVariety(at, { pieces: Number(e.target.value.replace(/\D/g, "")) || null })}
                  />
                ) : null}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-600">
            {line.kind === "mixed" && line.packGrams === 1000 ? (
              <button type="button" className="font-semibold text-brand-700 underline" onClick={() => set({ varieties: resize(line.varieties, line.varieties.length === 2 ? 4 : 2) })}>
                Use {line.varieties.length === 2 ? "four" : "two"} varieties
              </button>
            ) : null}
            {line.kind === "mixed" && line.packGrams ? <span>{Number((line.packGrams / line.varieties.length).toFixed(1))} g of each</span> : null}
            {line.kind === "special" && box ? (
              <>
                <span className={pieces === box.pieces ? "font-semibold text-status-success-fg" : "font-semibold text-status-warning-fg"}>
                  {pieces} of {box.pieces} pieces
                </span>
                {box.varietyCount === null ? (
                  <button type="button" className="font-semibold text-brand-700 underline" onClick={() => set({ varieties: [...line.varieties, { productId: "", pieces: Math.max(1, box.pieces - pieces) }] })}>
                    Add variety
                  </button>
                ) : null}
                {box.varietyCount === null && line.varieties.length > 1 ? (
                  <button type="button" className="underline" onClick={() => set({ varieties: line.varieties.slice(0, -1) })}>
                    Remove last
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Checkbox label="Sleeve" checked={line.sleeve} onChange={(e) => set({ sleeve: e.target.checked })} />
        <Checkbox label="Separate carry bag" checked={line.separateBag} onChange={(e) => set({ separateBag: e.target.checked })} />
        {byHand ? (
          <>
            <Checkbox data-free label="Complimentary" checked={free} onChange={(e) => set(e.target.checked ? { complimentary: true, ownPricePaise: null } : { complimentary: false })} />
            {free ? null : <OwnPriceBox paise={line.ownPricePaise} listPaise={list} label={`item ${index + 1}`} onChange={(ownPricePaise) => set({ ownPricePaise })} />}
          </>
        ) : null}
        <input className="input w-auto min-w-36 flex-1" aria-label="Sticker text" placeholder="Sticker text" maxLength={200} value={line.sticker} onChange={(e) => set({ sticker: e.target.value })} />
        <input
          className={cn("input w-auto min-w-48 flex-[2_1_12rem]", line.note && "border-status-warning-fg bg-status-warning-bg")}
          aria-label="Note for this item"
          placeholder="Note for this item: special packing, wrapping…"
          maxLength={500}
          value={line.note}
          onChange={(e) => set({ note: e.target.value })}
        />
      </div>
      {cover && !issue ? (
        <div className="mt-1.5">
          <CoverNote cover={cover} />
        </div>
      ) : null}
      {issue ? (
        <div className="mt-2">
          <Warning>{issue}</Warning>
        </div>
      ) : null}
    </fieldset>
  );
}
