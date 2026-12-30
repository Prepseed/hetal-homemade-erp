/**
 * Dummy data: half a year of an Ahmedabad sweet shop and a fortnight of bookings, dated around today. Every person,
 * number and address is invented. Chance comes from a fixed seed, so a run on the same day books the same orders.
 *
 * Run by `yarn sample:up` (after the migrations and the catalogue) it writes only to a demo database on this machine.
 *
 * Run by `yarn dummy:add` (`--dummy`) it writes to the database named in apps/web/.env, beside the real records, and
 * `yarn dummy:remove` takes it all out again. There it keeps out of the way of real work:
 *   - every row's id begins with DUMMY_MARK, and orders and invoices are numbered DEMO, not from the shop's counters;
 *   - no logins are made: the staff are names only;
 *   - offers that would still discount a real order are saved switched off;
 *   - real items, settings and accounts are not changed, and no history is invented for them.
 */
import {
  CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  ROLE_LABELS,
  addDays,
  formatDay,
  formatMoney,
  isLateRequest,
  isSweet,
  itemsTotal,
  packsOf,
  priceForPack,
  priceLines,
  timeLabel,
  todayIso,
  totalBoxes,
  validateLines,
  type BoxType,
  type Catalogue,
  type Category,
  type FieldChange,
  type Offer,
  type OrderLine,
  type PackGrams,
  type PaymentMethod,
  type PricedLine,
  type Product,
  type Role,
} from "@hetal/core";
import { count, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Tx } from "../src/server/db/client";
import { DUMMY_MARK, markedDummy } from "./dummy-mark";
import { DEMO_DATABASE_URL, DEMO_LOGIN, demoEnv } from "./sample-env";

const DUMMY = process.argv.includes("--dummy");

// Before any database module loads. Without --dummy, `demoEnv` refuses every address that is not a demo database on
// this machine.
if (DUMMY) await import("dotenv/config");
else Object.assign(process.env, demoEnv(process.env.DATABASE_URL || DEMO_DATABASE_URL));

const { closeDb, db } = await import("../src/server/db/client");
const { auditLog, boxTypes, counters, customers, invoices, offers, orderEvents, orders, paymentPromises, payments, products, settings, users } = await import("../src/server/db/schema");
const { hashPassword } = await import("../src/server/auth/sessions");
const { DEFAULT_SETTINGS } = await import("../src/server/services/settings");
const { BOX_PRICE_LABELS, PRODUCT_PRICE_LABELS } = await import("../src/server/services/priceHistory");

if (DUMMY) {
  const to = new URL(process.env.DATABASE_URL ?? "");
  console.log(`> Adding dummy data to ${to.hostname}${to.pathname}`);
}
const [{ booked } = { booked: 0 }] = await db().select({ booked: count() }).from(orders).where(DUMMY ? markedDummy(orders.id) : undefined);
if (booked > 0) {
  console.log(DUMMY ? `> ${booked} dummy orders are already there: run \`yarn dummy:remove\` first for a fresh set` : `> The demo database already has ${booked} orders: left as it is`);
  await closeDb();
  process.exit(0);
}

/* ---------------------------------------------------------------- chance, from a fixed seed */

let seed = 20_261_223;
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
}
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
const chance = (p: number) => random() < p;
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
function weighted<T>(list: readonly (readonly [T, number])[]): T {
  let left = random() * list.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [item, weight] of list) if ((left -= weight) < 0) return item;
  return list[list.length - 1]![0];
}
function uuid(): string {
  const hex = Array.from({ length: 32 }, () => int(0, 15).toString(16));
  hex[12] = "4";
  hex[16] = (8 + int(0, 3)).toString(16);
  const s = hex.join("");
  if (DUMMY) return `${DUMMY_MARK}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/* ---------------------------------------------------------------- time, in India */

const MINUTE = 60_000;
const now = Date.now();
const today = todayIso(new Date(now));
const at = (date: string, hour: number, minute = 0) => new Date(Date.parse(`${date}T00:00:00+05:30`) + (hour * 60 + minute) * MINUTE);
const daysFrom = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** A moment that has happened: one still to come today is moved back from now. */
function past(date: string, hour: number, minute = int(0, 59)): Date {
  const back = int(20, 300);
  const time = at(date, hour, minute);
  return time.getTime() < now ? time : new Date(now - back * MINUTE);
}
/** The steps of one record, each after the one before and none in the future. `wanted` is a time or minutes later. */
function steps(start: Date) {
  let last = start.getTime();
  return (wanted: Date | number): Date => {
    let time = typeof wanted === "number" ? last + wanted * MINUTE : wanted.getTime();
    // It has not come yet, though the record says it is done: in the last three hours, not some hour of the night.
    if (time > now - MINUTE) time = Math.max(last + 1000, now - int(2, 180) * MINUTE);
    last = Math.round(Math.max(last + 1000, time));
    return new Date(last);
  };
}

const PAST_DAYS = 180;
const AHEAD_DAYS = 14;
const firstDay = addDays(today, -PAST_DAYS);

/* ---------------------------------------------------------------- festivals */

/** Name, date and how many times busier the shop gets on the day. */
type Festival = readonly [name: string, date: string, boost: number];
const LUNAR: Festival[] = [
  ["Holi", "2026-03-04", 1.8], ["Raksha Bandhan", "2026-08-28", 2.4], ["Janmashtami", "2026-09-04", 1.7], ["Ganesh Chaturthi", "2026-09-14", 1.6], ["Dussehra", "2026-10-20", 1.9], ["Diwali", "2026-11-08", 4],
  ["Holi", "2027-03-22", 1.8], ["Raksha Bandhan", "2027-08-17", 2.4], ["Janmashtami", "2027-08-25", 1.7], ["Ganesh Chaturthi", "2027-09-04", 1.6], ["Dussehra", "2027-10-09", 1.9], ["Diwali", "2027-10-29", 4],
  ["Holi", "2028-03-11", 1.8], ["Raksha Bandhan", "2028-08-05", 2.4], ["Janmashtami", "2028-08-13", 1.7], ["Ganesh Chaturthi", "2028-08-23", 1.6], ["Dussehra", "2028-09-27", 1.9], ["Diwali", "2028-10-17", 4],
];
const YEARLY: Festival[] = [["Uttarayan", "01-14", 1.6], ["Valentine's Day", "02-14", 1.5], ["Independence Day", "08-15", 1.3], ["Christmas", "12-25", 1.8], ["New Year", "01-01", 1.6]];
const thisYear = Number(today.slice(0, 4));
const festivals: Festival[] = [...LUNAR, ...[thisYear - 1, thisYear, thisYear + 1].flatMap((year) => YEARLY.map(([name, day, boost]): Festival => [name, `${year}-${day}`, boost]))].sort((a, z) =>
  a[1].localeCompare(z[1]),
);

/** The week before a festival builds up to it. */
function festivalFactor(date: string): number {
  return festivals.reduce((best, [, day, boost]) => {
    const left = daysFrom(date, day);
    const factor = left >= 0 && left <= 7 ? 1 + (boost - 1) * (1 - left / 8) : left === -1 ? 1.2 : 1;
    return Math.max(best, factor);
  }, 1);
}

/* ---------------------------------------------------------------- staff */

const accounts = await db().select({ id: users.id, name: users.name, email: users.email, roles: users.roles, isActive: users.isActive }).from(users);
const known = new Map(accounts.map((u) => [u.email, u.id]));
/** Beside real accounts the staff are names with no login: nothing can point at them by id. */
const person = (name: string, email: string, phone: string, roles: Role[]): { id: string | null; name: string; email: string; phone: string; roles: Role[] } => {
  const id = uuid();
  return DUMMY ? { id: null, name: `${name} (sample)`, email, phone, roles } : { id: known.get(email) ?? id, name, email, phone, roles };
};
const admin = person(DUMMY ? "Asha Mehta" : "Demo Admin", DEMO_LOGIN.email, "9000000001", ["admin"]);
const manager = person("Meera Joshi", "manager@example.com", "9000000002", ["manager"]);
const sales = person("Kunal Shah", "sales@example.com", "9000000003", ["sales"]);
const billing = person("Nisha Patel", "billing@example.com", "9000000004", ["billing"]);
const ravi = person("Ravi Parmar", "delivery1@example.com", "9000000005", ["delivery"]);
const imran = person("Imran Shaikh", "delivery2@example.com", "9000000006", ["delivery"]);
const team = [admin, manager, sales, billing, ravi, imran];
type Member = (typeof team)[number];
/** The real administrator, so that a few follow-ups show under "Mine". */
const owner = DUMMY ? accounts.find((u) => u.isActive && u.roles.includes("admin")) : undefined;

interface Carrier {
  userId: string | null;
  name: string;
  phone: string | null;
}
const carrier = (): Carrier =>
  weighted<Carrier>([
    [{ userId: ravi.id, name: ravi.name, phone: null }, 45],
    [{ userId: imran.id, name: imran.name, phone: null }, 40],
    [{ userId: null, name: "Mahesh (Porter)", phone: "9000000090" }, 15],
  ]);

/* ---------------------------------------------------------------- catalogue, as it is today */

const byName = (a: { name: string }, z: { name: string }) => a.name.localeCompare(z.name);
const allProducts: Product[] = (await db().select().from(products)).map((p) => ({ ...p, category: p.category as Category })).sort(byName);
const allBoxes: BoxType[] = (await db().select().from(boxTypes)).map((b) => ({ ...b, allowedCategory: b.allowedCategory as Category | null })).sort(byName);
if (!allProducts.length || !allBoxes.length) throw new Error("Load the catalogue first (yarn catalogue:load)");

const active: Catalogue = { products: allProducts.filter((p) => p.isActive), boxTypes: allBoxes.filter((b) => b.isActive) };
const sellable = active.products.filter((p) => packsOf(p).length);
const sweets = sellable.filter(isSweet);
const shop = { ...DEFAULT_SETTINGS, ...(await db().select().from(settings).where(eq(settings.id, 1)))[0]?.data };

const audits: { module: string; recordId: string | null; label: string | (() => string); action: string; changes: FieldChange[]; by: Member; at: Date }[] = [];
function note(module: string, recordId: string | null, label: string | (() => string), action: string, by: Member, when: Date, changes: FieldChange[] = []): void {
  audits.push({ module, recordId, label, action, changes, by, at: when });
}
const change = (field: string, from: string, to: string): FieldChange => ({ field, from, to });

/* ---------------------------------------------------------------- price changes: today's price is the newest one */

const PRICE_CHANGES = [
  { daysAgo: 150, percent: 4, items: ["Akhrot Crunch", "Almiro Pistach", "Pista Turkish", "Rose Almond Delicacy", "Fruit & Nut", "Mexican Nutty Nuggets", "Coffee Caramel", "Chocolate Rum"] },
  { daysAgo: 58, percent: 6, items: ["Cashew Orange", "Almond Choco Torte", "Kesar Pista Square", "Almiro Pistach", "Pista Turkish", "Chocolate Walnut Fudge", "Hazelnut Truffle", "Celebration Box", "Box of Mithai", "Festive Box"] },
  { daysAgo: 4, percent: 5, items: ["Cashew Orange", "Kesar Pista Square", "Chocolate Walnut Fudge", "Celebration Box"] },
];

/** Item id -> its changes, oldest first. `from` holds what each field cost until then. */
const priceMoves = new Map<string, { at: Date; from: Record<string, number> }[]>();

for (const item of [...allProducts.map((p) => ({ module: "product", item: p, labels: PRODUCT_PRICE_LABELS as Record<string, string> })), ...allBoxes.map((b) => ({ module: "box", item: b, labels: BOX_PRICE_LABELS as Record<string, string> }))]) {
  const { module, labels } = item;
  const record = item.item as unknown as Record<string, unknown> & { id: string; name: string };
  const current: Record<string, number> = {};
  for (const field of Object.keys(labels)) if (typeof record[field] === "number") current[field] = record[field];
  const moves: { at: Date; from: Record<string, number> }[] = [];
  // Newest first, walking back from today's price.
  for (const { daysAgo, percent, items } of DUMMY ? [] : [...PRICE_CHANGES].reverse()) {
    if (!items.includes(record.name)) continue;
    const when = past(addDays(today, -daysAgo), 10, 15);
    const from: Record<string, number> = {};
    const changes: FieldChange[] = [];
    for (const [field, price] of Object.entries(current)) {
      from[field] = Math.round(price / (1 + percent / 100) / 500) * 500;
      if (from[field] !== price) changes.push(change(labels[field]!, formatMoney(from[field]), formatMoney(price)));
      current[field] = from[field];
    }
    moves.unshift({ at: when, from });
    note(module, record.id, record.name, "Price changed", chance(0.5) ? manager : admin, when, changes);
  }
  if (moves.length) priceMoves.set(record.id, moves);
}

const priceThen = <T extends { id: string }>(item: T, when: Date): T => ({ ...item, ...priceMoves.get(item.id)?.find((m) => when < m.at)?.from });

/* ---------------------------------------------------------------- offers */

const offerRows: (Offer & { by: Member })[] = [];
function offer(name: string, kind: Offer["kind"], value: number, scope: Offer["scope"], on: Category | string | null, startsOn: string, endsOn: string, isActive = true): void {
  const target = scope === "box" ? allBoxes.find((b) => b.name === on) : scope === "product" ? allProducts.find((p) => p.name === on) : null;
  if ((scope === "box" || scope === "product") && !target) return;
  const created = past(addDays(startsOn < today ? startsOn : today, -5), 11);
  const by = chance(0.5) ? manager : admin;
  const row = { id: uuid(), name, kind, value, scope, category: scope === "category" ? (on as Category) : null, targetId: target?.id ?? null, startsOn, endsOn, isActive, createdBy: by.name, createdAt: created.toISOString(), by };
  offerRows.push(row);
  note("offer", row.id, name, "Created", by, created, [
    change("Name", "", name),
    change("Discount", "", kind === "percent" ? `${value}% off` : `${formatMoney(value)} off each box`),
    change("Applies to", "", scope === "all" ? "Everything" : scope === "category" ? CATEGORY_LABELS[on as Category] : String(on)),
    change("Starts", "", formatDay(startsOn)),
    change("Ends", "", formatDay(endsOn)),
    change("Switched on", "", "Yes"),
  ]);
  if (!isActive) note("offer", row.id, name, "Switched off", by, past(addDays(today, -26), 16), [change("Switched on", "Yes", "No")]);
}

const gone = festivals.filter(([, date]) => date >= addDays(today, -170) && date <= addDays(today, -10)).slice(-3);
gone.forEach(([name, date], i) => {
  if (i % 3 === 0) offer(`${name} katli offer`, "percent", 10, "category", "katli", addDays(date, -9), date);
  else if (i % 3 === 1) offer(`${name} gift box offer`, "amount", 10_000, "box", "Celebration Box", addDays(date, -9), date);
  else offer(`${name} offer`, "percent", 5, "all", null, addDays(date, -9), date);
});
if (gone.length < 2) offer("Fudge week", "percent", 12, "category", "fudge", addDays(today, -120), addDays(today, -112));

const soon = festivals.find(([, date]) => date >= addDays(today, -1) && date <= addDays(today, 12));
offer(soon ? `${soon[0]} katli offer` : "Season special on katli", "percent", 10, "category", "katli", addDays(today, -6), soon && soon[1] > addDays(today, 2) ? soon[1] : addDays(today, 8));
offer("Mithai box saver", "amount", 4_000, "box", "Box of Mithai", addDays(today, -3), addDays(today, 5));
const later = festivals.find(([, date]) => date > addDays(today, 14))!;
offer(`${later[0]} crackle offer`, "percent", 8, "category", "crackle", addDays(later[1], -7), later[1]);
offer("Weekend fudge offer", "percent", 15, "product", "Chocolate Walnut Fudge", addDays(today, 10), addDays(today, 12));
offer("Truffle clearance", "percent", 20, "category", "chocolate", addDays(today, -25), addDays(today, 5), false);

function catalogueAt(when: Date): Catalogue {
  const day = todayIso(when);
  return {
    products: allProducts.map((p) => priceThen(p, when)),
    boxTypes: allBoxes.map((b) => priceThen(b, when)),
    offers: offerRows.filter((o) => o.isActive && o.startsOn <= day && day <= o.endsOn),
  };
}

/* ---------------------------------------------------------------- customers */

const FIRST = "Aarav Aditi Alpesh Amee Anand Ankit Archana Ashish Bhavesh Bhumi Chirag Darshan Deepa Dhaval Dhruvi Falguni Gaurav Hardik Heena Hemal Jalpa Jayesh Jigar Jinal Kajal Kalpesh Kavita Ketan Khushi Komal Krunal Maulik Mehul Mitali Nayan Neha Nikunj Nirali Parth Payal Pooja Pratik Priyanka Rachit Riddhi Rupal Sagar Sejal Shreya Siddharth Sneha Tejas Trupti Urvi Vaibhav Vidhi Vishal Yash Bina Hetvi".split(" ");
const LAST = "Shah Patel Mehta Desai Joshi Trivedi Parikh Gandhi Modi Bhatt Vyas Choksi Kothari Shroff Dave Pandya Thakkar Sanghvi Jhaveri Amin Soni Raval Nanavati Sheth".split(" ");
const AREAS = [
  ["Ambawadi", "380006"], ["Navrangpura", "380009"], ["Satellite", "380015"], ["Vastrapur", "380015"], ["Bodakdev", "380054"], ["Paldi", "380007"], ["Maninagar", "380008"], ["Thaltej", "380059"],
  ["Prahlad Nagar", "380015"], ["Bopal", "380058"], ["Naranpura", "380013"], ["Memnagar", "380052"], ["Shahibaug", "380004"], ["Gurukul", "380052"],
] as const;
const SOCIETIES = ["Shyamal Residency", "Akshar Bungalows", "Nilkanth Apartments", "Sundarvan Flats", "Anand Vatika", "Tulsi Park Society", "Harsh Heights", "Suryam Greens", "Vrajdham Tenements", "Kalash Enclave", "Devnandan Towers", "Shantikunj Society"];
const COMPANIES = ["Shreeji Infotech", "Umiya Textiles", "Narmada Pharma Labs", "Sabar Realty", "Akshar Engineers", "Riverfront Design Studio", "Navkar Finserv", "Kalyan Cotton Exports", "Pramukh Automotive", "Sardar Logistics"];

const taken = new Set<string>(DUMMY ? (await db().select({ phone: customers.phone }).from(customers)).map((c) => c.phone) : []);
function unused(make: () => string): string {
  let value = make();
  while (taken.has(value)) value = make();
  taken.add(value);
  return value;
}
/** Invented numbers, all in one block so that they are easy to tell from real ones. */
const mobile = () => unused(() => `90000${int(10_000, 99_999)}`);
const dayIn = (firstYear: number, lastYear: number) => `${int(firstYear, lastYear)}-${String(int(1, 12)).padStart(2, "0")}-${String(int(1, 28)).padStart(2, "0")}`;

const people = Array.from({ length: 200 }, (_, i) => {
  const corporate = i % 21 === 7;
  const name = corporate ? COMPANIES[Math.floor(i / 21) % COMPANIES.length]! : unused(() => `${pick(FIRST)}${chance(0.06) ? "ben" : ""} ${pick(LAST)}`);
  const [area, pin] = pick(AREAS);
  const address = corporate
    ? `${int(201, 912)}, ${pick(["Titanium Square", "Shivalik Plaza", "Iscon Elegance", "Corporate House"])}, ${area}, Ahmedabad ${pin}`
    : `${chance(0.5) ? `${pick(["A", "B", "C", "D"])}-${int(101, 904)}` : int(1, 48)}, ${pick(SOCIETIES)}, ${area}, Ahmedabad ${pin}`;
  const mail = `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`;
  return {
    id: uuid(),
    name,
    corporate,
    phone: mobile(),
    address,
    email: corporate || chance(0.3) ? mail : null,
    altPhone: chance(corporate ? 0.6 : 0.08) ? mobile() : null,
    birthday: !corporate && chance(0.3) ? dayIn(1958, 2000) : null,
    anniversary: !corporate && chance(0.2) ? dayIn(1990, 2024) : null,
    gstin: corporate ? `24AAAC${pick(["D", "E", "H", "K", "M"])}${int(1000, 9999)}${pick(["A", "B", "C"])}1Z${int(1, 9)}` : null,
    notes: corporate ? "Corporate account. GST invoice needed." : chance(0.12) ? pick(["Prefers less sweet", "Ring the bell twice", "Regular at Diwali", "Allergic to walnuts", "Likes katli in the green box", "Call before delivery"]) : null,
    createdAt: null as Date | null,
  };
});
type Person = (typeof people)[number];

let met = 0;
/** New faces arrive steadily; the earlier someone first came, the more often they come back. */
const nextCustomer = (): Person => (met < people.length && (met < 25 || chance(0.27)) ? people[met++]! : people[Math.floor(met * random() ** 1.6)]!);

/* ---------------------------------------------------------------- order lines */

const POPULAR: Record<string, number> = { "Cashew Orange": 11, "Almond Choco Torte": 10, "Kesar Pista Square": 10, "Akhrot Crunch": 7, "Pista Turkish": 5, "Rose Almond Delicacy": 5, "Chocolate Walnut Fudge": 7, "Fruit & Nut": 5, "Almiro Pistach": 3 };
const BY_CATEGORY: Partial<Record<Category, number>> = { katli: 5, fudge: 5, nougat: 4, crackle: 3, chocolate: 3, coffee: 0.5, mix: 0.7, gifting: 0.8 };
const PACK_WEIGHT: Record<PackGrams, number> = { 0: 1, 250: 3, 300: 1, 500: 5, 1000: 2 };
const BOX_WEIGHT: Record<string, number> = { "Celebration Box": 8, "Festive Box": 4, "Box of Crackle": 2, "Box of Chocolate": 3, "Box of Mithai": 3 };

function some<T>(list: readonly T[], n: number): T[] {
  const left = [...list];
  return Array.from({ length: Math.min(n, left.length) }, () => left.splice(int(0, left.length - 1), 1)[0]!);
}

function makeLine(corporate: boolean, festive: boolean): OrderLine {
  const kind = weighted<OrderLine["kind"]>([["single", corporate ? 30 : 70], ["special", corporate ? 70 : 22], ["mixed", corporate ? 0 : 8]]);
  const boxes = corporate
    ? int(12, festive ? 45 : 25)
    : weighted([[1, 40], [2, 28], [3, 14], [4, 8], [5, 4], [6, festive ? 6 : 2], [10, festive ? 4 : 1]]);
  const line: OrderLine = { id: uuid(), kind, productId: null, boxTypeId: null, packGrams: null, boxes, varieties: [], sleeve: false, separateBag: false, sticker: "", note: "" };

  if (kind === "single") {
    const product = weighted(sellable.map((p) => [p, POPULAR[p.name] ?? BY_CATEGORY[p.category] ?? 1] as const));
    const packGrams = weighted(packsOf(product).map((g) => [g, PACK_WEIGHT[g]] as const));
    return { ...line, productId: product.id, packGrams, note: chance(0.03) ? pick(["Gift wrap", "Less sweet", "Pack separately"]) : "" };
  }
  if (kind === "mixed") {
    const packGrams = weighted<PackGrams>([[500, 6], [1000, 4]]);
    const varieties = some(sweets.filter((p) => priceForPack(p, packGrams) !== null), packGrams === 1000 && chance(0.4) ? 4 : 2).map((p) => ({ productId: p.id, pieces: null }));
    return { ...line, packGrams, varieties };
  }
  const box = weighted(active.boxTypes.map((b) => [b, BOX_WEIGHT[b.name] ?? 2] as const));
  const allowed = sweets.filter((p) => !box.allowedCategory || p.category === box.allowedCategory);
  const howMany = box.varietyCount ?? pick([2, 4].filter((n) => box.pieces % n === 0));
  // The standard assortment, now and then with one sweet swapped.
  const chosen = (box.contents ?? []).flatMap((id) => allowed.filter((p) => p.id === id)).slice(0, howMany);
  if (chosen.length && chance(0.3)) chosen.splice(int(0, chosen.length - 1), 1);
  chosen.push(...some(allowed.filter((p) => !chosen.includes(p)), howMany - chosen.length));
  return {
    ...line,
    boxTypeId: box.id,
    varieties: chosen.map((p) => ({ productId: p.id, pieces: box.piecesPerVariety ?? box.pieces / chosen.length })),
    sleeve: chance(corporate ? 0.8 : 0.35),
    separateBag: chance(corporate ? 0.7 : 0.2),
    sticker: corporate ? "With warm wishes" : "",
  };
}

/* ---------------------------------------------------------------- orders */

/** How far an order has got. "done" is collected or delivered, whichever way it goes. */
type Plan = "done" | "draft" | "held" | "approval" | "cancelled" | "toPack" | "toCheck" | "failedCheck" | "toBill" | "unassigned" | "ready" | "assigned" | "notDelivered" | "out" | "collected" | "delivered";
const LEVEL: Record<Exclude<Plan, "done">, number> = { draft: 0, held: 0, approval: 0, cancelled: 1, toPack: 1, toCheck: 2, failedCheck: 2, toBill: 3, unassigned: 5, ready: 5, assigned: 5, notDelivered: 5, out: 6, collected: 6, delivered: 7 };
const NEEDS_DELIVERY: Plan[] = ["out", "delivered", "assigned", "unassigned", "notDelivered"];

const orderRows: (typeof orders.$inferInsert)[] = [];
const eventRows: { id: string; orderId: string; type: string; text: string | (() => string); userName: string; createdAt: Date; snapshot?: unknown }[] = [];
const paymentRows: (typeof payments.$inferInsert)[] = [];
const invoiceRows: { row: typeof invoices.$inferInsert & { createdAt: Date }; order: typeof orders.$inferInsert }[] = [];
const promiseRows: (typeof paymentPromises.$inferInsert)[] = [];
/** Delivered or gone out with money still to come. */
const owing: { order: typeof orders.$inferInsert; balance: number; since: string; when: Date }[] = [];

/** Set on a few orders so that every screen has something to show. */
interface Show {
  /** Collected at the door: all of it, or less than all. */
  door?: "full" | "short";
  /** Changed after its sheet was printed. */
  reprint?: boolean;
}

function makeOrder(requiredDate: string, planned: Plan, customer: Person, show: Show): void {
  const rel = daysFrom(today, requiredDate);
  const fulfilment = NEEDS_DELIVERY.includes(planned) || (planned !== "collected" && chance(customer.corporate ? 0.75 : 0.42)) ? "delivery" : "pickup";
  const plan = planned === "done" ? (fulfilment === "delivery" ? "delivered" : "collected") : planned;
  const delivery = fulfilment === "delivery";
  const level = LEVEL[plan];
  const source = weighted<"counter" | "phone" | "whatsapp">([["counter", delivery ? 10 : 45], ["phone", 35], ["whatsapp", 25]]);

  const lead = customer.corporate ? int(5, 12) : weighted([[0, 7], [1, 15], [2, 22], [3, 20], [5, 18], [7, 11], [11, 7]]);
  let bookedOn = plan === "approval" ? today : addDays(requiredDate, -lead);
  if (bookedOn > today) bookedOn = addDays(today, -int(0, 9));
  const isLate = isLateRequest(requiredDate, bookedOn, shop.lateOrderDays);
  const createdAt = past(bookedOn, int(10, 18));
  customer.createdAt = customer.createdAt && customer.createdAt < createdAt ? customer.createdAt : createdAt;

  const festive = festivalFactor(requiredDate) > 1.3;
  const count = customer.corporate ? weighted([[1, 75], [2, 25]]) : weighted([[1, 52], [2, 30], [3, 13], [4, 5]]);
  const draft = Array.from({ length: count }, () => makeLine(customer.corporate, festive));
  const issues = validateLines(draft, active, shop);
  if (issues.length) throw new Error(`Sample order breaks a rule: ${issues[0]!.message}`);
  const lines: PricedLine[] = priceLines(draft, catalogueAt(createdAt));

  const items = itemsTotal(lines);
  const discount = chance(customer.corporate ? 0.35 : 0.025) ? Math.min(items, Math.max(5000, Math.round((items * int(3, 7)) / 100 / 5000) * 5000)) : 0;
  const reason = discount ? (customer.corporate ? "Agreed corporate rate for a bulk order" : pick(["Regular customer", "Last order reached late", "Rounded off on a large order"])) : null;
  const fee = delivery ? shop.deliveryFeePaise : 0;
  const total = items - discount + fee;
  const booker = discount ? manager : sales;
  const requiredTime = pick(["11:00", "12:00", "13:00", "16:00", "17:00", "18:00", "19:00"]);
  const hour = Number(requiredTime.slice(0, 2));

  const order: typeof orders.$inferInsert = {
    id: uuid(),
    orderNo: "",
    source,
    status: "draft",
    customerId: customer.id,
    customerName: customer.name,
    phone: customer.phone,
    phoneLast4: customer.phone.slice(-4),
    requiredDate,
    requiredTime,
    fulfilment,
    address: delivery ? customer.address : null,
    notes: chance(0.08) ? pick(["Customer will call to confirm the time", "Send with the menu card", "No plastic bags please", "Gift: do not put the bill in the box"]) : null,
    lines,
    boxes: totalBoxes(lines),
    itemsTotalPaise: items,
    deliveryFeePaise: fee,
    totalPaise: total,
    paidPaise: 0,
    discountPaise: discount,
    discountReason: reason,
    deliveryStatus: delivery ? "unassigned" : null,
    collectOnDelivery: false,
    revision: 1,
    isLate,
    createdBy: booker.name,
    createdAt,
    updatedAt: createdAt,
  };
  orderRows.push(order);

  const step = steps(createdAt);
  const log = (type: string, text: string | (() => string), by: Member, when: Date, snapshot?: unknown) => {
    eventRows.push({ id: uuid(), orderId: order.id!, type, text, userName: by.name, createdAt: when, snapshot });
    if (when > order.updatedAt!) order.updatedAt = when;
  };
  log("created", () => `Draft ${order.orderNo} booked (${source})`, booker, createdAt);
  if (discount) note("order", order.id!, () => order.orderNo, "Discount given", manager, createdAt, [change("Discount", "", formatMoney(discount)), change("Reason", "", reason!)]);

  if (plan === "draft") return;
  if (plan === "held") {
    const why = pick(["Customer to confirm the sweets", "Address is not clear", "Waiting for the company's purchase order", "Checking if we can make this quantity"]);
    order.status = "on_hold";
    order.holdReason = why;
    log("held", `Held: ${why}`, sales, step(int(10, 90)));
    return;
  }
  if (plan === "approval") {
    order.status = "awaiting_approval";
    log("late", "Reviewed with customer. Late request: waiting for production and management", sales, step(15));
    if (chance(0.5)) {
      const when = step(30);
      Object.assign(order, { productionBy: admin.name, productionAt: when });
      log("approved", "Approved for production", admin, when);
    }
    return;
  }

  if (isLate) {
    log("late", "Reviewed with customer. Late request: waiting for production and management", sales, step(10));
    const production = step(int(10, 40));
    const management = step(int(5, 40));
    Object.assign(order, { productionBy: admin.name, productionAt: production, managementBy: manager.name, managementAt: management });
    log("approved", "Approved for production", admin, production);
    log("approved", "Approved for management. Order confirmed", manager, management);
  } else {
    log("confirmed", "Reviewed with customer, availability verified. Order confirmed", sales, step(int(5, 120)));
  }
  order.status = "confirmed";

  if (plan === "cancelled") {
    order.status = "cancelled";
    const why = pick(["Customer changed plans", "Function postponed", "Booked twice by mistake", "Customer asked to cancel on the phone"]);
    log("cancelled", `Cancelled: ${why}`, sales, step(at(addDays(requiredDate, -1), int(10, 17))));
    return;
  }

  const bill = () => {
    const when = step(int(2, 20));
    const row = { id: uuid(), invoiceNo: "", orderId: order.id!, revision: order.revision!, totalPaise: order.totalPaise, taxPaise: Math.round((order.totalPaise * shop.gstRatePercent) / (100 + shop.gstRatePercent)), snapshot: null as unknown, createdBy: billing.name, createdAt: when, voidedAt: null as Date | null, voidReason: null as string | null };
    row.snapshot = { lines: order.lines, discountPaise: discount, deliveryFeePaise: order.deliveryFeePaise, customerName: order.customerName, phone: order.phone, gstin: shop.gstin };
    invoiceRows.push({ row, order });
    log("invoice", () => `Invoice ${row.invoiceNo} for ${formatMoney(row.totalPaise)}`, billing, when);
    return row;
  };
  const packAndCheck = (passed: boolean) => {
    log("packing", "Packed", pick([manager, sales]), (order.packedAt = step(at(addDays(requiredDate, -1), int(11, 18)))));
    // Packed and waiting for the check.
    if (level === 2 && passed) return;
    const fail = () => log("check_failed", "Final check FAILED (Box count and pieces): One box short", manager, step(int(10, 40)));
    if (!passed) {
      fail();
      Object.assign(order, { packedAt: null, checkResult: "failed", checkRevision: order.revision, checkedBy: manager.name, checkedAt: order.updatedAt, checkNotes: "One box short" });
      return;
    }
    if (chance(0.04)) {
      fail();
      log("packing", "Packed", sales, (order.packedAt = step(int(10, 40))));
    }
    const when = step(int(15, 90));
    Object.assign(order, { checkResult: "passed", checkRevision: order.revision, checkedBy: manager.name, checkedAt: when });
    log("check", "Final check approved", manager, when);
  };

  // A change after confirming: the customer adds or drops a box. Sometimes the bill was already raised.
  if (chance(0.04) || show.reprint) {
    const first = lines[0]!;
    const before = [{ ...first, boxes: first.boxes > 1 ? first.boxes - 1 : 2 }, ...lines.slice(1)];
    const beforeItems = itemsTotal(before);
    const earlier = { lines: before, boxes: totalBoxes(before), itemsTotalPaise: beforeItems, totalPaise: Math.max(0, beforeItems - discount) + fee };
    const summary = `items: ${before.map((l) => `${l.boxes} × ${l.title}`).join(", ")} → ${lines.map((l) => `${l.boxes} × ${l.title}`).join(", ")} (Customer asked on the phone)`;
    const after = { lines, boxes: order.boxes, itemsTotalPaise: items, totalPaise: total };
    let voided: ReturnType<typeof bill> | undefined;
    if (level >= 5 && chance(0.5)) {
      Object.assign(order, earlier);
      packAndCheck(true);
      voided = bill();
      voided.voidedAt = step(20);
      voided.voidReason = "Order amended to revision 2";
      Object.assign(order, after);
    }
    order.revision = 2;
    Object.assign(order, { packedAt: null, checkResult: null, checkRevision: null, checkedBy: null, checkedAt: null });
    // The invoice has no number yet: they are given out at the end, in date order.
    log("amended", () => (voided ? `${summary} · invoice ${voided.invoiceNo} voided` : summary), sales, step(int(20, 300)), { revision: 1, lines: before, requiredDate, discountPaise: discount, totalPaise: earlier.totalPaise });
  }

  // Printed for the kitchen. A few changed orders still carry the old printout.
  if (show.reprint) order.printedRevision = 1;
  else if (chance(rel <= 1 ? 0.95 : 0.55)) order.printedRevision = order.revision === 2 && rel >= 0 && level < 6 && chance(0.7) ? 1 : order.revision;

  if (level >= 2) {
    packAndCheck(plan !== "failedCheck");
    if (level === 2) return;
  }

  const pay = (amount: number, when: Date, door: Carrier | null, method: PaymentMethod) => {
    if (amount <= 0) return;
    // An outside agent does not record it: the billing desk does.
    const by = door && team.some((m) => m.name === door.name) ? door.name : billing.name;
    const day = todayIso(when);
    // Money taken at the door reaches the office the next morning; today's and some of yesterday's is still out.
    const early = chance(0.5);
    const handed = door && (day < addDays(today, -1) || (day === addDays(today, -1) && early));
    const handedInAt = handed ? past(addDays(day, 1), 10) : null;
    paymentRows.push({
      id: uuid(),
      orderId: order.id!,
      method,
      amountPaise: amount,
      reference: method === "cash" ? null : `${method.toUpperCase()}-${int(100_000, 999_999)}`,
      receivedBy: by,
      channel: door ? "delivery" : "store",
      collectedBy: door ? door.name : billing.name,
      collectedByUserId: door ? door.userId : billing.id,
      handedInAt,
      handedInBy: handedInAt ? billing.name : null,
      createdAt: when,
    });
    order.paidPaise = order.paidPaise! + amount;
    const where = door ? ` on delivery, collected by ${door.name}` : "";
    eventRows.push({ id: uuid(), orderId: order.id!, type: "payment", text: `Received ${formatMoney(amount)} by ${method.toUpperCase()}${where}`, userName: by, createdAt: when });
    if (when > order.updatedAt!) order.updatedAt = when;
    if (handedInAt && daysFrom(day, today) <= 6) {
      const details = [change("Amount", "", formatMoney(amount)), change("Method", "", PAYMENT_METHOD_LABELS[method]), change("Collected by", "", door!.name), change("Handed in", "No", "Yes")];
      note("payment", order.id!, () => order.orderNo, "Money handed in", billing, handedInAt, details);
    }
  };
  const atShop = (): PaymentMethod => weighted<PaymentMethod>(delivery ? [["upi", 60], ["card", 25], ["paytm", 15]] : [["upi", 45], ["cash", 35], ["card", 12], ["paytm", 8]]);

  if (level === 3) {
    // Checked and waiting to be billed; some have paid an advance.
    if (chance(0.35)) pay(Math.round(order.totalPaise / 2 / 10_000) * 10_000, step(int(10, 120)), null, atShop());
    return;
  }

  const who = delivery && plan !== "unassigned" && (plan !== "ready" || chance(0.5)) ? carrier() : null;
  const atDoor = Boolean(who) && (Boolean(show.door) || chance(customer.corporate ? 0.65 : 0.3));
  const assign = (when: Date) => {
    if (!who) return;
    Object.assign(order, { deliveryStatus: "assigned", deliveryUserId: who.userId, handoverAgent: who.name, deliveryAgentPhone: who.phone, collectOnDelivery: atDoor });
    log("delivery", `Delivery assigned to ${who.name}${atDoor ? " · Marked collect on delivery" : ""}`, billing, when);
  };

  // A future order that only needs packing may have its driver already.
  if (level < 5) {
    if (who && rel >= 1 && chance(0.25)) assign(step(int(30, 300)));
    return;
  }

  if (!atDoor) {
    // Some of the larger ones pay half in advance.
    if (total > 300_000 && chance(0.3)) pay(Math.round(total / 2 / 10_000) * 10_000, step(int(5, 30)), null, atShop());
    pay(total - order.paidPaise!, step(delivery ? at(requiredDate, int(9, 10)) : at(requiredDate, hour - 1, int(20, 55))), null, atShop());
  }
  bill();
  assign(step(int(5, 60)));
  if (plan === "ready" || plan === "assigned" || plan === "unassigned") return;

  if (!delivery) {
    order.handoverAt = step(at(requiredDate, hour, int(0, 40)));
    log("handover", "Customer verified. Collected", billing, order.handoverAt);
    return;
  }

  const dispatch = (when: Date) => {
    order.handoverAt = when;
    order.deliveryStatus = "out";
    const due = order.totalPaise - order.paidPaise!;
    log("handover", `Handed to delivery: ${who!.name}${due > 0 ? ` · collect ${formatMoney(due)} at the door` : ""}`, billing, when);
  };
  const reporter = team.find((m) => m.name === who!.name) ?? billing;
  const failed = (when: Date) => {
    const why = pick(["Customer was not at home", "Phone not answered at the gate", "Customer asked for tomorrow"]);
    Object.assign(order, { handoverAt: null, deliveryStatus: "failed", deliveryNote: why });
    log("delivery_failed", `Not delivered (${who!.name}): ${why}`, reporter, when);
  };

  dispatch(step(at(requiredDate, hour - 1, int(0, 30))));
  if (plan === "out") return;
  if (plan === "notDelivered") {
    failed(step(int(30, 80)));
    return;
  }
  // Now and then nobody was home the first time.
  if (rel < -1 && chance(0.025)) {
    failed(step(int(30, 80)));
    dispatch(step(int(60, 200)));
    order.deliveryNote = null;
  }

  const delivered = step(int(25, 90));
  Object.assign(order, { deliveryStatus: "delivered", deliveredAt: delivered });
  log("delivered", `Delivered by ${who!.name}`, reporter, delivered);
  if (!atDoor) return;

  const outcome = show.door === "full" ? "full" : show.door === "short" ? pick(["part", "none"]) : weighted([["full", 68], ["later", 13], ["part", 11], ["none", 8]]);
  const doorMethod = (): PaymentMethod => weighted<PaymentMethod>([["cash", 65], ["upi", 35]]);
  if (outcome === "full") return pay(total, step(2), who, doorMethod());
  const part = outcome === "none" ? 0 : Math.round(total / 2 / 10_000) * 10_000;
  pay(part, step(2), who, doorMethod());
  const balance = total - part;
  const paidOn = addDays(requiredDate, int(2, 9));
  if (outcome === "later" && paidOn < today) {
    const when = past(paidOn, int(11, 18));
    pay(balance, when, null, pick<PaymentMethod>(["upi", "cash"]));
    promiseRows.push(promise(order, balance, paidOn, "", pick([billing, sales, manager]), "Will pay the rest after delivery", delivered, { status: "kept", by: billing, at: when, remindedAt: at(paidOn, 10) }));
  } else owing.push({ order, balance, since: requiredDate, when: delivered });
}

function promise(
  order: typeof orders.$inferInsert,
  amountPaise: number,
  dueDate: string,
  dueTime: string,
  assignee: Member | null,
  text: string,
  createdAt: Date,
  closed?: { status: "kept" | "cancelled"; by: Member; at: Date; remindedAt?: Date },
): typeof paymentPromises.$inferInsert {
  // A commitment can only be given to someone with an account.
  if (DUMMY) assignee = assignee === admin && owner ? { ...admin, id: owner.id, name: owner.name } : null;
  const trail = (line: string, by: Member, when: Date) => eventRows.push({ id: uuid(), orderId: order.id!, type: "promise", text: line, userName: by.name, createdAt: when });
  const by = `${formatDay(dueDate)}${dueTime ? `, ${timeLabel(dueTime)}` : ""}`;
  trail(`Commitment to pay ${formatMoney(amountPaise)} by ${by}. Reminder for ${assignee?.name ?? "the billing desk"}`, sales, createdAt);
  if (closed) trail(`Commitment of ${formatMoney(amountPaise)} for ${by} ${closed.status}`, closed.by, closed.at);
  return {
    id: uuid(),
    orderId: order.id!,
    customerId: order.customerId,
    amountPaise,
    dueDate,
    dueTime,
    assignedTo: assignee?.id ?? null,
    note: text,
    status: closed?.status ?? "open",
    createdBy: sales.name,
    createdAt,
    closedBy: closed?.by.name ?? null,
    closedAt: closed?.at ?? null,
    remindedAt: closed?.remindedAt ?? null,
  };
}

/* ---------------------------------------------------------------- the calendar */

const DOW = [1.5, 0.75, 0.8, 0.85, 0.95, 1.15, 1.35];
const calendar = Array.from({ length: PAST_DAYS + 1 + AHEAD_DAYS }, (_, i) => {
  const date = addDays(firstDay, i);
  const ahead = daysFrom(today, date);
  const growth = 0.85 + (0.3 * Math.min(i, PAST_DAYS)) / PAST_DAYS;
  // Further ahead, fewer orders are in yet.
  const bookedAlready = ahead > 0 ? Math.max(0.15, 0.85 - ahead * 0.06) : 1;
  return { date, weight: DOW[new Date(`${date}T00:00:00Z`).getUTCDay()]! * festivalFactor(date) * growth * bookedAlready * (0.8 + random() * 0.4) };
});
const whole = calendar.reduce((sum, d) => sum + d.weight, 0);

const TODAY: Plan[] = ["delivered", "collected", "collected", "out", "collected", "assigned", "ready", "toBill", "toCheck", "toPack", "delivered", "out", "draft", "approval", "notDelivered", "held", "failedCheck", "unassigned", "collected", "ready"];
const TOMORROW: Plan[] = ["toPack", "toPack", "toCheck", "toPack", "draft", "assigned", "approval", "toPack", "ready", "held", "toCheck", "toBill"];

let running = 0;
let given = 0;
for (const { date, weight } of calendar) {
  running += weight;
  const share = Math.round((700 * running) / whole) - given;
  given += share;
  const rel = daysFrom(today, date);
  const howMany = rel === 0 ? Math.max(share, TODAY.length) : rel === 1 ? Math.max(share, TOMORROW.length) : share;
  for (let i = 0; i < howMany; i++) {
    const plan: Plan =
      rel === 0
        ? TODAY[i % TODAY.length]!
        : rel === 1
          ? TOMORROW[i % TOMORROW.length]!
          : rel > 1
            ? weighted<Plan>([["toPack", 72], ["draft", 17], ["held", 6], ["cancelled", 5]])
            : rel >= -3
              ? weighted<Plan>([["done", 90], ["cancelled", 5], ["ready", 3], ["toBill", 2]])
              : weighted<Plan>([["done", 95], ["cancelled", 5]]);
    // Today: money taken at the door and not yet handed in, and money still to be taken.
    const show: Show = {};
    if (rel === 0 && [0, 3, 10, 11].includes(i)) show.door = "full";
    // A few recent deliveries still owe, so that dues of every age can be seen.
    const owes = i === 0 && [-2, -3, -6, -12, -17, -24].includes(rel);
    if (owes) show.door = "short";
    if (rel === 1 && (i === 1 || i === 3)) show.reprint = true;
    makeOrder(date, owes ? "delivered" : plan, nextCustomer(), show);
  }
}

/* ---------------------------------------------------------------- commitments to pay */

const assignee = () => weighted<Member | null>([[billing, 35], [sales, 15], [manager, 10], [admin, 15], [ravi, 10], [null, 15]]);

// Balances left after delivery: overdue, due today, coming up, and some with no commitment at all.
[...owing]
  .sort((a, z) => z.since.localeCompare(a.since))
  .forEach((due, i) => {
    const slot = i % 5;
    if (slot === 4) return;
    const overdue = (slot === 0 || slot === 2) && due.since < today;
    let dueDate = slot === 3 ? addDays(today, int(1, 9)) : today;
    if (overdue) {
      const wanted = addDays(today, -int(1, 8));
      dueDate = wanted > due.since ? wanted : addDays(today, -1);
      if (dueDate < due.since) dueDate = due.since;
    }
    const dueTime = dueDate === today ? pick(["", "11:00", "13:00", "17:00", "19:00"]) : "";
    const made = new Date(Math.min(due.when.getTime() + 5 * MINUTE, now - MINUTE));
    const row = promise(due.order, due.balance, dueDate, dueTime, i < 3 ? admin : assignee(), pick(["Will pay by UPI", "Accounts will transfer", "Will drop cash at the shop", "Asked for a few days"]), made);
    // The overdue ones were reminded on the day.
    if (dueDate < today) row.remindedAt = at(dueDate, 10);
    promiseRows.push(row);
  });

// Bookings still to come, where the customer has said when they will pay.
orderRows
  .filter((o) => o.status === "confirmed" && o.requiredDate > today && o.totalPaise > 150_000 && !o.paidPaise)
  .slice(0, 9)
  .forEach((order, i) => {
    const closed = i >= 7 ? ({ status: "cancelled", by: sales, at: order.updatedAt! } as const) : undefined;
    promiseRows.push(promise(order, order.totalPaise, order.requiredDate, order.requiredTime ?? "", assignee(), "Will pay when the order is ready", order.updatedAt!, closed));
  });

/* ---------------------------------------------------------------- numbers, in the order things happened */

const inOrder = <T>(list: T[], when: (item: T) => Date) => [...list].sort((a, z) => when(a).getTime() - when(z).getTime());

let orderNo = 1000;
for (const order of inOrder(orderRows, (o) => o.createdAt!)) order.orderNo = `${DUMMY ? "DEMO" : "HH"}-${++orderNo}`;

let invoiceNo = 0;
for (const { row, order } of inOrder(invoiceRows, (i) => i.row.createdAt)) {
  row.invoiceNo = `${DUMMY ? "DEMO" : shop.invoicePrefix}/${todayIso(row.createdAt).slice(0, 4)}/${String(++invoiceNo).padStart(5, "0")}`;
  if (!row.voidedAt) order.invoiceNo = row.invoiceNo;
}

/* ---------------------------------------------------------------- the rest of the history */

for (const member of DUMMY ? [] : team) {
  note("staff", member.id, member.name, "Created", admin, at(addDays(firstDay, -10), 10, int(0, 59)), [
    change("Name", "", member.name),
    change("E-mail", "", member.email),
    change("Mobile", "", member.phone),
    change("Roles", "", member.roles.map((role) => ROLE_LABELS[role]).join(", ")),
    change("Can sign in", "", "Yes"),
  ]);
  for (let back = 6; back >= 0; back--) if (chance(0.8)) note("account", member.id, member.name, "Signed in", member, past(addDays(today, -back), int(8, 10)), [change("From", "", "Web browser")]);
}
const hours = "10:00 am – 8:30 pm, all days";
if (!DUMMY) note("settings", null, "Settings", "Details changed", admin, past(addDays(today, -170), 12), [change("Business hours", "", hours)]);
for (const [name, ago] of [["Lemon Crackle", 41], ["Coffee Ganache", 96], ["Orange Hazelnut", 23]] as const) {
  const product = allProducts.find((p) => p.name === name && !p.isActive);
  if (product && !DUMMY) note("product", product.id, name, "Switched off", manager, past(addDays(today, -ago), 15), [change("On sale", "Yes", "No")]);
}
const regulars = people.filter((c) => c.createdAt);
for (const customer of some(regulars, 18)) {
  const when = past(addDays(today, -int(0, 40)), int(11, 18));
  const after = when > customer.createdAt! ? when : new Date(Math.min(customer.createdAt!.getTime() + 60 * MINUTE, now - MINUTE));
  note("customer", customer.id, customer.name, "Details changed", pick([sales, billing]), after, chance(0.5) ? [change("Address", "", customer.address)] : [change("Notes", "", customer.notes ?? "Prefers a call before delivery")]);
}
const DOWNLOADS = [["Sales summary", "sales", 1, admin], ["Orders", "orders", 3, manager], ["GST invoice register", "invoices", 8, billing], ["Payments", "payments", 14, billing], ["Customer list", "customers", 30, admin]] as const;
for (const [label, kind, ago, by] of DUMMY ? [] : DOWNLOADS) {
  const day = addDays(today, -ago);
  note("export", null, label, "Downloaded", by, past(day, int(17, 19)), [change("File", "", `Hetals-${kind}-${day}.xlsx`), change("Rows", "", String(int(20, 200)))]);
}

/* ---------------------------------------------------------------- saving */

const passwordHash = await hashPassword(DEMO_LOGIN.password);
const read = <T>(value: string | (() => T)) => (typeof value === "function" ? value() : value);

async function insert<T extends PgTable>(tx: Tx, table: T, rows: T["$inferInsert"][]): Promise<void> {
  for (let i = 0; i < rows.length; i += 200) await tx.insert(table).values(rows.slice(i, i + 200) as never);
}

await db().transaction(async (tx) => {
  await insert(
    tx,
    users,
    DUMMY ? [] : team.filter((m) => !known.has(m.email)).map((m) => ({ ...m, id: m.id!, passwordHash, createdAt: at(addDays(firstDay, -10), 10) })),
  );
  const data = { ...shop, businessHours: shop.businessHours || hours };
  if (!DUMMY) await tx.insert(settings).values({ id: 1, data }).onConflictDoUpdate({ target: settings.id, set: { data } });
  await insert(
    tx,
    offers,
    // Beside real orders, an offer that has not ended is saved switched off: it must not discount a real one.
    offerRows.map(({ by: _by, createdAt, ...o }) => ({ ...o, isActive: o.isActive && !(DUMMY && o.endsOn >= today), createdAt: new Date(createdAt) })),
  );
  await insert(
    tx,
    customers,
    people.map(({ corporate: _corporate, createdAt, ...c }) => ({ ...c, phoneLast4: c.phone.slice(-4), createdAt: createdAt ?? past(addDays(today, -int(1, PAST_DAYS)), int(10, 18)) })),
  );
  await insert(tx, orders, orderRows);
  await insert(
    tx,
    orderEvents,
    eventRows.map((e) => ({ ...e, text: read(e.text), snapshot: e.snapshot ?? null })),
  );
  await insert(tx, payments, paymentRows);
  await insert(
    tx,
    invoices,
    invoiceRows.map((i) => i.row),
  );
  await insert(tx, paymentPromises, promiseRows);
  await insert(
    tx,
    auditLog,
    inOrder(audits, (a) => a.at).map((a) => ({ id: uuid(), module: a.module, recordId: a.recordId, label: read(a.label), action: a.action, changes: a.changes, byName: a.by.name, userId: a.by.id, createdAt: a.at })),
  );
  // So that the next order and invoice booked in the demo carry on from here.
  // Dummy records are numbered apart, so the shop's own numbers are not used up.
  for (const [name, value] of DUMMY ? [] : ([["order", orderNo], ["invoice", invoiceNo]] as const)) {
    await tx
      .insert(counters)
      .values({ name, value })
      .onConflictDoUpdate({ target: counters.name, set: { value: sql`greatest(${counters.value}, ${value})` } });
  }
});

console.log(DUMMY ? "> Dummy data added. `yarn dummy:remove` takes it out. Rows now:" : "> Sample data added. Rows in the demo database:");
for (const [name, table] of Object.entries({ users, customers, offers, orders, order_events: orderEvents, payments, invoices, payment_promises: paymentPromises, audit_log: auditLog, products, box_types: boxTypes })) {
  const [row] = await db().select({ n: count() }).from(table as PgTable);
  console.log(`    ${name.padEnd(18)}${row!.n}`);
}
await closeDb();
