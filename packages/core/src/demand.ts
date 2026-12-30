/** What order lines take out of stock: finished goods by weight or count, and the packing around them. */
import type { UnitKind } from "./units";
import type { Catalogue, OrderLine, Product } from "./types";

/** An item sold only by the piece is counted; everything else is weighed. */
export function stockUnit(product: Pick<Product, "price250Paise" | "price300Paise" | "price500Paise" | "price1000Paise" | "priceEachPaise">): UnitKind {
  const weighed = [product.price250Paise, product.price300Paise, product.price500Paise, product.price1000Paise].some((p) => p !== null);
  return !weighed && product.priceEachPaise !== null ? "count" : "weight";
}

export interface Needs {
  /** Base units (grams or pieces) by product id. */
  qty: Map<string, number>;
  /** Weighed items ordered by the piece whose "pieces per 250 g" is not filled in: their weight is not known. */
  unweighed: Set<string>;
}

/** Finished goods these lines take. */
export function orderNeeds(lines: readonly OrderLine[], catalogue: Catalogue): Needs {
  const products = new Map(catalogue.products.map((p) => [p.id, p]));
  const qty = new Map<string, number>();
  const unweighed = new Set<string>();
  const add = (id: string, amount: number) => qty.set(id, (qty.get(id) ?? 0) + Math.round(amount));
  /** So many pieces of an item, in its stock unit. */
  const pieces = (id: string, count: number) => {
    const product = products.get(id);
    if (!product) return;
    if (stockUnit(product) === "count") add(id, count);
    else if (product.piecesPer250g) add(id, (count * 250) / product.piecesPer250g);
    else unweighed.add(id);
  };

  for (const line of lines) {
    if (line.kind === "loose") {
      if (line.productId) add(line.productId, (line.grams ?? 0) * line.boxes);
    } else if (line.kind === "single") {
      if (!line.productId || line.packGrams === null) continue;
      if (line.packGrams === 0) pieces(line.productId, line.boxes);
      else add(line.productId, line.packGrams * line.boxes);
    } else if (line.kind === "mixed") {
      if (!line.packGrams || !line.varieties.length) continue;
      for (const v of line.varieties) add(v.productId, (line.packGrams / line.varieties.length) * line.boxes);
    } else {
      for (const v of line.varieties) pieces(v.productId, (v.pieces ?? 0) * line.boxes);
    }
  }
  return { qty, unweighed };
}

/** The boxes used, by which packing BOM covers them: "pack:250", "pack:loose" or "box:<box type id>". */
export function packingNeeds(lines: readonly OrderLine[]): Map<string, number> {
  const boxes = new Map<string, number>();
  for (const line of lines) {
    const key =
      line.kind === "special" ? (line.boxTypeId ? `box:${line.boxTypeId}` : "") : line.kind === "loose" ? "pack:loose" : line.packGrams ? `pack:${line.packGrams}` : "";
    if (key) boxes.set(key, (boxes.get(key) ?? 0) + line.boxes);
  }
  return boxes;
}

/** "250 g box", "Loose sale bag", or the box type's name. */
export function packKeyLabel(key: string, catalogue: Pick<Catalogue, "boxTypes">): string {
  if (key === "pack:loose") return "Loose sale bag";
  if (key.startsWith("box:")) return catalogue.boxTypes.find((b) => b.id === key.slice(4))?.name ?? "Special box";
  const grams = Number(key.slice(5));
  return grams === 1000 ? "1 kg box" : `${grams} g box`;
}
