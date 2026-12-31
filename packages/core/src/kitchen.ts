/** The Production Packing Sheet: every confirmed order of one day, added up per sweet and format. */
import type { BoxType, Catalogue, OrderLine, ProductionSheet, SheetRow } from "./types";

type Totals = Pick<ProductionSheet, "rows" | "specialBoxes" | "totalBoxes" | "totalPieces" | "totalWeightGrams">;

export function buildSheetTotals(orders: readonly { lines: readonly OrderLine[] }[], catalogue: Catalogue): Totals {
  const products = new Map(catalogue.products.map((p) => [p.id, p]));
  const boxTypes = new Map<string, BoxType>(catalogue.boxTypes.map((b) => [b.id, b]));
  const rows = new Map<string, SheetRow>();
  const special = new Map<string, { boxName: string; boxes: number; pieces: number }>();
  let boxes = 0;

  const row = (productId: string): SheetRow => {
    let r = rows.get(productId);
    if (!r) {
      const p = products.get(productId);
      r = {
        productId,
        code: p?.code ?? "",
        name: p?.name ?? "Unknown sweet",
        category: p?.category ?? "other",
        boxes250: 0,
        boxes300: 0,
        boxes500: 0,
        boxes1000: 0,
        boxesEach: 0,
        mixed: [],
        mixedGrams: 0,
        looseGrams: 0,
        special: [],
        specialPieces: 0,
        weightGrams: 0,
      };
      rows.set(productId, r);
    }
    return r;
  };

  for (const order of orders) {
    for (const line of order.lines) {
      boxes += line.boxes;

      if (line.kind === "loose" && line.productId) {
        const r = row(line.productId);
        const grams = (line.grams ?? 0) * line.boxes;
        r.looseGrams += grams;
        r.weightGrams += grams;
      } else if (line.kind === "single" && line.productId && line.packGrams !== null) {
        const r = row(line.productId);
        const column = ({ 0: "boxesEach", 250: "boxes250", 300: "boxes300", 500: "boxes500", 1000: "boxes1000" } as const)[line.packGrams];
        r[column] += line.boxes;
        r.weightGrams += line.packGrams * line.boxes;
      } else if (line.kind === "mixed" && line.packGrams && line.varieties.length) {
        const portionGrams = line.packGrams / line.varieties.length;
        for (const v of line.varieties) {
          const r = row(v.productId);
          const entry = r.mixed.find((m) => m.portionGrams === portionGrams);
          if (entry) entry.portions += line.boxes;
          else r.mixed.push({ portionGrams, portions: line.boxes });
          r.mixedGrams += portionGrams * line.boxes;
          r.weightGrams += portionGrams * line.boxes;
        }
      } else if (line.kind === "special") {
        const box = line.boxTypeId ? boxTypes.get(line.boxTypeId) : undefined;
        const boxName = box?.name ?? "Special box";
        const total = special.get(boxName) ?? { boxName, boxes: 0, pieces: 0 };
        total.boxes += line.boxes;
        for (const v of line.varieties) {
          const pieces = (v.pieces ?? 0) * line.boxes;
          total.pieces += pieces;
          const r = row(v.productId);
          const entry = r.special.find((s) => s.boxName === boxName);
          if (entry) entry.pieces += pieces;
          else r.special.push({ boxName, pieces });
          r.specialPieces += pieces;
        }
        special.set(boxName, total);
      }
    }
  }

  const list = [...rows.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  for (const r of list) r.mixed.sort((a, b) => a.portionGrams - b.portionGrams);
  return {
    rows: list,
    specialBoxes: [...special.values()].sort((a, b) => a.boxName.localeCompare(b.boxName)),
    totalBoxes: boxes,
    totalPieces: list.reduce((s, r) => s + r.specialPieces, 0),
    totalWeightGrams: list.reduce((s, r) => s + r.weightGrams, 0),
  };
}
