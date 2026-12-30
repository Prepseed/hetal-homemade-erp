/**
 * Display formatting for an Indian business. Client-safe: no server imports, deterministic output.
 *
 * Why fixed locale AND fixed time zone: a "use client" component renders on the server (process zone, Asia/Kolkata)
 * and again in the browser (the visitor's zone). Letting either default would make the two renders disagree and
 * React reports a hydration mismatch. `en-IN` + `Asia/Kolkata` make both sides identical.
 */

export const APP_LOCALE = "en-IN";
export const APP_TIME_ZONE = "Asia/Kolkata";

const EMPTY = "—";

function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatNumber(value: number | string | null | undefined, options?: Intl.NumberFormatOptions): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? new Intl.NumberFormat(APP_LOCALE, options).format(n) : EMPTY;
}

/** `₹1,23,456.00` (lakh/crore digit grouping). Accepts the numeric strings Postgres `numeric` columns return. */
export function formatCurrency(
  amount: number | string | null | undefined,
  options: { currency?: string; fractionDigits?: number } = {},
): string {
  const { currency = "INR", fractionDigits = 2 } = options;
  return formatNumber(amount, {
    style: "currency",
    currency,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

/** Indian compact form for dashboards: `₹3.40 Cr`, `₹12.5 L`, `₹8.2 K`, below 1,000 as is. */
export function formatCompactCurrency(amount: number | string | null | undefined, currencySymbol = "₹"): string {
  if (amount === null || amount === undefined || amount === "") return EMPTY;
  const n = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(n)) return EMPTY;
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const round = (v: number) => Number(v.toFixed(2));
  const out = (v: number, suffix: string) => `${sign}${currencySymbol}${v}${suffix}`;
  if (abs >= 1e7) return out(round(abs / 1e7), " Cr");
  if (abs >= 1e5) {
    const lakhs = round(abs / 1e5);
    // 99,99,999 rounds to "100 L" at two decimals; that is 1 Cr, so promote instead of printing a three-digit lakh figure.
    return lakhs >= 100 ? out(round(abs / 1e7), " Cr") : out(lakhs, " L");
  }
  if (abs >= 1e3) {
    const thousands = round(abs / 1e3);
    return thousands >= 100 ? out(round(abs / 1e5), " L") : out(thousands, " K");
  }
  return out(round(abs), "");
}

/** `03 Nov 2026` */
export function formatDate(value: Date | string | number | null | undefined): string {
  const d = toDate(value);
  if (!d) return EMPTY;
  return new Intl.DateTimeFormat(APP_LOCALE, { day: "2-digit", month: "short", year: "numeric", timeZone: APP_TIME_ZONE }).format(d);
}

/** `03 Nov 2026, 1:48 pm` */
export function formatDateTime(value: Date | string | number | null | undefined): string {
  const d = toDate(value);
  if (!d) return EMPTY;
  return new Intl.DateTimeFormat(APP_LOCALE, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: APP_TIME_ZONE,
  }).format(d);
}

/** `just now`, `5 min ago`, `3 h ago`, `yesterday`, otherwise the full date-time. `now` is injectable for deterministic rendering. */
export function formatRelative(value: Date | string | number | null | undefined, now: number = Date.now()): string {
  const d = toDate(value);
  if (!d) return EMPTY;
  const seconds = Math.max(0, Math.floor((now - d.getTime()) / 1000));
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  if (seconds < 172_800) return "yesterday";
  return formatDateTime(d);
}
