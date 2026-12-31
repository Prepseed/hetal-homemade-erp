/**
 * Who changed what. Every module writes here as it saves; order steps stay in `order_events` (written by the order
 * book) and the audit screen reads both together. Entries are never edited or deleted. Labels and changes are sealed,
 * so searching happens here, after decrypting.
 */
import { formatMoney, type AuditEntry, type AuditModule, type AuditPage, type FieldChange } from "@hetal/core";
import { and, desc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db, type Executor } from "../db/client";
import { auditLog, orderEvents, orders } from "../db/schema";

/** Who is doing it. `id` is left out for scripts, scheduled jobs and the public form. */
export interface By {
  name: string;
  id?: string | null;
}

export interface AuditInput {
  module: AuditModule;
  recordId?: string | null;
  /** What the record is called: a sweet's name, an order number, a person's name. */
  label: string;
  /** Past tense, short: "Created", "Price changed", "Switched off". */
  action: string;
  changes?: FieldChange[];
}

/** Write inside the same transaction as the change, so neither can happen without the other. */
export async function audit(executor: Executor, by: By, entry: AuditInput): Promise<void> {
  await executor.insert(auditLog).values({
    module: entry.module,
    recordId: entry.recordId ?? null,
    label: entry.label,
    action: entry.action,
    changes: entry.changes ?? [],
    byName: by.name,
    userId: by.id ?? null,
  });
}

/** Many records written at once, in one statement for each few hundred. */
export async function auditMany(executor: Executor, by: By, entries: readonly AuditInput[]): Promise<void> {
  for (let start = 0; start < entries.length; start += 500) {
    await executor.insert(auditLog).values(
      entries.slice(start, start + 500).map((entry) => ({
        module: entry.module,
        recordId: entry.recordId ?? null,
        label: entry.label,
        action: entry.action,
        changes: entry.changes ?? [],
        byName: by.name,
        userId: by.id ?? null,
      })),
    );
  }
}

/** How one field is named, and written, in the history. */
export interface FieldSpec {
  label: string;
  show?: (value: unknown) => string;
}

export const showMoney = (value: unknown) => (typeof value === "number" ? formatMoney(value) : "");
export const showYesNo = (value: unknown) => (value ? "Yes" : "No");

const plain = (value: unknown): string => (value === null || value === undefined ? "" : Array.isArray(value) ? value.join(", ") : String(value));

/**
 * The fields that differ, ready to store. `before` is null for a new record: only what was filled in is listed.
 * Fields not named in `spec` are never recorded (so never a password hash).
 */
export function diff(before: object | null, after: object, spec: Record<string, FieldSpec>): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [key, { label, show = plain }] of Object.entries(spec)) {
    const next = (after as Record<string, unknown>)[key];
    if (next === undefined) continue;
    const previous = before ? (before as Record<string, unknown>)[key] : undefined;
    const from = before ? show(previous) : "";
    const to = show(next);
    if (before ? from !== to : to !== "" && next !== null && next !== false) changes.push({ field: label, from, to });
  }
  return changes;
}

const HAS_SCREEN: readonly AuditModule[] = ["order", "payment", "product", "box", "customer", "offer"];
const refFor = (module: AuditModule, recordId: string | null) => (recordId && HAS_SCREEN.includes(module) ? encryptId(recordId) : null);

const toEntry = (r: typeof auditLog.$inferSelect): AuditEntry => ({
  id: r.id,
  at: r.createdAt.toISOString(),
  by: r.byName,
  module: r.module as AuditModule,
  recordId: r.recordId,
  ref: refFor(r.module as AuditModule, r.recordId),
  label: r.label,
  action: r.action,
  changes: r.changes,
});

/** The history of one record, newest first. */
export async function historyOf(module: AuditModule, recordId: string, limit = 200): Promise<AuditEntry[]> {
  const rows = await db()
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.module, module), eq(auditLog.recordId, recordId)))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
  return rows.map(toEntry);
}

export interface AuditFilter {
  module?: AuditModule;
  recordId?: string;
  /** Dates, inclusive, in India. */
  from?: string;
  to?: string;
  search?: string;
  limit?: number;
}

/** Labels are sealed, so a search reads this many of the newest entries and matches them here. */
const SCAN = 3000;
const startOf = (date: string) => new Date(`${date}T00:00:00+05:30`);
const dayAfter = (date: string) => new Date(startOf(date).getTime() + 86_400_000);

export async function listAudit(filter: AuditFilter = {}): Promise<AuditPage> {
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 1000);
  const take = filter.search ? SCAN : limit + 1;
  const { module, recordId, from, to } = filter;

  const logged: (SQL | undefined)[] = [];
  if (module) logged.push(eq(auditLog.module, module));
  if (recordId) logged.push(eq(auditLog.recordId, recordId));
  if (from) logged.push(gte(auditLog.createdAt, startOf(from)));
  if (to) logged.push(lt(auditLog.createdAt, dayAfter(to)));
  const own = (await db().select().from(auditLog).where(and(...logged)).orderBy(desc(auditLog.createdAt)).limit(take)).map(toEntry);

  // Order steps are already recorded, step by step, in the order book's own trail.
  let steps: AuditEntry[] = [];
  if (!module || module === "order" || module === "payment") {
    const where: (SQL | undefined)[] = [];
    if (module === "payment") where.push(eq(orderEvents.type, "payment"));
    if (recordId) where.push(eq(orderEvents.orderId, recordId));
    if (from) where.push(gte(orderEvents.createdAt, startOf(from)));
    if (to) where.push(lt(orderEvents.createdAt, dayAfter(to)));
    const rows = await db().select().from(orderEvents).where(and(...where)).orderBy(desc(orderEvents.createdAt)).limit(take);
    const ids = [...new Set(rows.map((r) => r.orderId))];
    const numbers = new Map(ids.length ? (await db().select({ id: orders.id, no: orders.orderNo }).from(orders).where(inArray(orders.id, ids))).map((o) => [o.id, o.no]) : []);
    steps = rows.map((r) => {
      const kind: AuditModule = r.type === "payment" ? "payment" : "order";
      return { id: r.id, at: r.createdAt.toISOString(), by: r.userName, module: kind, recordId: r.orderId, ref: refFor(kind, r.orderId), label: numbers.get(r.orderId) ?? "", action: r.text, changes: [] };
    });
  }

  let entries = [...own, ...steps].sort((a, z) => z.at.localeCompare(a.at));
  if (filter.search) {
    const needle = filter.search.trim().toLowerCase();
    entries = entries.filter((e) => [e.label, e.action, e.by, ...e.changes.flatMap((c) => [c.field, c.from, c.to])].some((text) => text.toLowerCase().includes(needle)));
  }
  return { entries: entries.slice(0, limit), more: entries.length > limit };
}
