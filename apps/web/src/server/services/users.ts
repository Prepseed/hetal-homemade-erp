import { ROLE_LABELS, type Role, type StaffUser } from "@hetal/core";
import bcrypt from "bcryptjs";
import { asc, eq, max } from "drizzle-orm";
import { rateLimit, tooMany } from "../auth/rateLimit";
import { hashPassword, revokeAllSessions, type AuthUser } from "../auth/sessions";
import { db } from "../db/client";
import { sessions, users } from "../db/schema";
import { AppError, conflict, invalid, notFound } from "../http/errors";
import { changed, disconnectUser } from "../realtime";
import { audit, diff, showYesNo, type FieldSpec } from "./audit";
import { isUniqueViolation } from "./util";

const toStaff = (u: typeof users.$inferSelect): StaffUser => ({ id: u.id, name: u.name, email: u.email, phone: u.phone ?? "", roles: u.roles as Role[], isActive: u.isActive });

/** What the history records about a person. The password and its hash are not among them. */
const FIELDS: Record<string, FieldSpec> = {
  name: { label: "Name" },
  email: { label: "E-mail" },
  phone: { label: "Mobile" },
  roles: { label: "Roles", show: (value) => ((value ?? []) as Role[]).map((role) => ROLE_LABELS[role] ?? role).join(", ") },
  isActive: { label: "Can sign in", show: showYesNo },
};

export async function listUsers(): Promise<StaffUser[]> {
  const [people, seen] = await Promise.all([
    db().select().from(users).orderBy(asc(users.name)),
    db()
      .select({ userId: sessions.userId, signedIn: max(sessions.createdAt), renewed: max(sessions.rotatedAt) })
      .from(sessions)
      .groupBy(sessions.userId),
  ]);
  const last = new Map(seen.map((s) => [s.userId, s.renewed && s.signedIn && s.renewed > s.signedIn ? s.renewed : s.signedIn]));
  return people.map((u) => ({
    ...toStaff(u),
    createdAt: u.createdAt.toISOString(),
    lastSeenAt: last.get(u.id)?.toISOString() ?? null,
    locked: Boolean(u.lockedUntil && u.lockedUntil > new Date()),
  }));
}

const WRONG_ALLOWED = 5;
const WRONG_WINDOW = 15 * 60_000;

/** A new mobile or password on your own account takes the old password: a PC left signed in must not be enough. */
async function confirmOwnChange(input: { phone: string; password?: string; currentPassword?: string }, id: string): Promise<void> {
  const [me] = await db().select({ phone: users.phone, passwordHash: users.passwordHash }).from(users).where(eq(users.id, id));
  if (!me || (!input.password && (input.phone || "") === (me.phone ?? ""))) return;
  const limit = `own-password:${id}`;
  if (tooMany(limit, WRONG_ALLOWED, WRONG_WINDOW)) throw new AppError(429, "RATE_LIMITED", "Too many wrong passwords. Try again in a few minutes.");
  if (input.currentPassword) {
    if (await bcrypt.compare(input.currentPassword, me.passwordHash)) return;
    rateLimit(limit, WRONG_ALLOWED, WRONG_WINDOW);
  }
  const message = input.currentPassword ? "That password is not right" : "Enter your current password";
  throw invalid(message, { currentPassword: message });
}

export async function saveUser(input: { name: string; email: string; phone: string; roles: Role[]; isActive: boolean; password?: string; currentPassword?: string }, actor: AuthUser, id?: string): Promise<StaffUser> {
  const values = { name: input.name, email: input.email, phone: input.phone || null, roles: input.roles, isActive: input.isActive };
  try {
    if (!id) {
      if (!input.password) throw invalid("Set a first password", { password: "Set a first password" });
      const passwordHash = await hashPassword(input.password);
      const created = await db().transaction(async (tx) => {
        const [row] = await tx
          .insert(users)
          .values({ ...values, passwordHash })
          .returning();
        const saved = toStaff(row!);
        await audit(tx, actor, { module: "staff", recordId: saved.id, label: saved.name, action: "Created", changes: diff(null, saved, FIELDS) });
        return saved;
      });
      changed("users");
      return created;
    }
    if (id === actor.id && (!input.isActive || !input.roles.includes("admin"))) throw conflict("You cannot switch off or demote your own account");
    if (id === actor.id) await confirmOwnChange(input, id);
    // Hashing is slow on purpose: done before the row is locked.
    const reset = input.password ? { passwordHash: await hashPassword(input.password), failedLogins: 0, lockedUntil: null } : {};
    const updated = await db().transaction(async (tx) => {
      const [before] = await tx.select().from(users).where(eq(users.id, id)).for("update");
      if (!before) throw notFound("That person");
      const [after] = await tx
        .update(users)
        .set({ ...values, ...reset })
        .where(eq(users.id, id))
        .returning();
      const saved = toStaff(after!);
      const changes = diff(toStaff(before), saved, FIELDS);
      let headline = changes.length ? "Details changed" : "";
      if (before.isActive !== saved.isActive) headline = saved.isActive ? "Switched on" : "Switched off";
      const action = input.password ? (headline ? `${headline}, password reset` : "Password reset") : headline;
      if (action) await audit(tx, actor, { module: "staff", recordId: id, label: saved.name, action, changes });
      return saved;
    });
    if (!input.isActive || (input.password && id !== actor.id)) {
      await revokeAllSessions(id);
      disconnectUser(id);
    }
    changed("users");
    return updated;
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("Someone already signs in with this e-mail");
    throw err;
  }
}
