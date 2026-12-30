/** Report periods, how their days are grouped for a chart, and how figures are written there. */
import { REPORT_MAX_DAYS, addDays, formatDay, formatMoney, type ReportQuery, type ReportSummary } from "@hetal/core";

export const PRESETS = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "15d", label: "15 days" },
  { value: "30d", label: "30 days" },
  { value: "month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "fy", label: "This FY" },
  { value: "next-30d", label: "Next 30 days" },
  { value: "custom", label: "Custom" },
] as const;
export type Preset = (typeof PRESETS)[number]["value"];

/** The past ends today (or last month); "next 30 days" is what is already booked. The financial year starts on 1 April. */
export function presetRange(preset: Exclude<Preset, "custom">, today: string): ReportQuery {
  if (preset === "today") return { from: today, to: today };
  if (preset === "7d") return { from: addDays(today, -6), to: today };
  if (preset === "15d") return { from: addDays(today, -14), to: today };
  if (preset === "30d") return { from: addDays(today, -29), to: today };
  if (preset === "next-30d") return { from: today, to: addDays(today, 29) };
  const monthStart = `${today.slice(0, 7)}-01`;
  if (preset === "month") return { from: monthStart, to: today };
  if (preset === "last-month") {
    const end = addDays(monthStart, -1);
    return { from: `${end.slice(0, 7)}-01`, to: end };
  }
  const year = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0);
  return { from: `${year}-04-01`, to: today };
}

export function rangeProblem({ from, to }: ReportQuery): string | null {
  if (!from || !to) return "Choose both dates.";
  if (from > to) return "The first date is after the last date.";
  if (addDays(from, REPORT_MAX_DAYS) < to) return `A report covers at most ${REPORT_MAX_DAYS} days.`;
  return null;
}

const part = (iso: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** `8 Dec` */
export const shortDate = (iso: string) => part(iso, { day: "numeric", month: "short" });
/** `Fri 25` */
export const weekdayDate = (iso: string) => `${part(iso, { weekday: "short" })} ${Number(iso.slice(8, 10))}`;
/** `8 Dec 2026` */
export const longDate = (iso: string) => part(iso, { day: "numeric", month: "short", year: "numeric" });

export const rupees = (paise: number) => formatMoney(Math.round(paise / 100) * 100);
/** `₹12.5 K`, `₹1.2 L`, `₹3.4 Cr`: for axes and labels on marks. */
export function compactRupees(paise: number): string {
  const value = paise / 100;
  const [size, unit] = value >= 99_95_000 ? [1e7, " Cr"] : value >= 99_950 ? [1e5, " L"] : value >= 1000 ? [1e3, " K"] : [1, ""];
  return `₹${Number((value / size).toFixed(size === 1 ? 0 : 1))}${unit}`;
}

export type Unit = "day" | "week" | "month";

export interface Bucket {
  key: string;
  /** Short, for the axis. */
  label: string;
  /** Full, for the tooltip and the table. */
  readout: string;
  orders: number;
  boxes: number;
  valuePaise: number;
  pickup: number;
  delivery: number;
}

export interface Group<T> {
  key: string;
  /** Short, for the axis. */
  label: string;
  /** Full, for the tooltip and the table. */
  readout: string;
  days: T[];
}

/** A column per day up to six weeks, per week up to about six months, per month beyond: a year is never 366 slivers. */
export function groupByPeriod<T extends { date: string }>(daily: readonly T[]): { unit: Unit; groups: Group<T>[] } {
  const unit: Unit = daily.length <= 45 ? "day" : daily.length <= 190 ? "week" : "month";
  const byKey = new Map<string, T[]>();
  for (const day of daily) {
    const monday = () => addDays(day.date, -((new Date(`${day.date}T00:00:00Z`).getUTCDay() + 6) % 7));
    const key = unit === "day" ? day.date : unit === "week" ? monday() : day.date.slice(0, 7);
    const group = byKey.get(key);
    if (group) group.push(day);
    else byKey.set(key, [day]);
  }
  const groups = [...byKey.values()].map((days) => {
    const first = days[0]!.date;
    const last = days[days.length - 1]!.date;
    return {
      key: first,
      label: unit === "month" ? part(first, { month: "short" }) : shortDate(first),
      readout: unit === "day" ? formatDay(first) : unit === "week" ? `${shortDate(first)} to ${longDate(last)}` : `${part(first, { month: "long", year: "numeric" })}${days.length < 28 ? " (part)" : ""}`,
      days,
    };
  });
  return { unit, groups };
}

export const sumOf = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

export function bucketise(daily: ReportSummary["daily"]): { unit: Unit; buckets: Bucket[] } {
  const { unit, groups } = groupByPeriod(daily);
  const buckets = groups.map(({ key, label, readout, days }) => ({
    key,
    label,
    readout,
    orders: sumOf(days, (d) => d.orders),
    boxes: sumOf(days, (d) => d.boxes),
    valuePaise: sumOf(days, (d) => d.valuePaise),
    pickup: sumOf(days, (d) => d.pickup),
    delivery: sumOf(days, (d) => d.delivery),
  }));
  return { unit, buckets };
}

/** A chart's first or last week or month may hold only part of it: say so, or the low end reads as a fall in sales. */
export function partNote(unit: Unit, from: string, to: string): string | undefined {
  if (unit === "day") return undefined;
  const whole = unit === "week" ? new Date(`${from}T00:00:00Z`).getUTCDay() === 1 : from.endsWith("-01");
  const done = unit === "week" ? new Date(`${to}T00:00:00Z`).getUTCDay() === 0 : addDays(to, 1).endsWith("-01");
  const start = whole ? "" : `The first ${unit} starts on ${shortDate(from)}.`;
  const end = done ? "" : `The last ${unit} runs only to ${shortDate(to)}.`;
  return [start, end].filter(Boolean).join(" ") || undefined;
}

const manyOf = (one: string) => (/[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`);
export const plural = (n: number, one: string, many = manyOf(one)) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
