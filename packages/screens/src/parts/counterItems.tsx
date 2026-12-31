/**
 * Finding what is being bought, all from the keyboard. Type a few letters; ↑ ↓ choose the item and ← → the pack, shown
 * on its price. Enter opens it at the quantity (← → still change the pack), Enter again adds it. Shift+Enter adds it at
 * once. "3*" says how many and "750g" how much, typed with the name. A price can also be pressed to add one straight away.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Search } from "lucide-react";
import { CATEGORY_LABELS, EACH, PACK_SIZES, formatMoney, formatQty, formatWeight, isSweet, packLabel, packsOf, priceForPack, pricePerKg, priceLines, stockUnit, type AvailabilityRow, type BoxType, type Catalogue, type OrderLine, type PackGrams, type Product } from "@hetal/core";
import { Button, Kbd, cn, keyLabel } from "@hetal/ui";
import { hasMouse } from "./FormDialog";
import { counterLine, parseWeight } from "./counterState";
import { SizeChips, stepSize } from "./packSizes";

type Entry = { key: string; code?: string; name: string; group: string } & ({ kind: "product"; product: Product } | { kind: "box"; box: BoxType } | { kind: "mixed" });

/**
 * How well an entry answers what was typed: its code in full, then the name's start, a code begun, its initials ("kk" for
 * Kesar Katli), a word, anywhere. Null: not at all.
 */
function rank(entry: Entry, term: string): number | null {
  const name = entry.name.toLowerCase();
  const code = entry.code?.toLowerCase() ?? "";
  if (code === term) return -1;
  if (name.startsWith(term)) return 0;
  if (code.startsWith(term)) return 0.5;
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (term.length > 1 && words.map((w) => w[0]).join("").startsWith(term)) return 1;
  if (words.some((w) => w.startsWith(term))) return 2;
  const parts = term.split(/\s+/);
  if (parts.every((p) => name.includes(p))) return 3;
  return parts.every((p) => `${name} ${entry.group.toLowerCase()}`.includes(p)) ? 4 : null;
}

const packName = (pack: PackGrams, product: Product) => (pack === EACH ? product.unitLabel || "Each" : packLabel(pack));

type Way = PackGrams | "loose";

const sellsLoose = (product: Product) => stockUnit(product) === "weight" && pricePerKg(product) !== null;

const lineOf = (product: Product, way: Way, boxes: number, grams: number | null) =>
  way === "loose" ? counterLine({ kind: "loose", productId: product.id, grams, boxes }) : counterLine({ kind: "single", productId: product.id, packGrams: way, boxes });

/** What was typed, apart: "3*kps" or "kps*3" is three of it, "kps 750g" or "kps 1.5kg" that much of it. */
function readTerm(raw: string): { words: string; qty: number | null; grams: number | null } {
  let words = raw;
  let qty: number | null = null;
  let grams: number | null = null;
  const times = /^\s*(\d{1,4})\s*\*/.exec(words) ?? /\*\s*(\d{0,4})\s*$/.exec(words);
  if (times) {
    qty = Math.min(5000, Number(times[1])) || null;
    words = words.replace(times[0], " ");
  }
  const weight = /(?:^|\s)(\d*\.?\d+\s*(?:kg|gm|g))\s*$/i.exec(words);
  if (weight) {
    grams = parseWeight(weight[1]!);
    if (grams) words = words.slice(0, weight.index);
  }
  return { words: words.trim().toLowerCase(), qty, grams };
}

/** The item being added, as it was asked for. */
interface Picked {
  product: Product;
  way: Way;
  qty: number;
  grams: number | null;
}

/** On a phone, and beside the bill on a small screen, "free" goes under the name: a column of its own would be cut off. */
const FREE_COLUMN = "max-sm:hidden lg:max-xl:hidden";
const FREE_INLINE = "sm:hidden lg:max-xl:inline";

export function ItemFinder({
  catalogue,
  stock,
  onBill,
  searchRef,
  onAdd,
  onBox,
}: {
  /** What is on sale. */
  catalogue: Catalogue;
  stock: Map<string, AvailabilityRow>;
  /** What this bill already takes, by product. */
  onBill: Map<string, number>;
  searchRef: RefObject<HTMLInputElement | null>;
  onAdd: (line: OrderLine) => void;
  onBox: (kind: "special" | "mixed", boxTypeId: string | null) => void;
}) {
  const [term, setTerm] = useState("");
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<Picked | null>(null);
  /** The pack moved to with ← →, until something is added: the next item then starts at the usual one again. */
  const [want, setWant] = useState<PackGrams | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);

  const entries = useMemo<Entry[]>(
    () => [
      ...catalogue.products.filter((p) => packsOf(p).length).map((p): Entry => ({ key: p.id, kind: "product", product: p, code: p.code, name: p.name, group: CATEGORY_LABELS[p.category] })),
      ...catalogue.boxTypes.map((b): Entry => ({ key: b.id, kind: "box", box: b, name: b.name, group: "Special box" })),
      ...(catalogue.products.some(isSweet) ? [{ key: "mixed", kind: "mixed", name: "Mixed box", group: "Two or four sweets" } as Entry] : []),
    ],
    [catalogue],
  );
  const asked = readTerm(term);
  const typed = asked.words;
  const rows = useMemo(
    () =>
      !typed
        ? entries
        : entries
            .map((entry) => ({ entry, r: rank(entry, typed) }))
            .filter((x): x is { entry: Entry; r: number } => x.r !== null)
            .sort((a, b) => a.r - b.r)
            .map((x) => x.entry),
    [entries, typed],
  );
  const at = Math.min(active, rows.length - 1);
  /** A column for every pack something is sold in. */
  const packs = PACK_SIZES.filter((pack) => pack !== EACH && catalogue.products.some((p) => priceForPack(p, pack) !== null));

  useEffect(() => {
    body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at, typed]);

  const backToSearch = () => {
    setPicked(null);
    setTerm("");
    setActive(0);
    setWant(null);
    setTimeout(() => searchRef.current?.focus(), 0);
  };

  /** Back without adding: the search and the item chosen stay as they were. */
  const closeRow = () => {
    setPicked(null);
    setTimeout(() => searchRef.current?.select(), 0);
  };

  const wayOf = (product: Product): PackGrams => {
    const packs = packsOf(product);
    return want !== null && packs.includes(want) ? want : packs.includes(500) ? 500 : packs[0]!;
  };

  /** What Enter would take: a weight typed with the name if there is one, else the pack moved to. */
  const chosenOf = (product: Product): Way => {
    // A weight that is one of its packs is that pack; any other is weighed out.
    const pack = packsOf(product).find((p) => p !== EACH && p === asked.grams);
    return pack ?? (asked.grams && sellsLoose(product) ? "loose" : wayOf(product));
  };

  /** `straight`: onto the bill at once, without the row for changing pack and quantity. */
  const pick = (entry: Entry | undefined, straight = false) => {
    if (!entry) return;
    if (entry.kind !== "product") {
      setPicked(null);
      setTerm("");
      return onBox(entry.kind === "box" ? "special" : "mixed", entry.kind === "box" ? entry.box.id : null);
    }
    const product = entry.product;
    const way = chosenOf(product);
    const next: Picked = { product, way, qty: asked.qty ?? 1, grams: way === "loose" ? asked.grams : null };
    if (!straight) return setPicked(next);
    onAdd(lineOf(product, next.way, next.qty, next.grams));
    backToSearch();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // With Ctrl or Alt a key belongs to the screen's shortcuts.
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    const side = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const entry = rows[at];
    const input = event.currentTarget;
    // Only with the cursor at the end of what is typed: inside it, ← → move the cursor.
    const atEnd = input.selectionStart === input.value.length;
    if (step) {
      event.preventDefault();
      setActive(Math.max(0, Math.min(rows.length - 1, at + step)));
    } else if (side && !event.shiftKey && atEnd && entry?.kind === "product") {
      event.preventDefault();
      const packs = packsOf(entry.product);
      setWant(packs[(packs.indexOf(wayOf(entry.product)) + side + packs.length) % packs.length]!);
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(entry, event.shiftKey);
    } else if (event.key === "Escape") {
      event.preventDefault();
      backToSearch();
    }
  };

  /** Free to sell once this bill is taken too; red when there is none. `short`: inside a line of text, on a phone. */
  const free = (product: Product, short = false) => {
    const row = stock.get(product.id);
    if (!row) return <span className="text-slate-400">—</span>;
    const left = row.freeQty - (onBill.get(product.id) ?? 0);
    const low = row.minQty !== null && left < row.minQty;
    return (
      <span
        className={cn("font-semibold", left <= 0 ? "text-status-error-fg" : low ? "text-status-warning-fg" : "text-slate-700")}
        title={`${formatQty(row.onHandQty, row.unit)} in stock${row.blockedQty ? `, ${formatQty(row.blockedQty, row.unit)} set aside for orders` : ""}`}
      >
        {formatQty(Math.max(0, left), row.unit)}
        {short ? " free" : row.blockedQty ? <span className="block text-[11px] font-normal text-slate-500">{formatQty(row.blockedQty, row.unit)} set aside</span> : null}
      </span>
    );
  };

  const price = (paise: number, label: string, run: () => void, chosen: boolean) => (
    <button
      type="button"
      tabIndex={-1}
      title={`Add ${label}`}
      data-chosen={chosen || undefined}
      className={cn("rounded-md px-1.5 py-0.5 tabular-nums hover:bg-brand-100 hover:text-ink pointer-coarse:min-h-10", chosen && "bg-brand-200 font-semibold ring-2 ring-brand-600")}
      onClick={(e) => {
        e.stopPropagation();
        run();
      }}
    >
      {formatMoney(paise)}
    </button>
  );

  return (
    // Beside the bill the list fills the window, and gives up room to the chosen item instead of pushing the page down.
    <section className="min-w-0 space-y-2 lg:flex lg:max-h-[calc(100dvh-7.5rem)] lg:flex-col">
      <div className="relative">
        <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500" />
        <input
          ref={searchRef}
          className="input pr-16 pl-9"
          aria-label="Find an item"
          placeholder="Code or name of a sweet, box or drink…"
          autoComplete="off"
          spellCheck={false}
          autoFocus={hasMouse()}
          enterKeyHint="search"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setActive(0);
            setPicked(null);
          }}
          onKeyDown={onKeyDown}
        />
        <Kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 pointer-coarse:hidden">{keyLabel("alt+a")}</Kbd>
      </div>

      {picked ? (
        <AddRow
          key={`${picked.product.id}:${picked.way}:${picked.qty}`}
          {...picked}
          catalogue={catalogue}
          onAdd={(line) => {
            onAdd(line);
            backToSearch();
          }}
          onClose={closeRow}
        />
      ) : null}

      <div className="table-card max-h-[38dvh] overflow-y-auto lg:max-h-none lg:min-h-48 lg:flex-1">
        <table className="table-quiet">
          <thead className="sticky top-0 z-10 bg-surface">
            <tr>
              <th>Item</th>
              {packs.map((pack) => (
                <th key={pack} className={cn("!text-right", pack !== 500 && pack !== 1000 && "max-sm:hidden")}>
                  {packLabel(pack)}
                </th>
              ))}
              <th className="!text-right">Each</th>
              <th className={cn("!text-right", FREE_COLUMN)}>Free now</th>
            </tr>
          </thead>
          <tbody ref={body}>
            {rows.map((entry, i) => (
              <tr key={entry.key} aria-selected={i === at} className="cursor-pointer" onClick={() => pick(entry)}>
                <td className="min-w-32">
                  {entry.code ? <span className="mr-1.5 rounded bg-slate-100 px-1 text-[11px] font-medium text-slate-600 tabular-nums">{entry.code}</span> : null}
                  <span className="font-medium">{entry.name}</span>
                  <span className="block text-xs text-slate-500">
                    {entry.kind === "box" ? `Special box · ${entry.box.pieces} pc` : entry.group}
                    {entry.kind === "product" && stock.has(entry.product.id) ? <span className={FREE_INLINE}> · {free(entry.product, true)}</span> : null}
                  </span>
                </td>
                {packs.map((pack) => {
                  const paise = entry.kind === "product" ? priceForPack(entry.product, pack) : null;
                  return (
                    <td key={pack} className={cn("text-right whitespace-nowrap", pack !== 500 && pack !== 1000 && "max-sm:hidden")}>
                      {entry.kind === "product" && paise !== null
                        ? price(paise, `${entry.name} ${packLabel(pack)}`, () => onAdd(lineOf(entry.product, pack, asked.qty ?? 1, null)), i === at && chosenOf(entry.product) === pack)
                        : null}
                    </td>
                  );
                })}
                <td className="text-right whitespace-nowrap">
                  {entry.kind === "product" && entry.product.priceEachPaise !== null
                    ? price(entry.product.priceEachPaise, entry.name, () => onAdd(lineOf(entry.product, EACH, asked.qty ?? 1, null)), i === at && chosenOf(entry.product) === EACH)
                    : entry.kind === "box"
                      ? price(entry.box.pricePaise, entry.name, () => pick(entry), i === at)
                      : null}
                </td>
                <td className={cn("text-right whitespace-nowrap tabular-nums", FREE_COLUMN)}>{entry.kind === "product" ? free(entry.product) : <span className="text-slate-400">—</span>}</td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={packs.length + 3} className="py-6 text-center text-slate-500">
                  Nothing matches “{term.trim()}”
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 pointer-coarse:hidden">
        <span>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> item
        </span>
        <span>
          <Kbd>←</Kbd> <Kbd>→</Kbd> pack
        </span>
        <span>
          <Kbd>{keyLabel("enter")}</Kbd> quantity
        </span>
        <span>
          <Kbd>{keyLabel("shift+enter")}</Kbd> add {asked.qty ?? 1} at once
        </span>
        <span>
          Type <b>3*</b> for how many, <b>750g</b> for loose
        </span>
      </p>
    </section>
  );
}

/** The chosen item: which pack (or what weight), and how many. Opens at the quantity. */
function AddRow({ product, way: asWay, qty: asQty, grams: asGrams, catalogue, onAdd, onClose }: Picked & { catalogue: Catalogue; onAdd: (line: OrderLine) => void; onClose: () => void }) {
  const ways: Way[] = [...packsOf(product), ...(sellsLoose(product) ? (["loose"] as const) : [])];
  const [way, setWay] = useState<Way>(asWay);
  const [weight, setWeight] = useState(asGrams ? String(asGrams) : "");
  const [qty, setQty] = useState(String(asQty));
  const group = useRef<HTMLDivElement>(null);
  const weightBox = useRef<HTMLInputElement>(null);
  const qtyBox = useRef<HTMLInputElement>(null);

  const later = (run: () => void) => setTimeout(run, 0);
  const toQty = () => later(() => qtyBox.current?.select());
  const choose = (next: Way) => {
    setWay(next);
    if (next === "loose" && !parseWeight(weight)) later(() => weightBox.current?.select());
    else toQty();
  };

  useEffect(() => {
    if (asWay === "loose" && !asGrams) weightBox.current?.select();
    else qtyBox.current?.select();
  }, []);

  const grams = parseWeight(weight);
  const sizes = catalogue.packSizes ?? [];
  const boxes = Math.min(5000, Number(qty) || 1);
  const line = lineOf(product, way, boxes, grams);
  const amount = way === "loose" && !grams ? null : priceLines([line], catalogue)[0]!.unitPricePaise * boxes;
  const submit = () => {
    if (way === "loose" && !grams) return weightBox.current?.focus();
    onAdd(line);
  };
  const stepQty = (step: number) => {
    setQty(String(Math.max(1, Math.min(5000, boxes + step))));
    if (document.activeElement === qtyBox.current) toQty();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      return onClose();
    }
    const inWeight = event.target === weightBox.current;
    const side = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const up = { ArrowUp: 1, ArrowDown: -1, "+": 1, "-": -1 }[event.key];
    // In a weight already typed ← → move the cursor.
    if (side && !(inWeight && weight)) {
      event.preventDefault();
      choose(ways[(ways.indexOf(way) + side + ways.length) % ways.length]!);
    } else if (up) {
      event.preventDefault();
      if (inWeight) setWeight(String(stepSize(sizes, grams, up > 0) ?? weight));
      else stepQty(up);
    } else if (event.key === "Enter" && inWeight) {
      event.preventDefault();
      if (grams) toQty();
    } else if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="rise-in rounded-card bg-brand-50 p-2.5 ring-1 ring-brand-300" onKeyDown={onKeyDown} role="group" aria-label={`Add ${product.name}`}>
      <p className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
        <span>{product.name}</span>
        <span className="text-xs font-normal text-slate-500 pointer-coarse:hidden">← → pack · ↑ ↓ how many · Enter adds · Esc goes back</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div ref={group} role="radiogroup" aria-label="How it is wanted" className="flex flex-wrap gap-1">
          {ways.map((w) => (
            <button
              key={w}
              type="button"
              role="radio"
              aria-checked={way === w}
              tabIndex={way === w ? 0 : -1}
              onClick={() => choose(w)}
              className={cn("flex items-center gap-1.5 rounded-control border px-2.5 py-1.5 text-sm pointer-coarse:min-h-11", way === w ? "border-brand-600 bg-brand-200 font-semibold" : "border-border-control bg-surface")}
            >
              {w === "loose" ? "Loose" : packName(w, product)}
              <span className="text-xs font-normal text-slate-600 tabular-nums">{w === "loose" ? `${formatMoney(pricePerKg(product))}/kg` : formatMoney(priceForPack(product, w))}</span>
            </button>
          ))}
        </div>
        {way === "loose" ? (
          <label className="flex items-center gap-1.5 text-sm">
            Weight
            <input ref={weightBox} className="input w-28" placeholder="350 or 1.5 kg" value={weight} onChange={(e) => setWeight(e.target.value)} />
            <span className="min-w-14 text-xs font-semibold text-slate-600">{grams ? formatWeight(grams) : weight ? "?" : "g or kg"}</span>
          </label>
        ) : null}
        <label className="flex items-center gap-1.5 text-sm">
          Qty
          <input
            ref={qtyBox}
            className="input w-16 text-center font-semibold tabular-nums"
            inputMode="numeric"
            value={qty}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <Button type="button" className="ml-auto" onClick={submit}>
          Add {amount === null ? "" : formatMoney(amount)}
        </Button>
      </div>
      {way === "loose" ? (
        <SizeChips
          className="mt-2"
          sizes={sizes}
          grams={grams}
          onPick={(picked) => {
            setWeight(String(picked));
            toQty();
          }}
        />
      ) : null}
    </div>
  );
}
