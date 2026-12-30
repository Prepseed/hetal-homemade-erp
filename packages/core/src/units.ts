/**
 * Quantities are whole numbers of a base unit (grams, millilitres, pieces), so stock never drifts by fractions. People
 * read and type them in kg, litres and pieces.
 */
export const UNIT_KINDS = ["weight", "volume", "count"] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];
export const UNIT_KIND_LABELS: Record<UnitKind, string> = { weight: "By weight (kg)", volume: "By volume (litres)", count: "By count (pieces)" };

/** The unit typed and priced in: ₹ per kg, per litre, per piece. */
export const DISPLAY_UNIT: Record<UnitKind, string> = { weight: "kg", volume: "L", count: "pcs" };
/** What a price is "per": ₹500/kg, ₹10/pc. */
export const perUnit = (unit: UnitKind): string => (unit === "count" ? "pc" : DISPLAY_UNIT[unit]);
export const BASE_PER_UNIT: Record<UnitKind, number> = { weight: 1000, volume: 1000, count: 1 };

export const toBase = (value: number, unit: UnitKind): number => Math.round(value * BASE_PER_UNIT[unit]);
export const fromBase = (qty: number, unit: UnitKind): number => qty / BASE_PER_UNIT[unit];

/** "1.25 kg", "750 g", "2 L", "1 pc", "12 pcs". */
export function formatQty(qty: number, unit: UnitKind): string {
  const n = (value: number, digits: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(value);
  if (unit === "count") return `${n(qty, 0)} ${Math.abs(qty) === 1 ? "pc" : "pcs"}`;
  if (Math.abs(qty) >= 1000 || qty === 0) return `${n(qty / 1000, 3)} ${unit === "weight" ? "kg" : "L"}`;
  return `${n(qty, 0)} ${unit === "weight" ? "g" : "ml"}`;
}

/** The price of one display unit, from what a quantity cost. */
export const ratePerUnit = (costPaise: number, qty: number, unit: UnitKind): number => (qty ? Math.round((costPaise * BASE_PER_UNIT[unit]) / qty) : 0);
/** What a quantity costs at a price per display unit. */
export const amountFor = (qty: number, ratePaise: number, unit: UnitKind): number => Math.round((qty * ratePaise) / BASE_PER_UNIT[unit]);
