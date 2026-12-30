/**
 * The second step of signing in, for administrators: a code from an authenticator app. It is set up the first time they
 * sign in and asked again every `MFA_HOURS`, without signing them out. `route()` refuses everything else until it is done.
 */
import crypto from "node:crypto";
import type { MfaSetup, SessionUser } from "@hetal/core";
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { db } from "../db/client";
import { sessions, users } from "../db/schema";
import { AppError, conflict } from "../http/errors";
import { audit } from "../services/audit";
import { rateLimit, tooMany } from "./rateLimit";
import { sessionUser, type AuthUser } from "./sessions";
import { matchStep, newSecret } from "./totp";

const ISSUER = "Hetal Homemade's ERP";
const WRONG_ALLOWED = 5;
const WRONG_WINDOW = 15 * 60_000;
/** Without the letters and digits that are mistaken for one another. 32 of them, so a random byte picks evenly. */
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const tidy = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
function newRecoveryCode(): string {
  const text = Array.from(crypto.randomBytes(10), (b) => RECOVERY_ALPHABET[b % 32]).join("");
  return `${text.slice(0, 5)}-${text.slice(5)}`;
}

/** The secret for the authenticator app. The same one until a first code proves the app has it, so a reload is harmless. */
export async function startSetup(user: AuthUser): Promise<MfaSetup> {
  // Never for an account that has one: that would let a password alone replace it.
  if (user.mfa !== "setup") throw conflict("An authenticator is already set up for this account");
  const secret = await db().transaction(async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, user.id)).for("update");
    if (row!.mfaSecret) return row!.mfaSecret;
    const made = newSecret();
    await tx.update(users).set({ mfaSecret: made }).where(eq(users.id, user.id));
    return made;
  });
  const uri = `otpauth://totp/${encodeURIComponent(`${ISSUER}:${user.email}`)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}`;
  return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 400 }) };
}

/** Takes the app's six digits or, once set up, a recovery code. The first good code turns it on and returns those. */
export async function verifyCode(user: AuthUser, input: string): Promise<{ user: SessionUser; recoveryCodes?: string[] }> {
  const limit = `mfa:${user.id}`;
  if (tooMany(limit, WRONG_ALLOWED, WRONG_WINDOW)) throw new AppError(429, "RATE_LIMITED", "Too many wrong codes. Try again in a few minutes.");
  const code = tidy(input);
  const now = new Date();
  const by = { name: user.name, id: user.id };
  const record = { module: "account", recordId: user.id, label: user.name } as const;

  const done = await db().transaction(async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, user.id)).for("update");
    const enrolling = !row!.mfaEnabledAt;
    if (!row!.mfaSecret) throw conflict("Start the setup again");
    let set: Partial<typeof users.$inferInsert>;
    let recoveryCodes: string[] | undefined;

    if (/^\d{6}$/.test(code)) {
      const step = matchStep(row!.mfaSecret, code, row!.mfaLastStep);
      if (step === null) return null;
      set = { mfaLastStep: step };
      if (enrolling) {
        recoveryCodes = Array.from({ length: 8 }, newRecoveryCode);
        set = { ...set, mfaEnabledAt: now, mfaRecovery: recoveryCodes.map((c) => sha256(tidy(c))) };
      }
      await audit(tx, by, { ...record, action: enrolling ? "Authenticator set up" : "Authenticator code accepted" });
    } else {
      const held = row!.mfaRecovery ?? [];
      const left = held.filter((hash) => hash !== sha256(code));
      if (enrolling || left.length === held.length) return null;
      set = { mfaRecovery: left };
      await audit(tx, by, { ...record, action: `Recovery code used (${left.length} left)` });
    }

    await tx.update(users).set(set).where(eq(users.id, user.id));
    await tx.update(sessions).set({ mfaVerifiedAt: now }).where(eq(sessions.id, user.sessionId));
    return { row: { ...row!, ...set }, recoveryCodes };
  });

  if (!done) {
    rateLimit(limit, WRONG_ALLOWED, WRONG_WINDOW);
    await audit(db(), by, { ...record, action: "Wrong authenticator code" });
    const message = "That code is not right. Try the next one the app shows.";
    throw new AppError(422, "INVALID", message, { code: message });
  }
  return { user: sessionUser(done.row, now), recoveryCodes: done.recoveryCodes };
}
