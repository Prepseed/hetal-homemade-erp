/** Active staff: for choosing who delivers an order or follows up a payment. */
import type { Person, Role } from "@hetal/core";
import { and, eq } from "drizzle-orm";
import { db, type Executor } from "../db/client";
import { users } from "../db/schema";

export async function listPeople(): Promise<Person[]> {
  const rows = await db().select({ id: users.id, name: users.name, roles: users.roles }).from(users).where(eq(users.isActive, true));
  return rows.map((u) => ({ id: u.id, name: u.name, roles: u.roles as Role[] })).sort((a, z) => a.name.localeCompare(z.name));
}

/** `null` when there is no such person, or their account is switched off. */
export async function activePerson(executor: Executor, id: string): Promise<{ id: string; name: string; phone: string } | null> {
  const [found] = await executor
    .select({ id: users.id, name: users.name, phone: users.phone })
    .from(users)
    .where(and(eq(users.id, id), eq(users.isActive, true)));
  return found ? { id: found.id, name: found.name, phone: found.phone ?? "" } : null;
}
