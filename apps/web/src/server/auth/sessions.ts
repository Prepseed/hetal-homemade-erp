/**
 * Access token (short JWT, `sub` + `sid`) + a database-backed rotating refresh token (only its SHA-256 is stored).
 * Every request still checks the live session and user row, so sign-out and deactivation take effect at once.
 */
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { MFA_HOURS, mfaRequired, permissionsFor, type Permission, type Role, type SessionUser } from "@hetal/core";
import { and, eq, isNull } from "drizzle-orm";
import { jwtVerify, SignJWT } from "jose";
import { db, type Executor } from "../db/client";
import { sessions, users } from "../db/schema";
import { env } from "../env";
import { AppError } from "../http/errors";
import { audit } from "../services/audit";
import { rateLimit } from "./rateLimit";

export interface AuthUser extends SessionUser {
  sessionId: string;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

const secret = () => new TextEncoder().encode(env().JWT_ACCESS_SECRET);
const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const GRACE_MS = 30_000;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

export const hashPassword = (password: string) => bcrypt.hash(password, 12);

/** Who is signed in, and whether the second step is still owed: `verifiedAt` is when this session last passed it. */
export function sessionUser(u: typeof users.$inferSelect, verifiedAt: Date | null): SessionUser {
  const until = verifiedAt ? new Date(verifiedAt.getTime() + MFA_HOURS * 3_600_000) : null;
  const mfa = !mfaRequired(u.roles) ? "ok" : !u.mfaEnabledAt ? "setup" : until && until > new Date() ? "ok" : "verify";
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    roles: u.roles,
    permissions: permissionsFor(u.roles as Role[]),
    mfa,
    mfaUntil: mfa === "ok" && mfaRequired(u.roles) ? until!.toISOString() : null,
  };
}

function signAccess(userId: string, sessionId: string): Promise<string> {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${env().ACCESS_TOKEN_TTL_MINUTES}m`)
    .sign(secret());
}

const expiry = () => new Date(Date.now() + env().REFRESH_DAYS * 86_400_000);
const newRefresh = () => crypto.randomBytes(48).toString("base64url");

// A wrong e-mail takes as long as a wrong password.
const DUMMY_HASH = "$2b$12$C6UzMDM.H6dfI/f/IKcEeO3Q0mYqC9gkPZ5Vn3s0nQj6xGq0m1b2W";

/* Sign-ins and refused attempts go into the history (module "account"). */

const signingInFrom = (client: "web" | "desktop") => ({ field: "From", from: "", to: client === "desktop" ? "Desktop app" : "Web browser" });

/**
 * A refused attempt. Nobody has signed in, so it is not put down to anyone: `label` (sealed) says which account or
 * e-mail was tried, and the unsealed "by" never holds what an outsider typed.
 */
function recordRefused(executor: Executor, client: "web" | "desktop", label: string, reason: string, userId?: string): Promise<void> {
  return audit(executor, { name: "Not signed in" }, { module: "account", recordId: userId, label, action: "Sign-in refused", changes: [{ field: "Reason", from: "", to: reason }, signingInFrom(client)] });
}

/** Anyone can type any e-mail, so only the first few unknown ones of an hour are written down: a flood cannot fill the log. */
const UNKNOWN_PER_HOUR = 10;
let unknownAt: number[] = [];

async function recordUnknown(client: "web" | "desktop", email: string): Promise<void> {
  const now = Date.now();
  unknownAt = unknownAt.filter((t) => now - t < 3_600_000);
  if (unknownAt.length >= UNKNOWN_PER_HOUR) return;
  unknownAt.push(now);
  await recordRefused(db(), client, email, unknownAt.length === UNKNOWN_PER_HOUR ? "Unknown e-mail (more of these this hour are not listed)" : "Unknown e-mail");
}

export async function signIn(email: string, password: string, client: "web" | "desktop"): Promise<{ user: SessionUser; tokens: Tokens }> {
  const [user] = await db().select().from(users).where(eq(users.email, email));
  const wrong = () => new AppError(401, "BAD_CREDENTIALS", "E-mail or password is not correct");
  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    await recordUnknown(client, email);
    throw wrong();
  }
  // Retries against a locked or switched-off account are written down once, not every time.
  const firstOfMany = () => rateLimit(`audit:refused:${user.id}`, 1, LOCK_MINUTES * 60_000);
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    if (firstOfMany()) await recordRefused(db(), client, user.name, "Account locked after wrong passwords", user.id);
    throw new AppError(429, "LOCKED", "Too many wrong passwords. Try again in a few minutes.");
  }
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    const failed = user.failedLogins + 1;
    const lock = failed >= LOCK_AFTER;
    await db().transaction(async (tx) => {
      await tx
        .update(users)
        .set({ failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null })
        .where(eq(users.id, user.id));
      await recordRefused(tx, client, user.name, lock ? `Wrong password: account locked for ${LOCK_MINUTES} minutes` : "Wrong password", user.id);
    });
    throw wrong();
  }
  if (!user.isActive) {
    if (firstOfMany()) await recordRefused(db(), client, user.name, "Account switched off", user.id);
    throw new AppError(403, "INACTIVE", "This account is switched off. Ask your administrator.");
  }

  const refreshToken = newRefresh();
  const session = await db().transaction(async (tx) => {
    await tx.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id));
    const [created] = await tx
      .insert(sessions)
      .values({ userId: user.id, tokenHash: sha256(refreshToken), client, expiresAt: expiry() })
      .returning({ id: sessions.id });
    await audit(tx, { name: user.name, id: user.id }, { module: "account", recordId: user.id, label: user.name, action: "Signed in", changes: [signingInFrom(client)] });
    return created!;
  });
  return { user: sessionUser(user, null), tokens: { accessToken: await signAccess(user.id, session.id), refreshToken } };
}

export async function refreshSession(refreshToken: string): Promise<{ tokens: Tokens; client: string }> {
  const gone = () => new AppError(401, "SESSION_ENDED", "Please sign in again");
  const hash = sha256(refreshToken);
  let [session] = await db().select().from(sessions).where(and(eq(sessions.tokenHash, hash), isNull(sessions.revokedAt)));
  if (!session) {
    [session] = await db().select().from(sessions).where(and(eq(sessions.previousHash, hash), isNull(sessions.revokedAt)));
    if (!session) throw gone();
    // Replaying a rotated token later than the grace window means it was copied: end the session.
    if (!session.rotatedAt || Date.now() - session.rotatedAt.getTime() > GRACE_MS) {
      await db().update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, session.id));
      throw gone();
    }
  }
  if (session.expiresAt < new Date()) throw gone();
  const [user] = await db().select().from(users).where(eq(users.id, session.userId));
  if (!user?.isActive) throw gone();

  const next = newRefresh();
  await db()
    .update(sessions)
    .set({ tokenHash: sha256(next), previousHash: hash, rotatedAt: new Date(), expiresAt: expiry() })
    .where(eq(sessions.id, session.id));
  return { tokens: { accessToken: await signAccess(user.id, session.id), refreshToken: next }, client: session.client };
}

export async function signOut(refreshToken: string | undefined, sessionId: string | undefined): Promise<void> {
  const where = sessionId ? eq(sessions.id, sessionId) : refreshToken ? eq(sessions.tokenHash, sha256(refreshToken)) : null;
  if (where) await db().update(sessions).set({ revokedAt: new Date() }).where(where);
}

export async function revokeAllSessions(userId: string): Promise<void> {
  await db().update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, userId));
}

export async function authenticate(accessToken: string | undefined): Promise<AuthUser | null> {
  if (!accessToken) return null;
  try {
    const { payload } = await jwtVerify(accessToken, secret(), { algorithms: ["HS256"] });
    const [row] = await db()
      .select({ user: users, session: sessions })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, String(payload.sid)), isNull(sessions.revokedAt)));
    if (!row || !row.user.isActive || row.user.id !== payload.sub) return null;
    return { ...sessionUser(row.user, row.session.mfaVerifiedAt), sessionId: row.session.id };
  } catch {
    return null;
  }
}

export const can = (user: AuthUser, permission: Permission) => user.permissions.includes(permission);
