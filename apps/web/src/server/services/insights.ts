/**
 * The figures behind one sweet's or box's own page. Sales are confirmed orders by required date, and a mixed or special
 * box is split over its sweets exactly as services/reports.ts does it, so the two never disagree. Order items are
 * encrypted, so the orders are read and picked through here.
 */
import { EACH, WALK_IN_PHONE, packLabel, todayIso, type BoxType, type BuyerRow, type ItemDetail, type MonthPoint, type Offer, type OrderRef, type OrderStatus, type PricedLine, type Product } from "@hetal/core";
import { and, asc, desc, eq, gte, inArray, ne } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { customers, offers, orders } from "../db/schema";
import { notFound } from "../http/errors";
import { historyOf } from "./audit";
import { getCatalogue, toOffer } from "./catalogue";
import { priceHistory } from "./priceHistory";
import { discountShares, notHeldBill } from "./reports";

type Kind = ItemDetail["kind"];

/** The last twelve months up to this one, empty, and a way to count one order into its month. */
export function monthSeries(today: string = todayIso()) {
  const [year, month] = today.split("-").map(Number);
  const months: MonthPoint[] = Array.from({ length: 12 }, (_, i) => ({ month: new Date(Date.UTC(year!, month! - 12 + i, 1)).toISOString().slice(0, 7), orders: 0, boxes: 0, valuePaise: 0 }));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const add = (date: string, boxes: number, valuePaise: number) => {
    const found = byMonth.get(date.slice(0, 7));
    if (!found) return;
    found.orders++;
    found.boxes += boxes;
    found.valuePaise += valuePaise;
  };
  return { months, add };
}

/** Splits a line's value over its sweets so that the parts add back to exactly the line. */
function split(total: number, weights: number[]): number[] {
  const whole = weights.reduce((a, b) => a + b, 0);
  let running = 0;
  let given = 0;
  return weights.map((weight) => {
    running += weight;
    const upTo = whole ? Math.round((total * running) / whole) : 0;
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/** Each sweet's part of one line: weight from plain and mixed boxes, pieces from special ones. */
function sweetParts(line: PricedLine, value = line.unitPricePaise * line.boxes): { productId: string; grams: number; pieces: number; valuePaise: number }[] {
  const parts =
    line.kind === "single" || line.kind === "loose"
      ? line.productId
        ? [{ productId: line.productId, share: 1, grams: ((line.kind === "loose" ? line.grams : line.packGrams) ?? 0) * line.boxes, pieces: 0 }]
        : []
      : line.varieties.map((v) => ({
          productId: v.productId,
          share: line.kind === "special" ? (v.pieces ?? 0) : 1,
          grams: line.kind === "mixed" ? ((line.packGrams ?? 0) / line.varieties.length) * line.boxes : 0,
          pieces: line.kind === "special" ? (v.pieces ?? 0) * line.boxes : 0,
        }));
  const values = split(
    value,
    parts.map((part) => part.share),
  );
  return parts.map(({ productId, grams, pieces }, i) => ({ productId, grams, pieces, valuePaise: values[i]! }));
}

/** What of one line belongs to this item, or null when the item is not on it. `value` is what the line was charged. */
function shareOf(kind: Kind, id: string, line: PricedLine, value = line.unitPricePaise * line.boxes): { boxes: number; grams: number; pieces: number; valuePaise: number } | null {
  if (kind === "box") {
    if (line.kind !== "special" || line.boxTypeId !== id) return null;
    return { boxes: line.boxes, grams: 0, pieces: line.varieties.reduce((sum, v) => sum + (v.pieces ?? 0), 0) * line.boxes, valuePaise: value };
  }
  const part = sweetParts(line, value).find((p) => p.productId === id);
  return part ? { boxes: line.boxes, grams: part.grams, pieces: part.pieces, valuePaise: part.valuePaise } : null;
}

/** The other sweets and boxes on the same order, as `kind:id`. A box's own filling is not "something else". */
function companions(kind: Kind, id: string, lines: PricedLine[]): Set<string> {
  const keys = new Set<string>();
  for (const line of lines) {
    const own = shareOf(kind, id, line) !== null;
    if (line.kind === "special" && !own) keys.add(`box:${line.boxTypeId}`);
    else if (!(kind === "box" && own)) for (const part of sweetParts(line)) keys.add(`product:${part.productId}`);
  }
  keys.delete(`${kind}:${id}`);
  return keys;
}

function concerns(offer: Offer, kind: Kind, id: string, category: string | null): boolean {
  if (offer.scope === "all") return true;
  if (offer.scope === "category") return offer.category === category;
  return offer.scope === kind && offer.targetId === id;
}

export async function itemDetail(kind: Kind, id: string): Promise<ItemDetail> {
  const catalogue = await getCatalogue();
  const product: Product | null = kind === "product" ? (catalogue.products.find((p) => p.id === id) ?? null) : null;
  const box: BoxType | null = kind === "box" ? (catalogue.boxTypes.find((b) => b.id === id) ?? null) : null;
  if (!product && !box) throw notFound(kind === "product" ? "That sweet" : "That box type");

  const [booked, history, prices, coming, walkIn] = await Promise.all([
    db()
      .select({
        id: orders.id,
        orderNo: orders.orderNo,
        status: orders.status,
        requiredDate: orders.requiredDate,
        customerId: orders.customerId,
        customerName: orders.customerName,
        lines: orders.lines,
        totalPaise: orders.totalPaise,
        paidPaise: orders.paidPaise,
        discountPaise: orders.discountPaise,
      })
      .from(orders)
      // A bill still on hold at the counter is not an order of anyone's yet.
      .where(and(ne(orders.status, "cancelled"), notHeldBill()))
      // Latest first: the first order met is the latest one.
      .orderBy(desc(orders.requiredDate), desc(orders.createdAt)),
    historyOf(kind, id),
    priceHistory(kind, [id]),
    db()
      .select()
      .from(offers)
      .where(and(eq(offers.isActive, true), gte(offers.endsOn, todayIso())))
      .orderBy(asc(offers.startsOn)),
    // Sales without a name are filed under one record, which is not a customer to list.
    db().select({ id: customers.id }).from(customers).where(eq(customers.phone, WALK_IN_PHONE)),
  ]);

  const nameOf = new Map<string, string>([...catalogue.products.map((p) => [`product:${p.id}`, p.name] as const), ...catalogue.boxTypes.map((b) => [`box:${b.id}`, b.name] as const)]);
  const totals: ItemDetail["totals"] = { orders: 0, boxes: 0, weightGrams: 0, pieces: 0, valuePaise: 0, customers: 0, firstDate: null, lastDate: null };
  const series = monthSeries();
  /** How it was sold: a sweet goes out in packs, mixed boxes and special boxes; a box only ever as itself. */
  const packs = new Map<string, ItemDetail["packs"][number]>();
  const buyers = new Map<string, Omit<BuyerRow, "ref" | "name" | "phone">>();
  const together = new Map<string, number>();
  const recentOrders: OrderRef[] = [];

  const addPack = (label: string, boxes: number, valuePaise: number) => {
    const pack = packs.get(label) ?? { label, boxes: 0, valuePaise: 0 };
    pack.boxes += boxes;
    pack.valuePaise += valuePaise;
    packs.set(label, pack);
  };

  for (const o of booked) {
    // A one-off discount on the order comes off its lines, as in the reports.
    const cuts = discountShares(o.lines, o.discountPaise);
    const mine = o.lines.flatMap((line, i) => {
      // Given free: not a sale of it.
      if (line.complimentary) return [];
      const share = shareOf(kind, id, line, line.unitPricePaise * line.boxes - cuts[i]!);
      return share ? [{ line, share }] : [];
    });
    if (!mine.length) continue;
    const boxes = mine.reduce((sum, m) => sum + m.share.boxes, 0);
    const valuePaise = mine.reduce((sum, m) => sum + m.share.valuePaise, 0);
    const confirmed = o.status === "confirmed";

    if (recentOrders.length < 20) {
      recentOrders.push({
        ref: encryptId(o.id),
        orderNo: o.orderNo,
        date: o.requiredDate,
        status: o.status as OrderStatus,
        customerName: o.customerName,
        customerRef: encryptId(o.customerId),
        boxes,
        amountPaise: valuePaise,
        duePaise: confirmed ? Math.max(0, o.totalPaise - o.paidPaise) : 0,
        note: mine.map(({ line }) => `${line.boxes} × ${line.title}`).join(", "),
      });
    }
    if (!confirmed) continue;

    totals.orders++;
    totals.boxes += boxes;
    totals.valuePaise += valuePaise;
    totals.lastDate ??= o.requiredDate;
    totals.firstDate = o.requiredDate;
    series.add(o.requiredDate, boxes, valuePaise);

    for (const { line, share } of mine) {
      totals.weightGrams += share.grams;
      totals.pieces += share.pieces;
      if (line.kind === "special") {
        addPack(box ? `Box of ${box.pieces}` : (nameOf.get(`box:${line.boxTypeId}`) ?? line.title), share.boxes, share.valuePaise);
      } else if (line.kind === "loose") {
        addPack("By weight", share.boxes, share.valuePaise);
      } else {
        const weight = line.packGrams === EACH ? "Each" : packLabel(line.packGrams ?? 0);
        addPack(line.kind === "mixed" ? `Mixed box ${weight}` : weight, share.boxes, share.valuePaise);
      }
    }

    if (o.customerId !== walkIn[0]?.id) {
      const buyer = buyers.get(o.customerId) ?? { customerId: o.customerId, orders: 0, boxes: 0, valuePaise: 0, lastDate: o.requiredDate };
      buyer.orders++;
      buyer.boxes += boxes;
      buyer.valuePaise += valuePaise;
      buyers.set(o.customerId, buyer);
    }

    for (const key of companions(kind, id, o.lines)) together.set(key, (together.get(key) ?? 0) + 1);
  }
  totals.customers = buyers.size;

  const best = [...buyers.values()].sort((a, z) => z.valuePaise - a.valuePaise || z.orders - a.orders).slice(0, 10);
  // As the customer is saved now, not as each order had it.
  const people = new Map(
    best.length
      ? (
          await db()
            .select({ id: customers.id, name: customers.name, phone: customers.phone })
            .from(customers)
            .where(
              inArray(
                customers.id,
                best.map((b) => b.customerId),
              ),
            )
        ).map((c) => [c.id, c])
      : [],
  );

  return {
    kind,
    product,
    box,
    totals,
    months: series.months,
    packs: [...packs.values()].sort((a, z) => z.boxes - a.boxes || a.label.localeCompare(z.label)),
    buyers: best.map((b) => ({ ...b, ref: encryptId(b.customerId), name: people.get(b.customerId)?.name ?? "", phone: people.get(b.customerId)?.phone ?? "" })),
    recentOrders,
    boughtWith: [...together]
      .flatMap(([key, count]) => {
        const name = nameOf.get(key);
        const [other, otherId] = key.split(":") as [Kind, string];
        return name ? [{ ref: encryptId(otherId), kind: other, name, orders: count }] : [];
      })
      .sort((a, z) => z.orders - a.orders || a.name.localeCompare(z.name))
      .slice(0, 8),
    priceHistory: prices.map(({ id, at, by, field, from, to }) => ({ id, at, by, field, from, to })),
    history,
    offers: coming.map(toOffer).filter((offer) => concerns(offer, kind, id, product ? product.category : (box?.allowedCategory ?? null))),
  };
}
