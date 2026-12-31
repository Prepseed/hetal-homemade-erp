/**
 * The order rules from the brief, as pure functions. The form calls them while staff type; the server calls the
 * same ones before saving, so the two can never disagree.
 */
import { CATEGORIES, EACH, MIXED_PACKS, PACK_SIZES, SWEET_CATEGORIES, type PackGrams } from "./constants";
import { addDays, formatWeight, packLabel } from "./format";
import type { BoxType, Catalogue, Offer, OrderLine, PricedLine, Product, Settings, Variety } from "./types";

export interface LineIssue {
  /** Index of the line, or -1 for the order as a whole. */
  line: number;
  message: string;
}

export function totalBoxes(lines: readonly Pick<OrderLine, "boxes">[]): number {
  return lines.reduce((sum, l) => sum + (Number.isFinite(l.boxes) ? l.boxes : 0), 0);
}

/** How many varieties a mixed box of this weight may hold. */
export function mixedVarietyCounts(pack: PackGrams): number[] {
  return pack === 1000 ? [2, 4] : [2];
}

export function priceForPack(product: Product, pack: PackGrams): number | null {
  const prices = { 0: product.priceEachPaise, 250: product.price250Paise, 300: product.price300Paise, 500: product.price500Paise, 1000: product.price1000Paise };
  return prices[pack] ?? null;
}

/** The packs this item is sold in; `EACH` for one sold by the piece. */
export const packsOf = (product: Product): PackGrams[] => PACK_SIZES.filter((pack) => priceForPack(product, pack) !== null);

export const isSweet = (product: Product) => SWEET_CATEGORIES.includes(product.category);

/** What a kilo costs, worked out from the largest pack it is sold in; null for an item not sold by weight. */
export function pricePerKg(product: Product): number | null {
  if (product.price1000Paise !== null) return product.price1000Paise;
  if (product.price500Paise !== null) return product.price500Paise * 2;
  if (product.price250Paise !== null) return product.price250Paise * 4;
  return product.price300Paise === null ? null : Math.round((product.price300Paise * 1000) / 300);
}

/** The rows a special box starts with: the shop's usual assortment where it has one, ready to be changed. */
export function boxRows(box: BoxType, catalogue: Catalogue): Variety[] {
  if (box.varietyCount) {
    const each = box.piecesPerVariety ?? Math.floor(box.pieces / box.varietyCount);
    const usual = (box.contents ?? []).filter((id) => catalogue.products.some((p) => p.id === id && p.isActive));
    return Array.from({ length: box.varietyCount }, (_, i) => ({ productId: usual[i] ?? "", pieces: each }));
  }
  return [{ productId: "", pieces: box.pieces }];
}

function varietyError(varieties: Variety[]): string | null {
  if (varieties.some((v) => !v.productId)) return "Choose every variety";
  if (new Set(varieties.map((v) => v.productId)).size !== varieties.length) return "The same variety is chosen twice";
  return null;
}

export function validateLines(lines: readonly OrderLine[], catalogue: Catalogue, settings: Pick<Settings, "mixed250MoreThanBoxes">): LineIssue[] {
  const issues: LineIssue[] = [];
  if (lines.length === 0) return [{ line: -1, message: "Add at least one item" }];
  const products = new Map(catalogue.products.map((p) => [p.id, p]));
  const boxTypes = new Map(catalogue.boxTypes.map((b) => [b.id, b]));
  const orderBoxes = totalBoxes(lines);

  lines.forEach((line, i) => {
    const fail = (message: string) => issues.push({ line: i, message });
    if (!Number.isInteger(line.boxes) || line.boxes < 1) return fail("Enter the number of boxes");

    if (line.kind === "loose") {
      const product = line.productId ? products.get(line.productId) : undefined;
      if (!product) return fail("Choose a sweet");
      if (pricePerKg(product) === null) return fail(`${product.name} is not sold by weight`);
      if (!line.grams || line.grams < 1) return fail("Enter the weight");
      return;
    }

    if (line.kind === "single") {
      const product = line.productId ? products.get(line.productId) : undefined;
      if (!product) return fail("Choose a sweet");
      if (line.packGrams === null) return fail("Choose the pack weight");
      if (priceForPack(product, line.packGrams) === null) {
        return fail(`${product.name} is not sold ${line.packGrams === EACH ? "by the piece" : `in ${packLabel(line.packGrams)}`}`);
      }
      return;
    }

    if (line.kind === "mixed") {
      const pack = line.packGrams;
      if (!pack || !(MIXED_PACKS as readonly number[]).includes(pack)) return fail("Choose 250 g, 500 g or 1 kg for a mixed box");
      if (pack === 250 && orderBoxes <= settings.mixed250MoreThanBoxes) {
        return fail(`Mixing in 250 g boxes needs more than ${settings.mixed250MoreThanBoxes} boxes on the order (now ${orderBoxes})`);
      }
      const allowed = mixedVarietyCounts(pack);
      if (!allowed.includes(line.varieties.length)) return fail(`A mixed ${packLabel(pack)} box takes ${allowed.join(" or ")} varieties`);
      const err = varietyError(line.varieties);
      if (err) return fail(err);
      for (const v of line.varieties) {
        const product = products.get(v.productId);
        if (!product) return fail("A chosen variety is no longer available");
        if (!isSweet(product)) return fail(`${product.name} cannot go in a mixed box`);
        if (priceForPack(product, pack) === null) return fail(`${product.name} is not sold in ${packLabel(pack)}`);
      }
      return;
    }

    const box = line.boxTypeId ? boxTypes.get(line.boxTypeId) : undefined;
    if (!box) return fail("Choose the box type");
    if (line.varieties.length === 0) return fail("Choose the varieties");
    const err = varietyError(line.varieties);
    if (err) return fail(err);
    if (box.varietyCount !== null && line.varieties.length !== box.varietyCount) return fail(`${box.name} takes exactly ${box.varietyCount} varieties`);
    for (const v of line.varieties) {
      const product = products.get(v.productId);
      if (!product) return fail("A chosen variety is no longer available");
      if (!isSweet(product)) return fail(`${product.name} cannot go in a ${box.name}`);
      if (box.allowedCategory && product.category !== box.allowedCategory) return fail(`${box.name} takes only ${box.allowedCategory} varieties`);
      if (!v.pieces || v.pieces < 1) return fail("Enter the pieces of every variety");
      if (box.piecesPerVariety !== null && v.pieces !== box.piecesPerVariety) return fail(`${box.name} takes ${box.piecesPerVariety} pieces of each variety`);
    }
    const pieces = line.varieties.reduce((sum, v) => sum + (v.pieces ?? 0), 0);
    if (pieces !== box.pieces) return fail(`${box.name} holds ${box.pieces} pieces (now ${pieces})`);
  });

  return issues;
}

/** Unit price of one box. A mixed box costs the average of its varieties at that pack weight. */
export function unitPrice(line: OrderLine, catalogue: Catalogue): number {
  const products = new Map(catalogue.products.map((p) => [p.id, p]));
  if (line.kind === "special") return catalogue.boxTypes.find((b) => b.id === line.boxTypeId)?.pricePaise ?? 0;
  if (line.kind === "loose") {
    const product = products.get(line.productId ?? "");
    return Math.round((((product && pricePerKg(product)) ?? 0) * (line.grams ?? 0)) / 1000);
  }
  if (line.packGrams === null) return 0;
  const ids = line.kind === "single" ? [line.productId ?? ""] : line.varieties.map((v) => v.productId);
  const prices = ids.map((id) => {
    const p = products.get(id);
    return p ? (priceForPack(p, line.packGrams as PackGrams) ?? 0) : 0;
  });
  return prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0;
}

export function describeLine(line: OrderLine, catalogue: Catalogue): { title: string; detail: string } {
  const name = (id: string | null) => catalogue.products.find((p) => p.id === id)?.name ?? "Unknown sweet";
  if (line.kind === "loose") return { title: `${name(line.productId)} ${formatWeight(line.grams ?? 0)}`, detail: "Loose" };
  if (line.kind === "single" && line.packGrams === EACH) {
    return { title: name(line.productId), detail: catalogue.products.find((p) => p.id === line.productId)?.unitLabel ?? "" };
  }
  if (line.kind === "single") return { title: `${name(line.productId)} ${line.packGrams ? packLabel(line.packGrams) : ""}`.trim(), detail: "" };
  if (line.kind === "mixed") {
    const portion = line.packGrams && line.varieties.length ? line.packGrams / line.varieties.length : 0;
    return {
      title: `Mixed box ${line.packGrams ? packLabel(line.packGrams) : ""}`.trim(),
      detail: line.varieties.map((v) => `${name(v.productId)} ${Number(portion.toFixed(1))} g`).join(", "),
    };
  }
  const box: BoxType | undefined = catalogue.boxTypes.find((b) => b.id === line.boxTypeId);
  return { title: box?.name ?? "Special box", detail: line.varieties.map((v) => `${name(v.productId)} × ${v.pieces ?? 0}`).join(", ") };
}

/** Same sweets, same box, same weight: the price agreed at booking is kept when such a line is amended. */
export function compositionKey(line: OrderLine): string {
  const varieties = [...line.varieties].map((v) => `${v.productId}:${v.pieces ?? ""}`).sort();
  return [line.kind, line.productId ?? "", line.boxTypeId ?? "", line.packGrams ?? "", ...(line.kind === "loose" ? [line.grams ?? ""] : []), ...varieties].join("|");
}

/** What an offer takes off one box at this list price. */
export function offerCut(offer: Pick<Offer, "kind" | "value">, listPaise: number): number {
  const cut = offer.kind === "percent" ? Math.round((listPaise * offer.value) / 100) : offer.value;
  return Math.min(Math.max(cut, 0), listPaise);
}

export function offerApplies(offer: Offer, line: OrderLine, catalogue: Catalogue): boolean {
  if (offer.scope === "all") return true;
  if (offer.scope === "box") return line.kind === "special" && line.boxTypeId === offer.targetId;
  const one = line.kind === "single" || line.kind === "loose";
  // A sum off "each box" says nothing about a weighed amount: only percentages apply to loose sales.
  if (line.kind === "loose" && offer.kind !== "percent") return false;
  if (offer.scope === "product") return one && line.productId === offer.targetId;
  // By category: every sweet in the box has to belong to it.
  const ids = one ? [line.productId] : line.varieties.map((v) => v.productId);
  return ids.length > 0 && ids.every((id) => catalogue.products.find((p) => p.id === id)?.category === offer.category);
}

/** Offers never stack: the one that takes the most off counts. An offer with a code counts only where that code is typed. */
export function bestOffer(line: OrderLine, listPaise: number, catalogue: Catalogue, coupon = ""): Offer | null {
  let best: Offer | null = null;
  let most = 0;
  for (const offer of catalogue.offers ?? []) {
    if (offer.code && offer.code !== coupon) continue;
    const cut = offerCut(offer, listPaise);
    // Level with an offer that applies by itself, the coupon is the one recorded.
    const better = cut > most || (cut > 0 && cut === most && Boolean(offer.code) && !best?.code);
    if (better && offerApplies(offer, line, catalogue)) [best, most] = [offer, cut];
  }
  return best;
}

/** How a line's price was set by hand, "" when it was not. */
const setByHand = (line: OrderLine) => (line.complimentary ? "free" : line.ownPricePaise ? `own ${line.ownPricePaise}` : "");
const howPriced = (line: OrderLine) => `${compositionKey(line)}|${setByHand(line)}`;

/**
 * Prices each line. A line given free costs nothing and one with its own price costs that: no offer or coupon goes on
 * top, and the list price is kept beside it. `previous` is what was booked before; `coupon` is the code typed.
 */
export function priceLines(lines: readonly OrderLine[], catalogue: Catalogue, previous: readonly PricedLine[] = [], coupon = ""): PricedLine[] {
  // The same goods priced the same way keep what was agreed...
  const agreed = new Map(previous.map((l) => [howPriced(l), l]));
  // ...and the list price booked for them holds however they are priced now.
  const booked = new Map(previous.map((l) => [compositionKey(l), bookedListPrice(l)]));
  return lines.map((line) => {
    // A line may arrive already priced: its figures are worked out again, never taken on trust.
    const { unitPricePaise: _u, listPricePaise: _l, offerId: _o, offerName: _n, coupon: _c, priceBy: _b, complimentary, ownPricePaise, ...bare } = line as PricedLine;
    const base = { ...bare, ...describeLine(line, catalogue) };
    const kept = agreed.get(howPriced(line));
    const list = kept ? bookedListPrice(kept) : (booked.get(compositionKey(line)) ?? unitPrice(line, catalogue));
    if (complimentary) return { ...base, complimentary: true, listPricePaise: list, unitPricePaise: 0 };
    if (ownPricePaise) return { ...base, ownPricePaise, listPricePaise: list, unitPricePaise: ownPricePaise };
    const offer = bestOffer(line, list, catalogue, coupon);
    // A coupon typed while amending reaches lines already booked, and one taken off leaves them.
    if (kept && (!kept.coupon || kept.coupon === coupon) && !(offer?.code && list - offerCut(offer, list) < kept.unitPricePaise)) {
      return {
        ...base,
        unitPricePaise: kept.unitPricePaise,
        ...(kept.listPricePaise === undefined ? {} : { listPricePaise: kept.listPricePaise }),
        ...(kept.offerId ? { offerId: kept.offerId, offerName: kept.offerName } : {}),
        ...(kept.coupon ? { coupon: kept.coupon } : {}),
      };
    }
    return {
      ...base,
      listPricePaise: list,
      unitPricePaise: offer ? list - offerCut(offer, list) : list,
      ...(offer ? { offerId: offer.id, offerName: offer.name, ...(offer.code ? { coupon: offer.code } : {}) } : {}),
    };
  });
}

/** Who gave a line free or typed its price: the same name while that stands, else whoever is saving now. */
export function stampPrices(lines: readonly PricedLine[], before: readonly PricedLine[], by: string): PricedLine[] {
  const was = new Map(before.map((l) => [l.id, l]));
  return lines.map((line) => {
    if (!setByHand(line)) return line;
    const old = was.get(line.id);
    return { ...line, priceBy: (old && setByHand(old) === setByHand(line) && old.priceBy) || by };
  });
}

/** The list price a line was booked at. Lines booked before offers existed carry only what was charged. */
export const bookedListPrice = (line: PricedLine) => line.listPricePaise ?? line.unitPricePaise;

/** The list price has moved since this line was booked. A line free, or priced by hand, has nothing to chase. */
export function priceMoved(line: PricedLine, catalogue: Catalogue): boolean {
  if (setByHand(line)) return false;
  const now = unitPrice(line, catalogue);
  return now > 0 && now !== bookedListPrice(line);
}

/** What offers took off these lines. */
export const offerSavings = (lines: readonly PricedLine[]) => lines.reduce((sum, l) => sum + (setByHand(l) ? 0 : (bookedListPrice(l) - l.unitPricePaise) * l.boxes), 0);

/** Every line is given free: nothing is charged, delivery included. */
export const whollyFree = (lines: readonly Pick<OrderLine, "complimentary">[]) => lines.length > 0 && lines.every((l) => l.complimentary);

/** The list value of what is given free. */
export const freeValue = (lines: readonly PricedLine[]) => lines.reduce((sum, l) => sum + (l.complimentary ? bookedListPrice(l) * l.boxes : 0), 0);

/** Sold at a typed price that is not the list price. (A delivery platform's prices are their own list price.) */
export const hasOwnPrice = (line: PricedLine) => !line.complimentary && Boolean(line.ownPricePaise) && line.unitPricePaise !== bookedListPrice(line);

/** What own prices took off the list value; below zero when they added to it. */
export const ownPriceSaving = (lines: readonly PricedLine[]) => lines.reduce((sum, l) => sum + (hasOwnPrice(l) ? (bookedListPrice(l) - l.unitPricePaise) * l.boxes : 0), 0);

export function itemsTotal(lines: readonly Pick<PricedLine, "unitPricePaise" | "boxes">[]): number {
  return lines.reduce((sum, l) => sum + l.unitPricePaise * l.boxes, 0);
}

/** Needed today (or within `lateOrderDays`): production and management must both approve. */
export function isLateRequest(requiredDate: string, today: string, lateOrderDays: number): boolean {
  return requiredDate <= addDays(today, lateOrderDays);
}

export function isKnownCategory(value: string): boolean {
  return (CATEGORIES as readonly string[]).includes(value);
}
