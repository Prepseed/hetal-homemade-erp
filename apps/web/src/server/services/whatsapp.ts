/**
 * WhatsApp through Interakt: automatic replies from content the team edits, a route to a person at any time, and
 * a link to the same order form staff use.
 *
 * From Interakt's published pages: the incoming-message webhook, its signature and template sending. Sending a
 * free-form reply inside the 24-hour window is NOT on those pages: confirm `sendText` with Interakt before go-live.
 */
import crypto from "node:crypto";
import type { Enquiry, OrderCreate, OrderDetail, Reply } from "@hetal/core";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { db } from "../db/client";
import { enquiries, orderLinks, replies } from "../db/schema";
import { env } from "../env";
import { AppError, notFound } from "../http/errors";
import { changed, notice } from "../realtime";
import { photoUrl } from "./files";
import { enquiryNotice } from "./notices";
import { announceDraft, createOrderIn, getOrder } from "./orders";
import { isUniqueViolation } from "./util";

type ReplyInput = Omit<Reply, "id" | "photoUrls">;

const toReply = async (r: typeof replies.$inferSelect): Promise<Reply> => ({
  ...r,
  photoUrls: (await Promise.all(r.photoKeys.map((k) => photoUrl(k)))).filter((u): u is string => Boolean(u)),
});

export async function listReplies(): Promise<Reply[]> {
  const rows = await db().select().from(replies).orderBy(asc(replies.sortOrder));
  return Promise.all(rows.sort((a, z) => a.sortOrder - z.sortOrder || a.title.localeCompare(z.title)).map(toReply));
}

export async function saveReply(input: ReplyInput, id?: string): Promise<Reply> {
  const [row] = id ? await db().update(replies).set(input).where(eq(replies.id, id)).returning() : await db().insert(replies).values(input).returning();
  if (!row) throw notFound("That reply");
  changed("inbox");
  return toReply(row);
}

export async function listEnquiries(): Promise<Enquiry[]> {
  const rows = await db().select().from(enquiries).orderBy(desc(enquiries.createdAt)).limit(100);
  return rows.map((r) => ({ id: r.id, phone: r.phone, name: r.name, text: r.text, reply: r.reply, needsStaff: r.needsStaff, handledBy: r.handledBy, at: r.createdAt.toISOString() }));
}

export async function markHandled(id: string, userName: string): Promise<void> {
  await db().update(enquiries).set({ handledBy: userName, handledAt: new Date() }).where(eq(enquiries.id, id));
  changed("inbox");
}

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

export async function createOrderLink(phone: string, name: string): Promise<string> {
  const token = crypto.randomBytes(24).toString("base64url");
  await db()
    .insert(orderLinks)
    .values({ tokenHash: sha256(token), phone, name, expiresAt: new Date(Date.now() + 3 * 86_400_000) });
  return `${env().APP_URL.replace(/\/+$/, "")}/order/${token}`;
}

async function liveLink(token: string) {
  const [link] = await db()
    .select()
    .from(orderLinks)
    .where(and(eq(orderLinks.tokenHash, sha256(token)), gt(orderLinks.expiresAt, new Date())));
  if (!link) throw new AppError(404, "LINK_EXPIRED", "This order link has expired. Please ask us on WhatsApp for a new one.");
  return link;
}

export async function readOrderLink(token: string): Promise<{ phone: string; name: string; used: boolean }> {
  const link = await liveLink(token);
  return { phone: link.phone, name: link.name, used: Boolean(link.orderId) };
}

/** The customer's form becomes an editable draft; staff review it with them before confirming. */
export async function submitOrderLink(token: string, input: Omit<OrderCreate, "source" | "discountPaise" | "discountReason" | "complimentaryReason" | "coupon">): Promise<{ orderNo: string }> {
  const link = await liveLink(token);
  const id = await db().transaction(async (tx) => {
    // A booking from the public form never carries a discount, a free item, its own price or a coupon, whatever was sent.
    const lines = input.lines.map(({ complimentary: _free, ownPricePaise: _price, ...line }) => line);
    const booking: OrderCreate = { ...input, lines, phone: link.phone, source: "whatsapp", discountPaise: 0, discountReason: "", complimentaryReason: "", coupon: "" };
    const orderId = await createOrderIn(tx, booking, { name: "Customer (WhatsApp form)", user: null });
    const used = await tx
      .update(orderLinks)
      .set({ orderId })
      .where(and(eq(orderLinks.id, link.id), isNull(orderLinks.orderId)))
      .returning({ id: orderLinks.id });
    if (!used.length) throw new AppError(409, "LINK_USED", "This link was already used to send an order.");
    return orderId;
  });
  changed("orders");
  announceDraft(id, "sent by the customer on WhatsApp");
  const order: OrderDetail = await getOrder(id);
  return { orderNo: order.orderNo };
}

const HUMAN = /\b(staff|human|person|agent|call me|talk|help)\b/i;

export function matchReply(text: string, list: Reply[]): Reply | null {
  const message = text.toLowerCase();
  if (HUMAN.test(message)) return null;
  return list.find((r) => r.isActive && r.keywords.some((k) => message.includes(k.toLowerCase()))) ?? null;
}

const HANDOFF = "Thank you for writing to Hetal's Homemade. A member of our team will reply shortly.";

async function sendText(phone: string, message: string): Promise<boolean> {
  const key = env().INTERAKT_API_KEY;
  if (!key) return false;
  try {
    const res = await fetch("https://api.interakt.ai/v1/public/message/", {
      method: "POST",
      headers: { authorization: `Basic ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ countryCode: "+91", phoneNumber: phone, type: "Text", data: { message } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error("interakt send failed", res.status);
    return res.ok;
  } catch (err) {
    console.error("interakt send failed", err instanceof Error ? err.message : err);
    return false;
  }
}

export interface Answer {
  reply: string;
  photos: string[];
  needsStaff: boolean;
  sent: boolean;
}

/**
 * One incoming message: answer it from the approved content, or hand it to a person. `deliver: false` previews the
 * answer on the WhatsApp screen without sending anything or adding to the inbox.
 */
export async function handleIncoming(input: { phone: string; name: string; text: string; externalId?: string }, deliver: boolean): Promise<Answer> {
  const match = matchReply(input.text, await listReplies());
  const needsStaff = !match || match.needsStaff;
  let reply = match?.body ?? HANDOFF;
  if (deliver && match?.offerOrderLink) reply += `\n\nOrder form: ${await createOrderLink(input.phone, input.name)}`;
  else if (match?.offerOrderLink) reply += "\n\nOrder form: (a personal link is added when sent)";
  // Signed for 7 days, so the picture still opens when the customer reads the message later.
  const photos = match ? (await Promise.all(match.photoKeys.map((k) => photoUrl(k, 7 * 86_400)))).filter((u): u is string => Boolean(u)) : [];
  if (photos.length) reply += `\n\n${photos.join("\n")}`;
  if (!deliver) return { reply, photos, needsStaff, sent: false };

  try {
    await db().insert(enquiries).values({ phone: input.phone, name: input.name, text: input.text, reply, needsStaff, externalId: input.externalId ?? null });
  } catch (err) {
    // The same webhook again: already answered.
    if (isUniqueViolation(err)) return { reply, photos, needsStaff, sent: false };
    throw err;
  }
  changed("inbox");
  if (needsStaff) notice(["whatsapp"], enquiryNotice());
  return { reply, photos, needsStaff, sent: await sendText(input.phone, reply) };
}

export function verifyInteraktSignature(rawBody: string, header: string | null): boolean {
  const secret = env().INTERAKT_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const expected = `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
