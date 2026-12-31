/** Three sales reports: advance and pending order by order, what sold by pack size, and sales against purchases month by month. */
import type { Fulfilment, OrderStatus } from "./constants";

/** Which date of an order the period is matched against. */
export type OrderDateBasis = "required" | "booked";

export interface AdvanceRow {
  ref: string;
  orderNo: string;
  bookedDate: string;
  requiredDate: string;
  requiredTime: string;
  /** The company billed, else the customer. */
  account: string;
  /** Who takes it, when that is someone else than the account; "" otherwise. */
  contact: string;
  phone: string;
  contactPhone: string;
  fulfilment: Fulfilment;
  status: OrderStatus;
  totalPaise: number;
  /** Money received, less money handed back. */
  advancePaise: number;
  /** Taken off by credit notes. */
  returnedPaise: number;
  pendingPaise: number;
}

/**
 * `GET /api/reports/advance?from&to&by=required|booked` (permission `reports`). Every booked order that is not cancelled, whatever
 * stage it is at; a draft counts once money has been taken on it. Counter bills are not orders here.
 */
export interface AdvanceReport {
  from: string;
  to: string;
  by: OrderDateBasis;
  rows: AdvanceRow[];
}

export interface PackItem {
  key: string;
  ref: string;
  kind: "product" | "box";
  name: string;
  /** The sweet's short code; "" when it has none (special boxes have none). */
  code: string;
  /** Packs sold of each weight in `PackReport.sizes`, by grams. */
  packs: Record<number, number>;
  /** Sold by the piece. */
  pieceQty: number;
  /** Sold by weight in packs of no usual size. */
  otherGrams: number;
  /** Its share of mixed boxes. */
  mixedGrams: number;
  /** Pieces that went into special boxes (for a special box: pieces in it). */
  specialPieces: number;
  /** Packs and boxes of this item: its own, not the mixed or special boxes it went into. */
  boxes: number;
  weightGrams: number;
  valuePaise: number;
}

export interface PackTotal {
  /** Grams as text, or "each", "other", "mixed", "special". */
  key: string;
  /** Null when it is not one weight. */
  grams: number | null;
  packs: number;
  weightGrams: number;
  valuePaise: number;
}

/** `GET /api/reports/packs?from&to` (permission `reports`). Confirmed orders by required date; values after discounts, without delivery fees. */
export interface PackReport {
  from: string;
  to: string;
  /** The pack weights sold in the period, smallest first: one column each. */
  sizes: number[];
  items: PackItem[];
  totals: PackTotal[];
}

export interface MonthRow {
  /** `YYYY-MM`, April first. */
  month: string;
  orders: number;
  salesPaise: number;
  salesReturnPaise: number;
  purchasePaise: number;
  purchaseReturnPaise: number;
}

/**
 * `GET /api/reports/monthly?fy=2026` (permission `reports`). The financial year from 1 April of `fy`. Sales: confirmed orders by required
 * date. Purchases: goods received, by the supplier's bill date. Both GST included; returns are by the date of the note.
 */
export interface MonthlyReport {
  fy: number;
  months: MonthRow[];
}

/** The year a date's financial year began in: March 2027 belongs to 2026. */
export const financialYearOf = (date: string) => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
/** `2026-27` */
export const financialYearLabel = (fy: number) => `${fy}-${String((fy + 1) % 100).padStart(2, "0")}`;
