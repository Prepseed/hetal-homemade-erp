/**
 * Offers (percent or rupees off each box, between two dates, with or without a coupon code) and the one-off discounts
 * given on single orders. An offer is never deleted, only switched off. What it has done is read from the order lines
 * that carry it; items, amounts and codes are encrypted, so they are added up and compared here.
 */
import {
  CATEGORY_LABELS,
  formatDay,
  formatMoney,
  offerApplies,
  offerSavings,
  todayIso,
  totalBoxes,
  type Catalogue,
  type ManualDiscountRow,
  type Offer,
  type OfferDetail,
  type OfferRow,
  type OrderLine,
  type PricedLine,
  type offerSchema,
} from "@hetal/core";
import { and, asc, between, desc, eq, gte, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Executor, type Tx } from "../db/client";
import { offers, orderEvents, orders } from "../db/schema";
import { invalid, notFound } from "../http/errors";
import { changed } from "../realtime";
import { audit, diff, historyOf, showYesNo, type By, type FieldSpec } from "./audit";
import { getCatalogue, toOffer } from "./catalogue";

type OfferValues = z.output<typeof offerSchema>;

function targetName(offer: Pick<Offer, "scope" | "category" | "targetId">, catalogue: Catalogue): string {
  if (offer.scope === "all") return "Everything";
  if (offer.scope === "category") return offer.category ? CATEGORY_LABELS[offer.category] : "";
  const list: { id: string; name: string }[] = offer.scope === "box" ? catalogue.boxTypes : catalogue.products;
  return list.find((item) => item.id === offer.targetId)?.name ?? "Unknown item";
}

/* ------------------------------------------------------------------ usage */

interface Use {
  orderId: string;
  orderNo: string;
  date: string;
  customerName: string;
  boxes: number;
  savedPaise: number;
}

/** Offer id -> the orders (not cancelled) that used it, latest first. */
async function usage(): Promise<Map<string, Use[]>> {
  const rows = await db()
    .select({ id: orders.id, orderNo: orders.orderNo, date: orders.requiredDate, customerName: orders.customerName, lines: orders.lines })
    .from(orders)
    .where(ne(orders.status, "cancelled"))
    .orderBy(desc(orders.requiredDate), desc(orders.createdAt));
  const used = new Map<string, Use[]>();
  for (const o of rows) {
    const byOffer = new Map<string, PricedLine[]>();
    for (const line of o.lines) if (line.offerId) byOffer.set(line.offerId, [...(byOffer.get(line.offerId) ?? []), line]);
    for (const [offerId, lines] of byOffer) {
      const uses = used.get(offerId) ?? [];
      uses.push({ orderId: o.id, orderNo: o.orderNo, date: o.date, customerName: o.customerName, boxes: totalBoxes(lines), savedPaise: offerSavings(lines) });
      used.set(offerId, uses);
    }
  }
  return used;
}

const toRow = (offer: Offer, catalogue: Catalogue, uses: Use[] = []): OfferRow => ({
  ...offer,
  targetName: targetName(offer, catalogue),
  orders: uses.length,
  boxes: uses.reduce((sum, u) => sum + u.boxes, 0),
  savedPaise: uses.reduce((sum, u) => sum + u.savedPaise, 0),
});

export async function listOffers(): Promise<OfferRow[]> {
  const [rows, catalogue, used] = await Promise.all([db().select().from(offers).orderBy(desc(offers.startsOn), desc(offers.createdAt)), getCatalogue(), usage()]);
  return rows.map((r) => toRow(toOffer(r), catalogue, used.get(r.id)));
}

export async function getOffer(id: string): Promise<OfferDetail> {
  const [row] = await db().select().from(offers).where(eq(offers.id, id));
  if (!row) throw notFound("That offer");
  const [catalogue, used, history] = await Promise.all([getCatalogue(), usage(), historyOf("offer", id)]);
  const uses = used.get(id) ?? [];
  return {
    ...toRow(toOffer(row), catalogue, uses),
    history,
    usedBy: uses.map((u) => ({ orderRef: encryptId(u.orderId), orderNo: u.orderNo, date: u.date, customerName: u.customerName, boxes: u.boxes, savedPaise: u.savedPaise })),
  };
}

/* ---------------------------------------------------------------- writing */

const day = (value: unknown) => (typeof value === "string" && value ? formatDay(value) : "");

const OFFER_FIELDS: Record<string, FieldSpec> = {
  name: { label: "Name" },
  code: { label: "Coupon code" },
  discount: { label: "Discount" },
  appliesTo: { label: "Applies to" },
  startsOn: { label: "Starts", show: day },
  endsOn: { label: "Ends", show: day },
  isActive: { label: "Switched on", show: showYesNo },
};

/** The offer as its history describes it: in words, not ids and paise. */
const inWords = (offer: Offer, catalogue: Catalogue) => ({
  name: offer.name,
  code: offer.code ?? "",
  discount: offer.kind === "percent" ? `${offer.value}% off` : `${formatMoney(offer.value)} off each box`,
  appliesTo: targetName(offer, catalogue),
  startsOn: offer.startsOn,
  endsOn: offer.endsOn,
  isActive: offer.isActive,
});

/** Only the target its scope uses is kept, and it has to exist. */
function valuesOf(input: OfferValues, catalogue: Catalogue) {
  if (input.scope === "product" && !catalogue.products.some((p) => p.id === input.targetId)) throw invalid("Choose the sweet", { targetId: "Choose the sweet" });
  if (input.scope === "box" && !catalogue.boxTypes.some((b) => b.id === input.targetId)) throw invalid("Choose the box", { targetId: "Choose the box" });
  return {
    name: input.name,
    code: input.code || null,
    kind: input.kind,
    value: input.value,
    scope: input.scope,
    category: input.scope === "category" ? input.category : null,
    targetId: input.scope === "product" || input.scope === "box" ? input.targetId : null,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    isActive: input.isActive,
  };
}

/** A code is for one offer at a time, among those switched on and not over. */
async function assertCodeFree(tx: Tx, values: { code: string | null; isActive: boolean }, own?: string): Promise<void> {
  if (!values.code || !values.isActive) return;
  // Held until the offer is saved, so two cannot take one code at once.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('offer-code'))`);
  const live = await tx
    .select()
    .from(offers)
    .where(and(eq(offers.isActive, true), gte(offers.endsOn, todayIso())));
  const taken = live.find((o) => o.id !== own && o.code?.toUpperCase() === values.code);
  if (taken) throw invalid(`Coupon ${values.code} is already used by ${taken.name}`, { code: "Already used by another offer" });
}

export async function createOffer(input: OfferValues, by: By): Promise<OfferRow> {
  const catalogue = await getCatalogue();
  const values = valuesOf(input, catalogue);
  const offer = await db().transaction(async (tx) => {
    await assertCodeFree(tx, values);
    const [created] = await tx
      .insert(offers)
      .values({ ...values, createdBy: by.name })
      .returning();
    const saved = toOffer(created!);
    await audit(tx, by, { module: "offer", recordId: saved.id, label: saved.name, action: "Created", changes: diff(null, inWords(saved, catalogue), OFFER_FIELDS) });
    return saved;
  });
  // Open order forms price with the running offers, which come with the catalogue.
  changed("catalogue");
  return toRow(offer, catalogue);
}

export async function updateOffer(id: string, input: OfferValues, by: By): Promise<OfferRow> {
  const catalogue = await getCatalogue();
  const values = valuesOf(input, catalogue);
  const offer = await db().transaction(async (tx) => {
    const [before] = await tx.select().from(offers).where(eq(offers.id, id)).for("update");
    if (!before) throw notFound("That offer");
    await assertCodeFree(tx, values, id);
    const [after] = await tx.update(offers).set(values).where(eq(offers.id, id)).returning();
    const saved = toOffer(after!);
    const changes = diff(inWords(toOffer(before), catalogue), inWords(saved, catalogue), OFFER_FIELDS);
    if (changes.length) {
      const action = before.isActive === saved.isActive ? "Details changed" : saved.isActive ? "Switched on" : "Switched off";
      await audit(tx, by, { module: "offer", recordId: id, label: saved.name, action, changes });
    }
    return saved;
  });
  changed("catalogue");
  return toRow(offer, catalogue, (await usage()).get(id));
}

/* ---------------------------------------------------------------- coupons */

const refused = (message: string) => invalid(message, { coupon: message });

/** The running offer a typed code stands for, else why it cannot be used. `code` is in capitals. */
export async function couponOffer(code: string, executor: Executor = db()): Promise<Offer> {
  const named = (await executor.select().from(offers).orderBy(asc(offers.createdAt))).map(toOffer).filter((o) => o.code === code);
  if (!named.length) throw refused(`There is no coupon ${code}`);
  const today = todayIso();
  const running = named.find((o) => o.isActive && o.startsOn <= today && o.endsOn >= today);
  if (running) return running;
  const live = named.filter((o) => o.isActive);
  const coming = live.filter((o) => o.startsOn > today).sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0];
  if (coming) throw refused(`Coupon ${code} starts on ${formatDay(coming.startsOn)}`);
  const ended = live.sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
  throw refused(ended ? `Coupon ${code} ended on ${formatDay(ended.endsOn)}` : `Coupon ${code} is switched off`);
}

/** Also refuses a code that touches nothing on these lines, so nobody takes it to have been used. */
export async function checkCoupon(code: string, lines: readonly OrderLine[], catalogue: Catalogue, executor: Executor = db()): Promise<void> {
  if (!code) return;
  const offer = await couponOffer(code, executor);
  if (!lines.some((l) => !l.complimentary && !l.ownPricePaise && offerApplies(offer, l, catalogue))) throw refused(`Coupon ${code} does not apply to anything here`);
}

/* -------------------------------------------------------- manual discounts */

/** One-off discounts on orders required in the period (the same dates the sales figures go by), latest first. */
export async function manualDiscounts(range: { from: string; to: string }): Promise<ManualDiscountRow[]> {
  const rows = await db()
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      date: orders.requiredDate,
      customerName: orders.customerName,
      discountPaise: orders.discountPaise,
      reason: orders.discountReason,
      createdBy: orders.createdBy,
    })
    .from(orders)
    .where(and(between(orders.requiredDate, range.from, range.to), ne(orders.status, "cancelled"), isNotNull(orders.discountPaise)))
    .orderBy(desc(orders.requiredDate), desc(orders.createdAt));
  const discounted = rows.filter((r) => (r.discountPaise ?? 0) > 0);
  if (!discounted.length) return [];

  // Whoever last recorded something about the discount gave it; otherwise it came with the booking.
  const events = await db()
    .select({ orderId: orderEvents.orderId, text: orderEvents.text, by: orderEvents.userName })
    .from(orderEvents)
    .where(
      inArray(
        orderEvents.orderId,
        discounted.map((r) => r.id),
      ),
    )
    .orderBy(asc(orderEvents.createdAt));
  const givenBy = new Map(events.filter((e) => /discount/i.test(e.text)).map((e) => [e.orderId, e.by]));

  return discounted.map((r) => ({
    orderRef: encryptId(r.id),
    orderNo: r.orderNo,
    date: r.date,
    customerName: r.customerName,
    discountPaise: r.discountPaise ?? 0,
    reason: r.reason ?? "",
    by: givenBy.get(r.id) ?? r.createdBy,
  }));
}
