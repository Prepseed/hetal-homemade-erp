/** Indian locale, Indian time zone, whatever machine this runs on. Money is integer paise everywhere. */

export const TIME_ZONE = "Asia/Kolkata";
const EMPTY = "—";

export function formatMoney(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return EMPTY;
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function formatWeight(grams: number): string {
  if (grams >= 1000) return `${Number((grams / 1000).toFixed(2))} kg`;
  return `${Number(grams.toFixed(1))} g`;
}

/** A stored `17:00` as `5:00 PM`; anything else (older free text) as it is. */
export function timeLabel(value: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}

export function packLabel(grams: number): string {
  return grams === 0 ? "each" : grams === 1000 ? "1 kg" : `${grams} g`;
}

/** Today as `YYYY-MM-DD` in India. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** `Wed, 23 Dec 2026` from a `YYYY-MM-DD` date (no time zone shifting). */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return EMPTY;
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

/** `Today`, `Tomorrow`, `Yesterday`, otherwise the day. */
export function relativeDay(iso: string, today: string = todayIso()): string {
  if (iso === today) return "Today";
  if (iso === addDays(today, 1)) return "Tomorrow";
  if (iso === addDays(today, -1)) return "Yesterday";
  return formatDay(iso);
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return EMPTY;
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: TIME_ZONE }).format(
    new Date(value),
  );
}

/** Keeps the last 10 digits of an Indian mobile number: `+91 98250 12345` -> `9825012345`. */
export function normalisePhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}
