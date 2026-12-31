import { TIME_ZONE, type VoucherType } from "@hetal/core";
import { sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { counters } from "../db/schema";

export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/** Next number of a series. The row stays locked until the transaction ends, so no number is skipped or repeated. */
export async function nextNumber(tx: Tx, name: "order" | "invoice" | "bill" | "purchase" | "production" | "credit_note" | "debit_note" | `voucher_${VoucherType}`, start: number): Promise<number> {
  const [row] = await tx
    .insert(counters)
    .values({ name, value: start })
    .onConflictDoUpdate({ target: counters.name, set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value });
  return row!.value;
}

export const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/** A real calendar date, not only the right shape: the database answers `2026-02-30` with a server error. */
export function isRealDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Midnight in India at the start of a date, and at the end of it: for picking instants by day. */
export const startOfDay = (date: string) => new Date(`${date}T00:00:00+05:30`);
export const endOfDay = (date: string) => new Date(startOfDay(date).getTime() + 86_400_000);

/** The time in India, as `17:05`. */
export const clockTime = (now: Date = new Date()) => new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
