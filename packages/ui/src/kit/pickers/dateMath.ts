import { APP_TIME_ZONE } from "../../lib/format";

/**
 * Pure calendar / clock arithmetic for the date and time pickers. Client-safe, deterministic, and free of `Date` parsing:
 * `new Date("2026-11-04")` is read as UTC midnight and drifts a day in other zones, so a calendar day here is only ever a
 * `YYYY-MM-DD` string that is converted through integer day numbers (proleptic Gregorian, days since 1970-01-01).
 *
 * Value formats (identical to the native inputs they replace):
 *   date       "YYYY-MM-DD"
 *   time       "HH:mm" (24-hour, even when shown as 12-hour)
 *   date-time  "YYYY-MM-DDTHH:mm" (wall clock, no zone)
 *   ""         empty
 */

/** Sunday-first, the same as the leave and attendance calendars (`WEEK_HEAD` there starts at "Sun"). 0 = Sunday ... 6 = Saturday. */
export const WEEK_START = 0;

export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_MIN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

const pad2 = (n: number): string => String(n).padStart(2, "0");
const pad4 = (n: number): string => String(n).padStart(4, "0");

export interface Ymd {
  y: number;
  /** 1..12 */
  m: number;
  d: number;
}

/* ------------------------------------------------------------------------------------------------- day numbers */

/** Days since 1970-01-01 of a civil date (Howard Hinnant's algorithm; exact for the whole Gregorian range). */
function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(days: number): Ymd {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
}

export function daysInMonth(y: number, m: number): number {
  return civilFromDays(daysFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1).d;
}

export function toIso(y: number, m: number, d: number): string {
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parsed parts of a valid `YYYY-MM-DD`, or null (also for impossible dates such as 2026-02-30). */
export function parseIso(value: string | null | undefined): Ymd | null {
  if (!value) return null;
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export function isIsoDate(value: string | null | undefined): value is string {
  return parseIso(value) !== null;
}

function dayNumber(iso: string): number {
  const parts = parseIso(iso);
  return parts ? daysFromCivil(parts.y, parts.m, parts.d) : Number.NaN;
}

function fromDayNumber(days: number): string {
  const { y, m, d } = civilFromDays(days);
  return toIso(y, m, d);
}

export function addDays(iso: string, days: number): string {
  return fromDayNumber(dayNumber(iso) + days);
}

/** Same day-of-month `months` later, pulled back to the last day when the target month is shorter (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(iso: string, months: number): string {
  const parts = parseIso(iso);
  if (!parts) return iso;
  const index = parts.y * 12 + (parts.m - 1) + months;
  const y = Math.floor(index / 12);
  const m = (((index % 12) + 12) % 12) + 1;
  return toIso(y, m, Math.min(parts.d, daysInMonth(y, m)));
}

export function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function endOfMonth(iso: string): string {
  const parts = parseIso(iso);
  return parts ? toIso(parts.y, parts.m, daysInMonth(parts.y, parts.m)) : iso;
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(iso: string): number {
  return (((dayNumber(iso) + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
}

/** Column (0..6) of a day in a grid whose first column is `WEEK_START`. */
export function weekColumn(iso: string): number {
  return (weekdayOf(iso) - WEEK_START + 7) % 7;
}

export function startOfWeek(iso: string): string {
  return addDays(iso, -weekColumn(iso));
}

export function endOfWeek(iso: string): string {
  return addDays(iso, 6 - weekColumn(iso));
}

/** Whole-month offset of `b` from `a` (both any day of their month). */
export function monthDiff(a: string, b: string): number {
  const pa = parseIso(a);
  const pb = parseIso(b);
  return pa && pb ? (pb.y - pa.y) * 12 + (pb.m - pa.m) : 0;
}

/** ISO strings of equal length compare correctly as text. */
export function minIso(a: string, b: string): string {
  return a <= b ? a : b;
}

export function maxIso(a: string, b: string): string {
  return a >= b ? a : b;
}

export function clampIso(iso: string, min?: string, max?: string): string {
  let out = iso;
  if (min && isIsoDate(min) && out < min) out = min;
  if (max && isIsoDate(max) && out > max) out = max;
  return out;
}

/** The grid of one month: 6 rows x 7 columns (fixed height so the panel never jumps), `null` for days of the neighbouring months. */
export function monthMatrix(monthStart: string): (string | null)[][] {
  const first = startOfMonth(monthStart);
  const parts = parseIso(first);
  if (!parts) return [];
  const lead = weekColumn(first);
  const total = daysInMonth(parts.y, parts.m);
  const rows: (string | null)[][] = [];
  for (let row = 0; row < 6; row++) {
    const cells: (string | null)[] = [];
    for (let col = 0; col < 7; col++) {
      const day = row * 7 + col - lead + 1;
      cells.push(day >= 1 && day <= total ? toIso(parts.y, parts.m, day) : null);
    }
    rows.push(cells);
  }
  return rows;
}

/* ------------------------------------------------------------------------------------------------- today (IST) */

// Built once. `en-CA` + formatToParts so no locale quirk can reorder the fields; the zone is explicit because the browser
// may be anywhere and a server may run in UTC (see bootTimeZone.ts / fiscalYear.ts for the same reasoning).
const IST_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function istParts(now: Date): { date: string; minutes: number } {
  const parts = IST_PARTS.formatToParts(now);
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return { date: toIso(get("year"), get("month"), get("day")), minutes: (get("hour") % 24) * 60 + get("minute") };
}

/** Today's calendar date in Asia/Kolkata as `YYYY-MM-DD`, whatever zone the browser is in. */
export function todayIso(now: Date = new Date()): string {
  return istParts(now).date;
}

/** Minutes since midnight in Asia/Kolkata right now. */
export function nowMinutesIst(now: Date = new Date()): number {
  return istParts(now).minutes;
}

/** Indian financial year (1 April - 31 March) containing the IST date `iso`. */
export function fiscalYearBounds(iso: string): { from: string; to: string } {
  const parts = parseIso(iso);
  if (!parts) return { from: iso, to: iso };
  const startYear = parts.m >= 4 ? parts.y : parts.y - 1;
  return { from: toIso(startYear, 4, 1), to: toIso(startYear + 1, 3, 31) };
}

/* ------------------------------------------------------------------------------------------------------- time */

const TIME_24 = /^(\d{2}):(\d{2})$/;

/** Minutes since midnight of a valid `HH:mm`, or null. */
export function timeToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = TIME_24.exec(value);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h <= 23 && m <= 59 ? h * 60 + m : null;
}

export function isTime(value: string | null | undefined): value is string {
  return timeToMinutes(value) !== null;
}

export function minutesToTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(minutes)));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

/** `9:30 AM` (12-hour) or `09:30` (24-hour). Empty string for an invalid time. */
export function formatTime(value: string, hour12: boolean): string {
  const minutes = timeToMinutes(value);
  if (minutes === null) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!hour12) return `${pad2(h)}:${pad2(m)}`;
  const suffix = h >= 12 ? "PM" : "AM";
  return `${h % 12 === 0 ? 12 : h % 12}:${pad2(m)} ${suffix}`;
}

/* ------------------------------------------------------------------------------------------------- date-time */

/** `YYYY-MM-DDTHH:mm` split into its parts; either part is "" when missing or malformed. */
export function splitDateTime(value: string | null | undefined): { date: string; time: string } {
  if (!value) return { date: "", time: "" };
  const [datePart = "", timePart = ""] = value.split("T");
  return { date: isIsoDate(datePart) ? datePart : "", time: isTime(timePart.slice(0, 5)) ? timePart.slice(0, 5) : "" };
}

export function joinDateTime(date: string, time: string): string {
  return `${date}T${time}`;
}

/** Normalises a min / max given as a date (`YYYY-MM-DD`) or a full date-time to `{ date, time }` (time is "" for a bare date). */
export function parseBound(value: string | undefined): { date: string; time: string } | null {
  if (!value) return null;
  const parts = splitDateTime(value);
  return parts.date ? parts : null;
}

/* ---------------------------------------------------------------------------------------------------- display */

/** `04 Nov 2026`; "" for an empty / invalid value. */
export function formatDisplayDate(iso: string | null | undefined): string {
  const parts = parseIso(iso);
  return parts ? `${pad2(parts.d)} ${MONTHS_SHORT[parts.m - 1]} ${parts.y}` : "";
}

/** `04 Nov 2026, 9:30 AM`. */
export function formatDisplayDateTime(value: string, hour12: boolean): string {
  const { date, time } = splitDateTime(value);
  if (!date) return "";
  return time ? `${formatDisplayDate(date)}, ${formatTime(time, hour12)}` : formatDisplayDate(date);
}

/**
 * `01 Nov - 07 Nov 2026` (the year is written once when both ends share it), `04 Nov 2026` for a single day,
 * `From 04 Nov 2026` / `Until 04 Nov 2026` for an open-ended range, "" when both ends are empty.
 */
export function formatRangeDisplay(from: string, to: string): string {
  const a = parseIso(from);
  const b = parseIso(to);
  if (a && b) {
    if (from === to) return formatDisplayDate(from);
    const left = a.y === b.y ? `${pad2(a.d)} ${MONTHS_SHORT[a.m - 1]}` : formatDisplayDate(from);
    return `${left} - ${formatDisplayDate(to)}`;
  }
  if (a) return `From ${formatDisplayDate(from)}`;
  if (b) return `Until ${formatDisplayDate(to)}`;
  return "";
}

/** `Wednesday 4 November 2026`, the accessible name of a calendar day. */
export function formatAriaDate(iso: string): string {
  const parts = parseIso(iso);
  return parts ? `${WEEKDAYS_LONG[weekdayOf(iso)]} ${parts.d} ${MONTHS_LONG[parts.m - 1]} ${parts.y}` : iso;
}

/* ---------------------------------------------------------------------------------------------- typed input */

/** `nov`, `Nov`, `November`, `sept`: the first three letters decide. */
function monthFromWord(word: string): number | null {
  const lower = word.toLowerCase();
  if (lower.length < 3) return null;
  const index = MONTHS_LONG.findIndex((name) => name.slice(0, 3).toLowerCase() === lower.slice(0, 3));
  return index >= 0 ? index + 1 : null;
}

/** Two-digit years follow the JS convention: 00-49 are 20xx, 50-99 are 19xx. Other lengths other than 4 digits are rejected. */
function expandYear(raw: string): number | null {
  if (raw.length === 2) {
    const yy = Number(raw);
    return yy <= 49 ? 2000 + yy : 1900 + yy;
  }
  if (raw.length === 4) return Number(raw);
  return null;
}

function validYmd(y: number | null, m: number | null, d: number | null): string | null {
  if (y === null || m === null || d === null) return null;
  if (y < 1000 || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return toIso(y, m, d);
}

/**
 * The way staff say a date: `t` today, `tm` tomorrow, `+3`, `25` (the next 25th), `25/12` (the next 25 December).
 * `undefined` when the text is not one of these forms, so the full forms are tried.
 */
function parseQuickDate(text: string, today: string): string | null | undefined {
  if (text === "t" || text === "today") return today;
  if (text === "tm" || text === "tomorrow") return addDays(today, 1);
  const plus = /^\+(\d{1,3})$/.exec(text);
  if (plus) return addDays(today, Number(plus[1]));
  const y = Number(today.slice(0, 4));
  if (/^\d{1,2}$/.test(text)) {
    for (let ahead = 0; ahead < 3; ahead++) {
      const month = addMonths(startOfMonth(today), ahead);
      const candidate = validYmd(Number(month.slice(0, 4)), Number(month.slice(5, 7)), Number(text));
      if (candidate && candidate >= today) return candidate;
    }
    return null;
  }
  const dayMonth = /^(\d{1,2})[\s/.-]+(\d{1,2})$/.exec(text);
  if (dayMonth) {
    const thisYear = validYmd(y, Number(dayMonth[2]), Number(dayMonth[1]));
    return thisYear && thisYear >= today ? thisYear : validYmd(y + 1, Number(dayMonth[2]), Number(dayMonth[1]));
  }
  return undefined;
}

/**
 * Reads a typed date, DAY FIRST (Indian order): `04/11/2026`, `4-11-26`, `04.11.2026`, `04112026`, `041126`, `4 Nov 2026`,
 * `4-nov-26`, and an ISO `2026-11-04`. Returns `YYYY-MM-DD`, or null when it is not a real calendar date.
 */
export function parseTypedDate(text: string, today: string = todayIso()): string | null {
  const input = text.trim();
  if (!input) return null;
  const quick = parseQuickDate(input.toLowerCase(), today);
  if (quick !== undefined) return quick;

  if (/^\d+$/.test(input)) {
    if (input.length === 8) {
      return (
        validYmd(Number(input.slice(4)), Number(input.slice(2, 4)), Number(input.slice(0, 2))) ??
        validYmd(Number(input.slice(0, 4)), Number(input.slice(4, 6)), Number(input.slice(6))) // 20261104 pasted year-first
      );
    }
    if (input.length === 6) return validYmd(expandYear(input.slice(4)), Number(input.slice(2, 4)), Number(input.slice(0, 2)));
    return null;
  }

  const match = /^(\d{1,4})[\s/.-]+(\d{1,2}|[A-Za-z]{3,9})\.?[\s/.,-]+(\d{2}|\d{4})$/.exec(input);
  if (!match) return null;
  const [, first = "", second = "", third = ""] = match;
  const month = /^\d+$/.test(second) ? Number(second) : monthFromWord(second);
  if (first.length === 4) {
    // Year first: only the numeric ISO-like form makes sense (`2026-11-04`).
    return validYmd(Number(first), month, Number(third));
  }
  if (first.length > 2) return null;
  return validYmd(expandYear(third), month, Number(first));
}

/**
 * Reads a typed time: `930`, `0930`, `9:30`, `9.30`, `21:30`, `9 pm`, `9:30 pm`, `930pm`, `12 am`. Returns `HH:mm` or null.
 * Without am / pm the hour is on the 24-hour clock (a bare `9` is 09:00).
 */
export function parseTypedTime(text: string): string | null {
  const input = text.trim().toLowerCase().replace(/\./g, ":").replace(/\s+/g, " ");
  const match = /^(\d{1,2})(?::?(\d{2}))?\s*(a|p|am|pm|a:m:|p:m:)?:?$/.exec(input);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  const meridiem = match[3]?.[0];
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (meridiem === "p" ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return `${pad2(hour)}:${pad2(minute)}`;
}

/**
 * Reads `<date> <time>` typed together (`04/11/2026 9:30 pm`, `4 Nov 2026, 21:30`). A date on its own is accepted too and
 * takes `fallbackTime`. Returns `YYYY-MM-DDTHH:mm` or null.
 */
export function parseTypedDateTime(text: string, fallbackTime: string): string | null {
  const tokens = text.replace(/,/g, " ").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const dateOnly = parseTypedDate(tokens.join(" "));
  if (dateOnly) return joinDateTime(dateOnly, fallbackTime);
  // The time is whatever tokens remain after the longest prefix that reads as a date.
  for (let split = tokens.length - 1; split >= 1; split--) {
    const date = parseTypedDate(tokens.slice(0, split).join(" "));
    const time = date ? parseTypedTime(tokens.slice(split).join(" ")) : null;
    if (date && time) return joinDateTime(date, time);
  }
  return null;
}
