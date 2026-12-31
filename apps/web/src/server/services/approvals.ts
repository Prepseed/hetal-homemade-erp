/**
 * Money typed by hand (an item's own price, an item given free, a one-off discount) needs an administrator's code before
 * it is billed or confirmed. The server decides from its own figures what needs approving: the request that needs it is
 * refused with a signed account of the changes (the challenge), an administrator proves themselves against that, and the
 * same request sent again uses the approval up, inside the transaction that saves it. So an approval fits only those
 * changes and that total, once, and for a few minutes. Offers and coupons were set up beforehand and need none.
 */
import crypto from "node:crypto";
import {
  APPROVAL_NEEDED,
  bookedListPrice,
  compositionKey,
  formatMoney,
  phoneSchema,
  type ApprovalAsked,
  type ApprovalMethod,
  type Approver,
  type Permission,
  type PriceOk,
  type PricedLine,
  type approvalAskSchema,
  type approvalVerifySchema,
} from "@hetal/core";
import { and, desc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { rateLimit } from "../auth/rateLimit";
import type { AuthUser } from "../auth/sessions";
import { matchStep } from "../auth/totp";
import { db, type Executor, type Tx } from "../db/client";
import { orderEvents, priceApprovals, users } from "../db/schema";
import { env } from "../env";
import { AppError, forbidden, invalid } from "../http/errors";
import { sendCodeSms, smsMode, smsNotSetUp } from "../sms";
import { audit, type By } from "./audit";

/** How long a code may be typed, and then how long the approval it gave may be used. */
const CODE_MINUTES = 5;
const CHALLENGE_MINUTES = 30;
const RESEND_SECONDS = 30;
const TEXTS_PER_HOUR = 20;
const TEXTS_PER_DAY = 60;
/** Wrong codes: against one request, and against one person (asking or asked) in a quarter of an hour. */
const TRIES = 5;
const WRONG_ALLOWED = 10;
const WRONG_WINDOW = 15 * 60_000;

const MAY_ASK: Permission[] = ["pos", "billing", "orders.write", "orders.confirm"];

const sign = (purpose: string, value: string) => crypto.createHmac("sha256", env().JWT_ACCESS_SECRET).update(`price-approval:${purpose}:${value}`).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const tooSoon = (message: string) => new AppError(429, "RATE_LIMITED", message);

/* ---------------------------------------------------------------- what needs approving */

/** An order's or a bill's money, as the server worked it out. */
export interface Priced {
  lines: readonly PricedLine[];
  discountPaise: number;
  itemsTotalPaise: number;
  totalPaise: number;
}

const keyOf = (line: PricedLine) => `${compositionKey(line)}×${line.boxes}@${line.complimentary ? "free" : line.ownPricePaise}`;

/** What is typed by hand, split into what already stands approved and what does not. On a delivery platform the prices are the platform's own. */
function split({ lines, discountPaise, itemsTotalPaise }: Priced, ok: PriceOk | null, platform: boolean) {
  const left = new Map<string, number>();
  for (const key of ok?.lines ?? []) left.set(key, (left.get(key) ?? 0) + 1);
  const covered: string[] = [];
  const asked: PricedLine[] = [];
  for (const line of lines) {
    if (!line.complimentary && (platform || !line.ownPricePaise)) continue;
    const key = keyOf(line);
    const count = left.get(key) ?? 0;
    if (!count) asked.push(line);
    else {
      left.set(key, count - 1);
      covered.push(key);
    }
  }
  const discountCovered = Boolean(discountPaise && ok && discountPaise <= ok.discountPaise && itemsTotalPaise >= ok.itemsPaise);
  return { asked, covered, discount: discountCovered ? 0 : discountPaise, discountCovered };
}

const record = (lines: string[], discountPaise: number, itemsPaise: number): PriceOk | null =>
  lines.length || discountPaise ? { lines, discountPaise, itemsPaise: discountPaise ? itemsPaise : 0 } : null;

/** What of these prices already stands approved: what an order not yet confirmed keeps. */
export function stillApproved(priced: Priced, ok: PriceOk | null): PriceOk | null {
  const { covered, discountCovered } = split(priced, ok, false);
  return record(covered, discountCovered ? priced.discountPaise : 0, ok?.itemsPaise ?? 0);
}

/**
 * What stands approved on a saved order. One confirmed before approvals existed keeps what it was confirmed with; a draft
 * or a held order has nothing but what was approved.
 */
export function standing(o: { status: string; priceOk: PriceOk | null; lines: PricedLine[]; discountPaise: number | null; itemsTotalPaise: number }): PriceOk | null {
  if (o.priceOk) return o.priceOk;
  if (o.status !== "confirmed" && o.status !== "awaiting_approval") return null;
  const typed = o.lines.filter((l) => l.complimentary || l.ownPricePaise).map(keyOf);
  return record(typed, o.discountPaise ?? 0, o.itemsTotalPaise);
}

/** Past the gate at which prices typed by hand have to be approved: a draft, or an order on hold, is checked when confirmed. */
export const mustBeApproved = (status: string) => status === "confirmed" || status === "awaiting_approval";

const describe = (l: PricedLine) =>
  l.complimentary
    ? `${l.boxes} × ${l.title}: free (worth ${formatMoney(bookedListPrice(l) * l.boxes)})`
    : `${l.boxes} × ${l.title}: ${formatMoney(l.unitPricePaise)} each instead of ${formatMoney(bookedListPrice(l))}`;

/* ---------------------------------------------------------------- the challenge */

interface Challenge {
  /** Fingerprint of the changes and the total. */
  f: string;
  /** Who was refused, and until when this may be taken up. */
  u: string;
  e: number;
}

function writeChallenge(challenge: Challenge): string {
  const body = Buffer.from(JSON.stringify(challenge)).toString("base64url");
  return `${body}.${sign("challenge", body)}`;
}

function readChallenge(token: string, userId: string): Challenge {
  const [body = "", mac = ""] = token.split(".");
  const stale = () => invalid("Save it again, then ask for approval", { code: "Save it again, then ask for approval" });
  if (!same(mac, sign("challenge", body))) throw stale();
  const challenge = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Challenge;
  if (challenge.u !== userId || challenge.e < Date.now()) throw stale();
  return challenge;
}

/* ---------------------------------------------------------------- the gate */

export interface Approved {
  by: string;
  method: ApprovalMethod;
  summary: string;
}

/**
 * Lets prices typed by hand through only with an approval that fits them, and uses it up. `context` is what is being
 * saved (this bill, this order). Returns what stands approved now, to keep with the order, and who approved it.
 */
export async function requireApproval(
  tx: Tx,
  ask: { user: AuthUser | null; approvalId?: string; context: string; priced: Priced; ok: PriceOk | null; platform?: boolean },
): Promise<{ priceOk: PriceOk | null; approval: Approved | null }> {
  const { user, priced, ok } = ask;
  const { asked, covered, discount, discountCovered } = split(priced, ok, ask.platform ?? false);
  const stood = discountCovered ? ok!.itemsPaise : 0;
  if (!asked.length && !discount) return { priceOk: record(covered, discountCovered ? priced.discountPaise : 0, stood), approval: null };
  if (!user) throw forbidden("This needs an administrator's approval");

  const summary = [...asked.map(describe), ...(discount ? [`Discount of ${formatMoney(discount)} off items of ${formatMoney(priced.itemsTotalPaise)}`] : [])];
  const fingerprint = sign("fingerprint", JSON.stringify([ask.context, asked.map(keyOf).sort(), discount, priced.totalPaise]));
  const needed = (message: string) =>
    new AppError(409, APPROVAL_NEEDED, message, {
      challenge: writeChallenge({ f: fingerprint, u: user.id, e: Date.now() + CHALLENGE_MINUTES * 60_000 }),
      summary: summary.join("\n"),
      total: String(priced.totalPaise),
    });
  if (!ask.approvalId) throw needed("An administrator has to approve this first");

  const now = new Date();
  // Part of the caller's transaction: a sale that fails further on gives the approval back.
  const [used] = await tx
    .update(priceApprovals)
    .set({ usedAt: now })
    .where(
      and(
        eq(priceApprovals.id, ask.approvalId),
        eq(priceApprovals.requestedBy, user.id),
        eq(priceApprovals.fingerprint, fingerprint),
        isNotNull(priceApprovals.verifiedAt),
        isNull(priceApprovals.usedAt),
        gt(priceApprovals.expiresAt, now),
      ),
    )
    .returning({ approverId: priceApprovals.approverId, method: priceApprovals.method });
  if (!used) throw needed("That approval no longer fits: the prices changed, or it ran out. Ask again.");
  const [approver] = await tx.select({ name: users.name }).from(users).where(eq(users.id, used.approverId));

  return {
    priceOk: record([...covered, ...asked.map(keyOf)], priced.discountPaise, discountCovered ? stood : priced.itemsTotalPaise),
    approval: { by: approver!.name, method: used.method, summary: summary.join("; ") },
  };
}

const HOW: Record<ApprovalMethod, string> = { app: "authenticator code", sms: "texted code" };

/** Who approved, on the order's history and in the audit trail. */
export async function noteApproval(tx: Tx, by: By, on: { orderId: string; module: "order" | "bill"; label: string }, approval: Approved | null): Promise<void> {
  if (!approval) return;
  const who = `${approval.by} (${HOW[approval.method]})`;
  await tx.insert(orderEvents).values({ orderId: on.orderId, type: "approved", text: `Approved by ${who}: ${approval.summary}`, userName: by.name });
  await audit(tx, by, {
    module: on.module,
    recordId: on.orderId,
    label: on.label,
    action: "Price change approved",
    changes: [
      { field: "Approved by", from: "", to: who },
      { field: "What", from: "", to: approval.summary },
    ],
  });
}

/* ---------------------------------------------------------------- the administrator's code */

function mayAsk(user: AuthUser): void {
  if (!MAY_ASK.some((p) => user.permissions.includes(p))) throw forbidden();
}

const mobileOf = (phone: string | null) => phoneSchema.safeParse(phone ?? "").data ?? "";

export async function listApprovers(user: AuthUser): Promise<Approver[]> {
  mayAsk(user);
  const texts = Boolean(smsMode());
  const rows = await db().select().from(users).where(eq(users.isActive, true));
  return rows
    .filter((u) => u.roles.includes("admin"))
    .map((u) => {
      const mobile = mobileOf(u.phone);
      return { id: u.id, name: u.name, app: Boolean(u.mfaEnabledAt && u.mfaSecret), sms: texts && Boolean(mobile), mobileEnding: mobile.slice(-4) };
    })
    .sort((a, z) => a.name.localeCompare(z.name));
}

async function checkWrongTries(executor: Executor, approverId: string, askerId: string): Promise<void> {
  const [row] = await executor
    .select({ wrong: sql<number>`coalesce(sum(${priceApprovals.tries}), 0)::int` })
    .from(priceApprovals)
    .where(and(gt(priceApprovals.createdAt, new Date(Date.now() - WRONG_WINDOW)), or(eq(priceApprovals.approverId, approverId), eq(priceApprovals.requestedBy, askerId))));
  if (row!.wrong >= WRONG_ALLOWED) throw tooSoon("Too many wrong codes. Try again in a few minutes.");
}

const lockUser = async (tx: Tx, id: string) => (await tx.select().from(users).where(eq(users.id, id)).for("update"))[0];

/** Starts an approval: a code is texted to the administrator, or their authenticator's is waited for. */
export async function askApproval(user: AuthUser, input: z.output<typeof approvalAskSchema>): Promise<ApprovalAsked> {
  mayAsk(user);
  const challenge = readChallenge(input.challenge, user.id);
  const sms = input.method === "sms";
  if (sms && !smsMode()) throw smsNotSetUp();
  if (!rateLimit(`price-approval:${user.id}`, 60, 3_600_000)) throw tooSoon("Too many approvals have been asked for. Try again later.");
  const now = new Date();

  const made = await db().transaction(async (tx) => {
    const approver = await lockUser(tx, input.approverId);
    if (!approver?.isActive || !approver.roles.includes("admin")) throw invalid("Choose an administrator", { approverId: "Choose an administrator" });
    if (!sms && !(approver.mfaEnabledAt && approver.mfaSecret)) throw invalid(`${approver.name} has no authenticator set up`, { method: "No authenticator" });
    const mobile = sms ? mobileOf(approver.phone) : "";
    if (sms && !mobile) throw invalid(`${approver.name} has no mobile number on their account`, { method: "No mobile number" });
    await checkWrongTries(tx, approver.id, user.id);

    if (sms) {
      const sent = await tx
        .select({ at: priceApprovals.createdAt })
        .from(priceApprovals)
        .where(and(eq(priceApprovals.approverId, approver.id), eq(priceApprovals.method, "sms"), gt(priceApprovals.createdAt, new Date(now.getTime() - 86_400_000))))
        .orderBy(desc(priceApprovals.createdAt));
      if (sent[0] && now.getTime() - sent[0].at.getTime() < RESEND_SECONDS * 1000) throw tooSoon("A code has just been sent. Wait a few seconds before asking again.");
      if (sent.length >= TEXTS_PER_DAY || sent.filter((s) => now.getTime() - s.at.getTime() < 3_600_000).length >= TEXTS_PER_HOUR) {
        throw tooSoon("Too many codes have been texted to this administrator. Use their authenticator app.");
      }
    }

    // Only the newest request for these prices can be completed.
    await tx.update(priceApprovals).set({ usedAt: now }).where(and(eq(priceApprovals.requestedBy, user.id), eq(priceApprovals.fingerprint, challenge.f), isNull(priceApprovals.usedAt)));
    const id = crypto.randomUUID();
    const code = sms ? String(crypto.randomInt(1_000_000)).padStart(6, "0") : "";
    await tx.insert(priceApprovals).values({
      id,
      requestedBy: user.id,
      approverId: approver.id,
      method: input.method,
      fingerprint: challenge.f,
      codeHash: sms ? sign("code", `${id}:${code}`) : null,
      expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000),
      createdAt: now,
    });
    return { id, code, mobile, approverId: approver.id, approverName: approver.name };
  });

  if (sms) {
    try {
      await sendCodeSms(made.mobile, made.code);
    } catch (err) {
      // It still counts against the limits: a slow reply may follow a message that did go.
      await db().update(priceApprovals).set({ usedAt: new Date() }).where(eq(priceApprovals.id, made.id));
      throw err;
    }
    await audit(db(), { name: user.name, id: user.id }, { module: "account", recordId: made.approverId, label: made.approverName, action: "Price approval code texted" });
  }
  return { id: made.id, method: input.method, minutes: CODE_MINUTES, resendSeconds: RESEND_SECONDS, shownOnServer: sms && smsMode() === "log" };
}

/** The administrator's six digits. The right ones make the approval ready to be used. */
export async function verifyApproval(user: AuthUser, input: z.output<typeof approvalVerifySchema>): Promise<{ id: string }> {
  mayAsk(user);
  const now = new Date();

  // A wrong code is returned, not thrown, so that the count of tries is kept.
  const out = await db().transaction(async (tx) => {
    const [held] = await tx
      .select()
      .from(priceApprovals)
      .where(and(eq(priceApprovals.id, input.id), eq(priceApprovals.requestedBy, user.id)))
      .for("update");
    if (!held || held.usedAt || held.verifiedAt || held.expiresAt <= now) return { problem: "That code has run out. Ask for a new one." };
    const approver = await lockUser(tx, held.approverId);
    if (!approver?.isActive || !approver.roles.includes("admin")) return { problem: "That administrator can no longer approve" };
    await checkWrongTries(tx, approver.id, user.id);

    let right = false;
    if (held.method === "sms") right = same(held.codeHash ?? "", sign("code", `${held.id}:${input.code}`));
    else if (approver.mfaEnabledAt && approver.mfaSecret) {
      const step = matchStep(approver.mfaSecret, input.code, approver.mfaLastStep);
      if (step !== null) {
        // A code is good once, here or at sign-in.
        await tx.update(users).set({ mfaLastStep: step }).where(eq(users.id, approver.id));
        right = true;
      }
    }

    if (!right) {
      const tries = held.tries + 1;
      await tx.update(priceApprovals).set({ tries, usedAt: tries >= TRIES ? now : null }).where(eq(priceApprovals.id, held.id));
      await audit(tx, { name: user.name, id: user.id }, { module: "account", recordId: approver.id, label: approver.name, action: "Wrong price approval code" });
      if (tries >= TRIES) return { problem: "Too many wrong tries. Ask for a new code." };
      return { problem: held.method === "app" ? "That code is not right. Try the next one the app shows." : "That code is not right. Check the latest text message." };
    }

    await tx
      .update(priceApprovals)
      .set({ verifiedAt: now, expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000) })
      .where(eq(priceApprovals.id, held.id));
    return { id: held.id };
  });

  if (out.id === undefined) throw new AppError(422, "INVALID", out.problem, { code: out.problem });
  return { id: out.id };
}
