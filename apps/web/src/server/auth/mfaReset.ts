/**
 * Removing a lost or unwanted authenticator with a code texted to the mobile number already on the account (never one
 * typed now, or a password alone could send the code anywhere). The password is asked again, so that a signed-in PC
 * left unattended is not enough.
 */
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { phoneSchema, type MfaResetSent, type SessionUser } from "@hetal/core";
import { and, desc, eq, gt, isNull, ne } from "drizzle-orm";
import { db } from "../db/client";
import { mfaResetCodes, sessions, users } from "../db/schema";
import { env } from "../env";
import { AppError, conflict } from "../http/errors";
import { disconnectUser } from "../realtime";
import { audit } from "../services/audit";
import { sendCodeSms, smsMode, smsNotSetUp } from "../sms";
import { forgetHits, rateLimit, tooMany } from "./rateLimit";
import { sessionUser, type AuthUser } from "./sessions";

const CODE_MINUTES = 10;
const RESEND_SECONDS = 30;
const CODES_PER_HOUR = 5;
const CODES_PER_DAY = 10;
const WRONG_PASSWORDS = 5;
const WRONG_WINDOW = 15 * 60_000;
const TRIES = 5;

const hashOf = (user: AuthUser, code: string) => crypto.createHmac("sha256", env().JWT_ACCESS_SECRET).update(`mfa-reset:${user.id}:${user.sessionId}:${code}`).digest("hex");
const tooSoon = (message: string) => new AppError(429, "RATE_LIMITED", message);
const nothingToReset = () => conflict("No authenticator is set up on this account");

/** The account's row, locked: two requests for one person take turns. */
const lockUser = async (tx: Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0], id: string) => (await tx.select().from(users).where(eq(users.id, id)).for("update"))[0]!;

async function checkPassword(user: AuthUser, password: string): Promise<void> {
  const limit = `mfa-reset-password:${user.id}`;
  if (tooMany(limit, WRONG_PASSWORDS, WRONG_WINDOW)) throw tooSoon("Too many wrong passwords. Try again in a few minutes.");
  const [row] = await db().select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (await bcrypt.compare(password, row!.passwordHash)) return;
  rateLimit(limit, WRONG_PASSWORDS, WRONG_WINDOW);
  await audit(db(), { name: user.name, id: user.id }, { module: "account", recordId: user.id, label: user.name, action: "Wrong password for an authenticator reset" });
  const message = "That password is not right";
  throw new AppError(422, "INVALID", message, { password: message });
}

export async function sendResetCode(user: AuthUser, password: string): Promise<MfaResetSent> {
  const mode = smsMode();
  if (!mode) throw smsNotSetUp();
  await checkPassword(user, password);
  const now = new Date();

  const made = await db().transaction(async (tx) => {
    const row = await lockUser(tx, user.id);
    if (!row.mfaEnabledAt) throw nothingToReset();
    const mobile = phoneSchema.safeParse(row.phone ?? "");
    if (!mobile.success) throw conflict("Your account has no mobile number. It is added under Staff, by you or another administrator.");

    const recent = await tx
      .select({ createdAt: mfaResetCodes.createdAt })
      .from(mfaResetCodes)
      .where(and(eq(mfaResetCodes.userId, user.id), gt(mfaResetCodes.createdAt, new Date(now.getTime() - 86_400_000))))
      .orderBy(desc(mfaResetCodes.createdAt));
    if (recent[0] && now.getTime() - recent[0].createdAt.getTime() < RESEND_SECONDS * 1000) throw tooSoon("A code has just been sent. Wait a few seconds before asking again.");
    if (recent.length >= CODES_PER_DAY) throw tooSoon("Too many codes have been asked for today. Try again tomorrow.");
    if (recent.filter((c) => now.getTime() - c.createdAt.getTime() < 3_600_000).length >= CODES_PER_HOUR) throw tooSoon("Too many codes have been asked for. Try again in an hour.");

    // Only the newest code of this sign-in works. Another sign-in cannot void it.
    await tx.update(mfaResetCodes).set({ usedAt: now }).where(and(eq(mfaResetCodes.sessionId, user.sessionId), isNull(mfaResetCodes.usedAt)));
    const code = String(crypto.randomInt(1_000_000)).padStart(6, "0");
    const [created] = await tx
      .insert(mfaResetCodes)
      .values({ userId: user.id, sessionId: user.sessionId, codeHash: hashOf(user, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000), createdAt: now })
      .returning({ id: mfaResetCodes.id });
    return { id: created!.id, code, mobile: mobile.data };
  });

  try {
    await sendCodeSms(made.mobile, made.code);
  } catch (err) {
    // It still counts against the limits: a slow reply may follow a message that did go.
    await db().update(mfaResetCodes).set({ usedAt: new Date() }).where(eq(mfaResetCodes.id, made.id));
    throw err;
  }
  const mobileEnding = made.mobile.slice(-4);
  await audit(db(), { name: user.name, id: user.id }, { module: "account", recordId: user.id, label: user.name, action: "Authenticator reset code sent", changes: [{ field: "Mobile ending", from: "", to: mobileEnding }] });
  return { mobileEnding, minutes: CODE_MINUTES, resendSeconds: RESEND_SECONDS, shownOnServer: mode === "log" };
}

/** The right code removes the authenticator and signs the account out everywhere else; a new one is set up next. */
export async function resetWithCode(user: AuthUser, code: string): Promise<SessionUser> {
  const now = new Date();
  const by = { name: user.name, id: user.id };
  const record = { module: "account", recordId: user.id, label: user.name } as const;

  // A wrong code is returned, not thrown, so that the count of tries is kept.
  const out = await db().transaction(async (tx) => {
    const row = await lockUser(tx, user.id);
    if (!row.mfaEnabledAt) throw nothingToReset();
    const [held] = await tx
      .select()
      .from(mfaResetCodes)
      .where(and(eq(mfaResetCodes.userId, user.id), eq(mfaResetCodes.sessionId, user.sessionId), isNull(mfaResetCodes.usedAt), gt(mfaResetCodes.expiresAt, now)))
      .orderBy(desc(mfaResetCodes.createdAt))
      .limit(1);
    if (!held) return { problem: "That code has run out. Send a new one." };

    if (!crypto.timingSafeEqual(Buffer.from(held.codeHash), Buffer.from(hashOf(user, code)))) {
      const tries = held.tries + 1;
      await tx.update(mfaResetCodes).set({ tries, usedAt: tries >= TRIES ? now : null }).where(eq(mfaResetCodes.id, held.id));
      await audit(tx, by, { ...record, action: "Wrong authenticator reset code" });
      return { problem: tries >= TRIES ? "Too many wrong tries. Send a new code." : "That code is not right. Check the latest text message." };
    }

    await tx.update(mfaResetCodes).set({ usedAt: now }).where(eq(mfaResetCodes.id, held.id));
    const cleared = { mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null, mfaRecovery: null };
    await tx.update(users).set(cleared).where(eq(users.id, user.id));
    // Anyone else holding the password would otherwise be free to set up the next authenticator.
    await tx.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.userId, user.id), ne(sessions.id, user.sessionId), isNull(sessions.revokedAt)));
    await tx.update(sessions).set({ mfaVerifiedAt: null }).where(eq(sessions.id, user.sessionId));
    await audit(tx, by, { ...record, action: "Authenticator reset", changes: [{ field: "Confirmed by", from: "", to: "A code sent to the account's mobile" }] });
    return { row: { ...row, ...cleared } };
  });

  if ("problem" in out) throw new AppError(422, "INVALID", out.problem!, { code: out.problem! });
  disconnectUser(user.id);
  // Wrong codes typed for the old authenticator must not hold up setting up the new one.
  forgetHits(`mfa:${user.id}`);
  return sessionUser(out.row, null);
}
