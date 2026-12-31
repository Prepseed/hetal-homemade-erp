/**
 * Swiggy and Zomato. An order from one is billed at the counter at what the platform shows for it, not at the shop's
 * prices; the platform pays the shop later, less its commission. No money is taken at the counter.
 */
import { z } from "zod";
import { PLATFORMS, type Platform } from "./constants";
import type { PricedLine } from "./types";

/** The platform's order number as it is kept, so the same one typed twice is seen to be the same. */
export const platformOrderId = (typed: string) => typed.replace(/[\s#]/g, "").toUpperCase();

/** What a counter bill sold through a platform says (`platform` of `POST /api/pos/bills`). */
export const platformSaleSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    orderId: z
      .string()
      .transform(platformOrderId)
      .pipe(
        z
          .string()
          .min(3, "Enter the platform's order ID")
          .max(40, "That order ID is too long")
          .regex(/^[A-Z0-9/_-]+$/, "Use only letters, numbers and dashes"),
      ),
    parcelPaise: z.number().int().min(0).max(10_000_000).default(0),
    /** What the platform shows for the whole order, parcel charge included. */
    amountPaise: z.number().int().positive("Enter the amount the platform shows").max(100_000_000),
  })
  .refine((v) => v.amountPaise - v.parcelPaise >= 100, { message: "The amount must be more than the parcel charge", path: ["amountPaise"] });

export const commissionOf = (amountPaise: number, pct: number) => Math.round((amountPaise * pct) / 100);

/**
 * The lines priced to come to `itemsPaise` exactly, shared by their value; free lines stay free. A price is a whole
 * number of paise for one box, so where the amount will not share evenly one line is split in two, a paisa apart.
 */
export function platformLines(lines: readonly PricedLine[], itemsPaise: number): PricedLine[] {
  const charged = lines.map((l) => !l.complimentary && l.unitPricePaise > 0);
  const value = lines.reduce((sum, l, i) => sum + (charged[i] ? l.unitPricePaise * l.boxes : 0), 0);
  if (!value) return [...lines];

  const prices = lines.map((l, i) => (charged[i] ? Math.floor((itemsPaise * l.unitPricePaise) / value) : 0));
  let left = itemsPaise - lines.reduce((sum, l, i) => sum + prices[i]! * l.boxes, 0);
  // A paisa more on every box of a line, biggest lines first, while whole lines take it.
  const raised = new Set<number>();
  for (const i of lines.map((_, i) => i).sort((a, b) => lines[b]!.boxes - lines[a]!.boxes)) {
    if (!charged[i] || lines[i]!.boxes > left) continue;
    prices[i]! += 1;
    left -= lines[i]!.boxes;
    raised.add(i);
  }
  const split = left > 0 ? lines.findIndex((l, i) => charged[i] && !raised.has(i) && l.boxes > left) : -1;

  return lines.flatMap((line, i) => {
    if (!charged[i]) return [line];
    const { offerId: _offer, offerName: _name, coupon: _coupon, priceBy: _by, ...bare } = line;
    // The platform's price stands as the price: no offer, nothing counted as saved, and not one the staff chose.
    const at = (price: number, boxes: number, id = line.id): PricedLine => ({ ...bare, id, boxes, unitPricePaise: price, listPricePaise: price, ownPricePaise: price || null });
    if (i !== split) return [at(prices[i]!, line.boxes)];
    return [at(prices[i]!, line.boxes - left), at(prices[i]! + 1, left, `${line.id.slice(0, 62)}+1`)];
  });
}

/** One sale through a platform, as the report lists it. */
export interface PlatformSaleRow {
  /** The order, for its page. */
  ref: string;
  date: string;
  platform: Platform;
  orderId: string;
  billNo: string;
  invoiceNo: string;
  amountPaise: number;
  /** Part of the amount. */
  parcelPaise: number;
  /** Taken off by credit notes. */
  returnedPaise: number;
  commissionPct: number;
  /** As worked out when billed. */
  commissionPaise: number;
  /** What the platform owes the shop. */
  netPaise: number;
}

export interface PlatformTotal {
  platform: Platform;
  count: number;
  amountPaise: number;
  parcelPaise: number;
  returnedPaise: number;
  commissionPaise: number;
  netPaise: number;
}

/** `GET /api/reports/platforms?from&to` (permission `reports`). Counter bills sold through a platform, cancelled ones left out. */
export interface PlatformReport {
  from: string;
  to: string;
  rows: PlatformSaleRow[];
  totals: PlatformTotal[];
}
