/**
 * The catalogue, the website's pages and the WhatsApp replies. Creates no accounts (see create-admin.ts) and adds only
 * what is missing.
 *
 *   yarn catalogue:load        safe to run again: never touches an existing record
 *   yarn catalogue:refresh     ALSO overwrites sweets and boxes (names, prices, photos) with scripts/data
 *
 * The catalogue comes from hetalshomemade.com (`fetch-website.ts`). Prices marked with a note must be confirmed.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import type { BoxType, Product, SitePage } from "@hetal/core";
import { count, eq, sql } from "drizzle-orm";
import { closeDb, db } from "../src/server/db/client";
import { boxTypes, products, replies, settings, sitePages } from "../src/server/db/schema";
import { recordBoxType, recordProduct } from "../src/server/services/catalogue";
import { DEFAULT_SETTINGS } from "../src/server/services/settings";

const data = <T>(name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "data", name), "utf8")) as T;
type NewBox = Omit<BoxType, "id" | "contents"> & { formerName: string | null; contents: string[] };
const catalogue = data<{ products: Omit<Product, "id">[]; boxTypes: NewBox[] }>("catalogue.json");
const refresh = process.argv.includes("--refresh");

await db().insert(settings).values({ id: 1, data: DEFAULT_SETTINGS }).onConflictDoNothing();

/** What a refresh overwrites goes into the history (prices above all), like any other save. */
const refreshedBy = { name: "Website refresh" };

for (const product of catalogue.products) {
  if (!refresh) {
    await db().insert(products).values(product).onConflictDoNothing();
    continue;
  }
  await db().transaction(async (tx) => {
    const [before] = await tx.select().from(products).where(eq(products.name, product.name)).for("update");
    const [after] = await tx.insert(products).values(product).onConflictDoUpdate({ target: products.name, set: product }).returning();
    await recordProduct(tx, refreshedBy, before ?? null, after!);
  });
}

const ids = new Map((await db().select({ id: products.id, name: products.name }).from(products)).map((p) => [p.name, p.id]));
for (const { formerName, contents, ...box } of catalogue.boxTypes) {
  const row = { ...box, contents: contents.map((name) => ids.get(name)).filter((id): id is string => Boolean(id)) };
  if (!refresh) {
    await db().insert(boxTypes).values(row).onConflictDoNothing();
    continue;
  }
  await db().transaction(async (tx) => {
    const named = async (name: string) => (await tx.select().from(boxTypes).where(eq(boxTypes.name, name)).for("update"))[0];
    const current = await named(box.name);
    // Renaming keeps the id, so orders already booked still find their box.
    const former = !current && formerName ? await named(formerName) : undefined;
    if (former) await tx.update(boxTypes).set({ name: box.name }).where(eq(boxTypes.id, former.id));
    const [after] = await tx.insert(boxTypes).values(row).onConflictDoUpdate({ target: boxTypes.name, set: row }).returning();
    await recordBoxType(tx, refreshedBy, current ?? former ?? null, after!);
  });
}

for (const page of data<SitePage[]>("site-pages.json")) {
  await db().insert(sitePages).values(page).onConflictDoUpdate({ target: sitePages.slug, set: { ...page, updatedAt: sql`now()` } });
}

const [{ n } = { n: 0 }] = await db().select({ n: count() }).from(replies);
const reply = (sortOrder: number, title: string, keywords: string[], body: string, extra: { offerOrderLink?: boolean; needsStaff?: boolean } = {}) => ({
  sortOrder,
  title,
  keywords,
  body,
  photoKeys: [],
  ...extra,
});
/** Answers taken from the website's FAQ pages. The first match in sort order wins. */
const fromWebsite = [
  reply(0, "Sugar free, vegan, gluten free", ["sugar free", "sugarfree", "sugar-free", "vegan", "gluten free", "gluten-free"], "Yes, we have vegan and gluten free sweets, and a couple of sugar free ones such as Mexican Nutty Nuggets. Tell us what you need and our team will confirm the choice.", { needsStaff: true }),
  reply(7, "Payment", ["payment", "upi", "cash on delivery", "how to pay"], "We accept UPI and cards. We do not accept cash on delivery."),
  reply(8, "Delivery and shipping", ["deliver", "shipping", "courier", "charges"], "Local delivery in Ahmedabad is a flat Rs 80, with same day delivery for orders placed before 4 pm. For other cities our team will confirm what can be sent and the charge.", { needsStaff: true }),
  reply(9, "Bulk and corporate orders", ["bulk", "corporate", "wedding", "large order"], "Yes, we take bulk, wedding and corporate orders. Please order 4-5 days ahead. For orders above Rs 15,000 call 079-26441252 or write to connect@hetalshomemade.com.", { needsStaff: true }),
  reply(10, "Coffee", ["coffee"], "Our instant flavoured coffee is a ready to use paste, Rs 350 for a 250 g jar (about 10-15 cups). Keep it in a cool, dry place; it needs no fridge.", { offerOrderLink: true }),
  reply(11, "Cancel or return", ["cancel", "refund", "return", "damaged"], "An order can be cancelled before it is shipped. If something is damaged or wrong, send us the details and our team will help.", { needsStaff: true }),
];
const existingTitles = new Set((await db().select({ title: replies.title }).from(replies)).map((r) => r.title));
const missing = [
  ...(n === 0
    ? [
        reply(1, "Available today?", ["available today", "today", "urgent", "same day"], "Thank you. Our team will check stock and delivery for your area and confirm before we promise the order.", { needsStaff: true }),
        reply(2, "Send menu", ["menu", "price", "list"], "Here is our current menu: https://hetalshomemade.com/collections/sweets\nReply STAFF at any time to reach our team.", { offerOrderLink: true }),
        reply(3, "Boxes photo", ["box", "hamper", "photo", "gift"], "Our gift boxes and hampers, with sleeves, stickers and carry bags on request. Send us your order with the form below.", { offerOrderLink: true }),
        reply(4, "Shelf life", ["shelf", "expiry", "how long", "last"], "Approximate shelf life: fudge 3-4 days, katli 8-10 days, crackles 10-14 days, nougat 15-20 days. Travelling? Chocolate can melt in high heat."),
        reply(5, "Location and hours", ["address", "location", "where", "timing", "hours", "open"], `We are at ${DEFAULT_SETTINGS.address}. Phone ${DEFAULT_SETTINGS.phone}.`),
        reply(6, "Ingredients and chocolate", ["ingredient", "chocolate content", "veg", "allergy", "gluten"], "Everything we make is vegetarian, with no artificial colour or flavour. Some items contain dairy or gluten. Our team will confirm the details of any item.", { needsStaff: true }),
      ]
    : []),
  ...fromWebsite.filter((r) => !existingTitles.has(r.title)),
];
if (missing.length) await db().insert(replies).values(missing);

console.log(`> Catalogue loaded: ${catalogue.products.length} items and ${catalogue.boxTypes.length} boxes${refresh ? " refreshed" : ""} (prices with a note need confirming)`);
await closeDb();
