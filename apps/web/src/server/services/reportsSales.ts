/**
 * Advance and pending by order, sales by pack size, and sales against purchases by month, behind both the screens and the
 * Excel sheets. The contract is `@hetal/core/reportsSales`. Money is sealed in the database, so it is added up here.
 */
import {
  CREDIT_NOTE,
  WEIGHT_PACKS,
  apportion,
  financialYearOf,
  todayIso,
  type AdvanceReport,
  type Fulfilment,
  type MonthRow,
  type MonthlyReport,
  type OrderDateBasis,
  type OrderStatus,
  type PackItem,
  type PackReport,
  type PackTotal,
  type PricedLine,
  type ReportQuery,
} from "@hetal/core";
import { and, asc, between, eq, gte, lt, ne } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { orders, payments, purchaseReturns, salesReturns } from "../db/schema";
import { invalid } from "../http/errors";
import { getCatalogue } from "./catalogue";
import { discountShares, indiaDay, parseDate, parseRange } from "./reports";
import { receivedLines } from "./reportsStock";
import { getSettings } from "./settings";
import { endOfDay, startOfDay } from "./util";

const sumOf = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

/* ---------------------------------------------------------------- advance and pending */

export function parseBasis(query: Record<string, string>): OrderDateBasis {
  if (query.by && query.by !== "required" && query.by !== "booked") throw invalid("Choose which date to go by", { by: "Choose delivery or booking date" });
  return query.by === "booked" ? "booked" : "required";
}

export async function advanceReport(range: ReportQuery, by: OrderDateBasis): Promise<AdvanceReport> {
  const chosen = and(
    by === "booked" ? and(gte(orders.createdAt, startOfDay(range.from)), lt(orders.createdAt, endOfDay(range.to))) : between(orders.requiredDate, range.from, range.to),
    eq(orders.channel, "order"),
    ne(orders.status, "cancelled"),
  );
  const [rows, credits] = await Promise.all([
    db()
      .select({
        id: orders.id,
        orderNo: orders.orderNo,
        status: orders.status,
        requiredDate: orders.requiredDate,
        requiredTime: orders.requiredTime,
        createdAt: orders.createdAt,
        customerName: orders.customerName,
        phone: orders.phone,
        billing: orders.billing,
        extras: orders.extras,
        fulfilment: orders.fulfilment,
        totalPaise: orders.totalPaise,
        paidPaise: orders.paidPaise,
      })
      .from(orders)
      .where(chosen)
      .orderBy(asc(by === "booked" ? orders.createdAt : orders.requiredDate), asc(orders.requiredTime), asc(orders.orderNo)),
    db()
      .select({ orderId: payments.orderId, amountPaise: payments.amountPaise })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .where(and(chosen, eq(payments.method, CREDIT_NOTE))),
  ]);
  const returned = new Map<string, number>();
  for (const c of credits) returned.set(c.orderId, (returned.get(c.orderId) ?? 0) + c.amountPaise);

  return {
    from: range.from,
    to: range.to,
    by,
    rows: rows
      // A draft is not an order yet, unless money has already been taken on it.
      .filter((o) => o.status !== "draft" || o.paidPaise > 0)
      .map((o) => {
        const account = (o.billing?.type === "gst" && o.billing.company) || o.customerName;
        const contact = o.extras?.contactName || o.customerName;
        const credit = returned.get(o.id) ?? 0;
        return {
          ref: encryptId(o.id),
          orderNo: o.orderNo,
          bookedDate: indiaDay(o.createdAt),
          requiredDate: o.requiredDate,
          requiredTime: o.requiredTime,
          account,
          contact: contact === account ? "" : contact,
          phone: o.phone,
          contactPhone: o.extras?.contactPhone ?? "",
          fulfilment: o.fulfilment as Fulfilment,
          status: o.status as OrderStatus,
          totalPaise: o.totalPaise,
          advancePaise: o.paidPaise - credit,
          returnedPaise: credit,
          pendingPaise: Math.max(0, o.totalPaise - o.paidPaise),
        };
      }),
  };
}

/* ---------------------------------------------------------------- pack sizes */

export async function packReport(range: ReportQuery): Promise<PackReport> {
  const [sales, catalogue, settings] = await Promise.all([
    db()
      .select({ lines: orders.lines, discountPaise: orders.discountPaise })
      .from(orders)
      .where(and(between(orders.requiredDate, range.from, range.to), eq(orders.status, "confirmed"))),
    getCatalogue(),
    getSettings(),
  ]);
  const productNames = new Map(catalogue.products.map((p) => [p.id, p.name]));
  const codes = new Map(catalogue.products.map((p) => [p.id, p.code ?? ""]));
  const boxNames = new Map(catalogue.boxTypes.map((b) => [b.id, b.name]));
  // A weight typed by hand (1.75 kg) is not a pack of the shop's: those are added up together.
  const usual = new Set<number>([...WEIGHT_PACKS, ...(settings.packSizes ?? [])]);

  const items = new Map<string, PackItem>();
  const item = (kind: "product" | "box", id: string, fallback: string) => {
    const key = `${kind}:${id}`;
    let found = items.get(key);
    if (!found) {
      const name = (kind === "box" ? boxNames.get(id) : productNames.get(id)) ?? fallback;
      found = { key, ref: encryptId(id), kind, name, code: (kind === "product" ? codes.get(id) : "") ?? "", packs: {}, pieceQty: 0, otherGrams: 0, mixedGrams: 0, specialPieces: 0, boxes: 0, weightGrams: 0, valuePaise: 0 };
      items.set(key, found);
    }
    return found;
  };

  const totals = new Map<string, PackTotal>();
  const total = (key: string, grams: number | null, packs: number, weightGrams: number, valuePaise: number) => {
    const found = totals.get(key) ?? { key, grams, packs: 0, weightGrams: 0, valuePaise: 0 };
    found.packs += packs;
    found.weightGrams += weightGrams;
    found.valuePaise += valuePaise;
    totals.set(key, found);
  };

  /** `value` is what the line was charged after every discount. */
  const sell = (line: PricedLine, value: number) => {
    if (line.kind === "single" || line.kind === "loose") {
      if (!line.productId) return;
      const sweet = item("product", line.productId, line.title);
      const each = (line.kind === "loose" ? line.grams : line.packGrams) ?? 0;
      const grams = each * line.boxes;
      sweet.boxes += line.boxes;
      sweet.weightGrams += grams;
      sweet.valuePaise += value;
      if (!each) {
        sweet.pieceQty += line.boxes;
        return total("each", null, line.boxes, 0, value);
      }
      if (usual.has(each)) {
        sweet.packs[each] = (sweet.packs[each] ?? 0) + line.boxes;
        return total(String(each), each, line.boxes, grams, value);
      }
      sweet.otherGrams += grams;
      return total("other", null, line.boxes, grams, value);
    }

    if (line.kind === "special") {
      // The money and the boxes are the box's; the pieces inside are noted against each sweet.
      const pieces = sumOf(line.varieties, (v) => v.pieces ?? 0) * line.boxes;
      for (const v of line.varieties) item("product", v.productId, "Unknown sweet").specialPieces += (v.pieces ?? 0) * line.boxes;
      if (line.boxTypeId) {
        const box = item("box", line.boxTypeId, line.title);
        box.boxes += line.boxes;
        box.specialPieces += pieces;
        box.valuePaise += value;
      }
      return total("special", null, line.boxes, 0, value);
    }

    const each = line.packGrams ?? 0;
    const shares = apportion(value, line.varieties.map(() => 1));
    line.varieties.forEach((v, i) => {
      const sweet = item("product", v.productId, "Unknown sweet");
      const grams = (each / line.varieties.length) * line.boxes;
      sweet.mixedGrams += grams;
      sweet.weightGrams += grams;
      sweet.valuePaise += shares[i]!;
    });
    total("mixed", null, line.boxes, each * line.boxes, value);
  };

  for (const o of sales) {
    const off = discountShares(o.lines, o.discountPaise);
    // What was given free was not sold.
    o.lines.forEach((line, i) => line.complimentary || sell(line, line.unitPricePaise * line.boxes - off[i]!));
  }

  const sizes = [...totals.values()].flatMap((t) => (t.grams ? [t.grams] : [])).sort((a, b) => a - b);
  const LAST = ["each", "other", "mixed", "special"];
  const place = (t: PackTotal) => (t.grams ? t.grams : 1_000_000 + LAST.indexOf(t.key));
  return {
    from: range.from,
    to: range.to,
    sizes,
    items: [...items.values()].sort((a, b) => b.valuePaise - a.valuePaise || b.weightGrams - a.weightGrams || a.name.localeCompare(b.name)),
    totals: [...totals.values()].sort((a, b) => place(a) - place(b)),
  };
}

/* ---------------------------------------------------------------- sales against purchases */

/** The year asked for, else the one `from` falls in, else this one. */
export function parseFinancialYear(query: Record<string, string>): number {
  if (query.fy) {
    const fy = Number(query.fy);
    if (!Number.isInteger(fy) || fy < 2000 || fy > 2100) throw invalid("Choose a financial year", { fy: "Choose a financial year" });
    return fy;
  }
  return financialYearOf(query.from ? parseDate(query.from, "from") : todayIso());
}

export const financialYearRange = (fy: number) => parseRange({ from: `${fy}-04-01`, to: `${fy + 1}-03-31` });

export async function monthlyReport(fy: number): Promise<MonthlyReport> {
  const range = financialYearRange(fy);
  const [sales, bought, debitNotes, creditNotes] = await Promise.all([
    db()
      .select({ date: orders.requiredDate, totalPaise: orders.totalPaise })
      .from(orders)
      .where(and(between(orders.requiredDate, range.from, range.to), eq(orders.status, "confirmed"))),
    receivedLines(range),
    db().select({ date: purchaseReturns.date, totalPaise: purchaseReturns.totalPaise }).from(purchaseReturns).where(between(purchaseReturns.date, range.from, range.to)),
    db().select({ date: salesReturns.date, totalPaise: salesReturns.totalPaise }).from(salesReturns).where(between(salesReturns.date, range.from, range.to)),
  ]);

  const months = new Map<string, MonthRow>(
    Array.from({ length: 12 }, (_, i) => {
      const month = `${i < 9 ? fy : fy + 1}-${String(((i + 3) % 12) + 1).padStart(2, "0")}`;
      return [month, { month, orders: 0, salesPaise: 0, salesReturnPaise: 0, purchasePaise: 0, purchaseReturnPaise: 0 }];
    }),
  );
  const at = (date: string) => months.get(date.slice(0, 7))!;
  for (const o of sales) {
    at(o.date).orders++;
    at(o.date).salesPaise += o.totalPaise;
  }
  for (const l of bought) at(l.date).purchasePaise += l.amountPaise + l.taxPaise;
  for (const r of creditNotes) at(r.date).salesReturnPaise += r.totalPaise;
  for (const r of debitNotes) at(r.date).purchaseReturnPaise += r.totalPaise;

  return { fy, months: [...months.values()] };
}
