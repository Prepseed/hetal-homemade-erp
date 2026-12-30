/** Expired sessions and unused order links are of no further use, and a link holds a phone number. */
import { and, isNull, lt, or } from "drizzle-orm";
import { db } from "../db/client";
import { orderLinks, sessions } from "../db/schema";

export async function housekeeping(now = new Date()): Promise<void> {
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  await db().delete(sessions).where(or(lt(sessions.expiresAt, weekAgo), lt(sessions.revokedAt, weekAgo)));
  await db().delete(orderLinks).where(and(isNull(orderLinks.orderId), lt(orderLinks.expiresAt, weekAgo)));
}
