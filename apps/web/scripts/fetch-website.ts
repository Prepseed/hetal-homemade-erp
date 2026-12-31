/**
 * Reads hetalshomemade.com (a Shopify shop) and rewrites `data/catalogue.json` and `data/site-pages.json`.
 * The database is loaded from those files by `load-catalogue.ts`; nothing here touches it.
 *
 *   yarn workspace @hetal/web website:fetch
 *
 * Choices made here, to be confirmed by Hetal's:
 * - A sweet often has an old and a new listing. The one in the shop's "Sweets" menu wins.
 * - Pack prices the shop does not list (1 kg, and 250 g or 500 g) are calculated from the listed price per gram.
 * - Items only in the old picture catalogue (/pages/product-catalogue) are loaded switched off, at its prices.
 */
import fs from "node:fs";
import path from "node:path";
import type { Category } from "@hetal/core";

const SITE = "https://hetalshomemade.com";
const OUT = path.join(import.meta.dirname, "data");
/** First match wins when a title is listed twice. */
const MENU = ["sweets", "celebration-box", "coffee", "coffee-combo", "shakes-and-more", "mocktails", "sharbat", "breakfast-delights", "hampers-and-gifting", "season-specials"];

interface Listing {
  title: string;
  handle: string;
  body_html: string;
  product_type: string;
  tags: string[];
  updated_at: string;
  variants: { title: string; price: string; available: boolean }[];
  images: { src: string }[];
}

async function get(url: string): Promise<string> {
  const response = await fetch(url, { headers: { "user-agent": "catalogue-import" } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}
const listings = async (url: string) => (JSON.parse(await get(url)) as { products: Listing[] }).products;

const ENTITIES: Record<string, string> = { "&nbsp;": " ", "&amp;": "&", "&#39;": "'", "&quot;": '"', "&rsquo;": "'", "&ndash;": "-", "&mdash;": "-" };
const readable = (html: string) =>
  html
    .replace(/<(script|style|noscript|svg|template|select|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|li|div|h\d|tr|summary|ul)>|<br[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[#a-z0-9]+;/gi, (e) => ENTITIES[e] ?? " ")
    .replace(/[ \t\r\u00a0]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    // The open and close marks of the FAQ accordions.
    .replace(/^[+−]$\n?/gm, "")
    .trim();

const HEADING = /^(ingredients|storage|instructions?( for use)?|product ?facts|products facts|benefits)\b.{0,30}$/i;
/** The lines under a heading of a product description, up to the next heading. */
function section(text: string, heading: RegExp): string {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => heading.test(l.trim()));
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && (HEADING.test(l.trim()) || /^benefits of/i.test(l)));
  return lines.slice(start + 1, end < 0 ? undefined : end).join(" ").trim();
}

const key = (title: string) => title.toLowerCase().replace(/\s+/g, " ").trim();
const tidy = (title: string) => {
  const clean = title.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
  if (clean !== clean.toUpperCase() && !/^[A-Z ]{8,}/.test(clean)) return clean;
  return clean.toLowerCase().replace(/(^|[\s(])\p{L}/gu, (c) => c.toUpperCase()).replace(/ To /g, " to ").replace(/ Of /g, " of ");
};

const SWEETS: Partial<Record<Category, string[]>> = {
  katli: ["Akhrot Crunch", "Cashew Orange", "Almond Choco Torte", "Rose Almond Delicacy", "Pista Turkish", "Almiro Pistach", "Kesar Pista Square", "Roasted Kaju Caramel"],
  nougat: ["Mexican Nutty Nuggets", "Fruit & Nut", "Pecan Caramel"],
  fudge: ["Chocolate Walnut Fudge"],
  crackle: ["Blueberry Crackle", "Orange Almond Crackle", "Walnut Chocolate Crackle", "Lemon Crackle"],
  chocolate: ["Coffee Caramel", "Hazelnut Truffle"],
  ganache: ["Coffee Ganache", "Walnut Ganache", "Pista Lemon Ganache"],
  traditional: ["Saubhagya Sunth", "Mewa Khajur", "Mohan Thal", "Badam Thor", "Badam Pak"],
};
const sweetCategory = (name: string) => (Object.keys(SWEETS) as Category[]).find((c) => SWEETS[c]!.some((n) => key(n) === key(name)));

/** Days. The brief's figures for sweets; the shop's product pages for drinks. */
const SHELF: Partial<Record<Category, [number, number]>> = { fudge: [3, 4], katli: [8, 10], crackle: [10, 14], nougat: [15, 20], coffee: [180, 180], sharbat: [90, 90] };

/** Short descriptions and pieces per 250 g, from the picture catalogue. */
const FROM_PICTURES: Record<string, { pieces?: number; about: string }> = {
  "Akhrot Crunch": { pieces: 16, about: "Walnut katli sandwich with caramel crunch, dark chocolate and slow cooked Kashmiri walnuts." },
  "Cashew Orange": { pieces: 16, about: "A fusion take on the basic katli: cashew cooked with fresh orange pulp." },
  "Almond Choco Torte": { pieces: 16, about: "Layers of finely cooked roasted almonds topped with chocolate ganache." },
  "Rose Almond Delicacy": { pieces: 16, about: "Almonds cooked with rose petals and decorated with a pista flower." },
  "Roasted Kaju Caramel": { pieces: 20, about: "Roasted cashews cooked with sugar, layered with caramel crunch and white chocolate." },
  "Pista Turkish": { pieces: 16, about: "Crispy, flaky bites of pure pista and desi ghee." },
  "Mexican Nutty Nuggets": { pieces: 16, about: "Whole nuts, cinnamon and raisins." },
  "Fruit & Nut": { pieces: 16, about: "Layers of whole nuts, sun dried fruits and chocolate." },
  "Chocolate Walnut Fudge": { about: "Soft, smooth fudge of chocolate and walnut." },
  "Blueberry Crackle": { pieces: 11, about: "Blueberries and cashew made into soft cubes, enrobed in dark chocolate." },
  "Orange Almond Crackle": { pieces: 11, about: "Almond flour processed with orange and coated in dark chocolate." },
  "Walnut Chocolate Crackle": { pieces: 11, about: "Triple layered chocolate and walnut praline enrobed in dark chocolate." },
  "Coffee Caramel": { pieces: 12, about: "Soft chocolate coffee ganache coated with milk chocolate." },
  "Hazelnut Truffle": { pieces: 16, about: "Soft chocolate hazelnut ganache coated with dark chocolate." },
  "Kesar Pista Square": { pieces: 16, about: "Kaju kesar katli decorated with a pista flower." },
  "Mewa Khajur": { pieces: 16, about: "Whole nuts and premium dates." },
  "Mohan Thal": { about: "Traditional gram flour sweet made with pure desi ghee." },
  "Badam Thor": { pieces: 9, about: "Deep fried wheat disc stuffed with spiced almond mixture, coated with kesar chasni." },
  "Badam Pak": { about: "Almond cooked in milk with pista, kesar and cardamom." },
  "Saubhagya Sunth": { about: "Dry ginger powder cooked in milk with spices." },
};

interface Product {
  name: string;
  category: Category;
  price250Paise: number | null;
  price300Paise: number | null;
  price500Paise: number | null;
  price1000Paise: number | null;
  priceEachPaise: number | null;
  unitLabel: string;
  piecesPer250g: number | null;
  ingredients: string;
  chocolateContent: string;
  description: string;
  tags: string[];
  imageUrl: string;
  isActive: boolean;
  priceNote: string;
  shelfLifeMinDays: number | null;
  shelfLifeMaxDays: number | null;
}

const blank = (name: string, category: Category): Product => ({
  name,
  category,
  price250Paise: null,
  price300Paise: null,
  price500Paise: null,
  price1000Paise: null,
  priceEachPaise: null,
  unitLabel: "",
  piecesPer250g: FROM_PICTURES[name]?.pieces ?? null,
  ingredients: "",
  chocolateContent: "",
  description: FROM_PICTURES[name]?.about ?? "",
  tags: [],
  imageUrl: "",
  isActive: false,
  priceNote: "",
  shelfLifeMinDays: SHELF[category]?.[0] ?? null,
  shelfLifeMaxDays: SHELF[category]?.[1] ?? null,
});

const paise = (rupees: string | number) => Math.round(Number(rupees) * 100);
const photo = (listing: Listing) => {
  const src = listing.images[0]?.src;
  return src ? `${src}${src.includes("?") ? "&" : "?"}width=400` : "";
};

const all = await listings(`${SITE}/products.json?limit=250`);
const menus = new Map<string, Set<string>>();
for (const handle of MENU) menus.set(handle, new Set((await listings(`${SITE}/collections/${handle}/products.json?limit=250`)).map((p) => p.handle)));
const sugarFree = new Set((await listings(`${SITE}/collections/sugar-free/products.json?limit=250`)).map((p) => key(p.title)));
const inMenu = (p: Listing, handle: string) => menus.get(handle)!.has(p.handle);
const rank = (p: Listing) => {
  const at = MENU.findIndex((m) => inMenu(p, m));
  return at < 0 ? MENU.length : at;
};

const byTitle = new Map<string, Listing[]>();
for (const listing of all) byTitle.set(key(listing.title), [...(byTitle.get(key(listing.title)) ?? []), listing]);
const current = [...byTitle.values()].map((list) => [...list].sort((a, b) => rank(a) - rank(b) || b.updated_at.localeCompare(a.updated_at))[0]!);

/** Assorted boxes are sold as a box whose varieties staff choose; `contents` is what the shop puts in. */
const BOXES = [
  { listing: "celebration box", name: "Celebration Box", formerName: null, pieces: 16, varieties: 4, each: 4, only: null, contents: ["Akhrot Crunch", "Cashew Orange", "Mexican Nutty Nuggets", "Kesar Pista Square"] },
  { listing: "box of crackle", name: "Box of Crackle", formerName: "Chocolate Crackle Box", pieces: 16, varieties: 4, each: 4, only: null, contents: ["Walnut Chocolate Crackle", "Orange Almond Crackle", "Blueberry Crackle", "Fruit & Nut"] },
  { listing: "box of chocolate", name: "Box of Chocolate", formerName: "Chocolate Box (9 pc)", pieces: 9, varieties: 3, each: 3, only: null, contents: ["Orange Almond Crackle", "Coffee Caramel", "Walnut Chocolate Crackle"] },
  { listing: "box of ganache", name: "Box of Ganache", formerName: "Ganache Box (9 pc)", pieces: 9, varieties: 3, each: 3, only: "ganache" as Category, contents: ["Walnut Ganache", "Pista Lemon Ganache", "Coffee Ganache"] },
  { listing: "box of mithai", name: "Box of Mithai", formerName: null, pieces: 9, varieties: 3, each: 3, only: null, contents: ["Akhrot Crunch", "Mexican Nutty Nuggets", "Kesar Pista Square"] },
  { listing: "festive box", name: "Festive Box", formerName: null, pieces: 16, varieties: null, each: null, only: null, contents: [] },
];

const boxTypes = BOXES.map(({ listing, varieties, each, only, ...box }) => {
  const found = current.find((p) => key(p.title) === listing);
  if (!found) throw new Error(`The shop no longer lists "${listing}"`);
  return {
    ...box,
    varietyCount: varieties,
    piecesPerVariety: each,
    allowedCategory: only,
    pricePaise: paise(found.variants[0]!.price),
    isActive: found.variants.some((v) => v.available),
    imageUrl: photo(found),
  };
});

const boxTitles = new Set(BOXES.map((b) => b.listing));
const products: Product[] = current
  .filter((p) => !boxTitles.has(key(p.title)))
  .map((listing) => {
    const name = tidy(listing.title);
    const sweet = sweetCategory(name);
    const category: Category =
      sweet ??
      (/combo|hamper|card|pack of|bloom box/i.test(name) || listing.product_type === "Gift Card"
        ? "gifting"
        : inMenu(listing, "coffee") || listing.product_type === "Flavored Coffee"
          ? "coffee"
          : listing.product_type === "Sharbat"
            ? "sharbat"
            : inMenu(listing, "mocktails")
              ? "mocktail"
              : /thandai|masala milk|shake|granola/i.test(name)
                ? "mix"
                : "other");
    const product = blank(name, category);
    const text = readable(listing.body_html);
    product.ingredients = section(text, /^ingredients\b/i).slice(0, 500);
    product.description ||= (section(text, /^(instructions?|product ?facts)\b/i) || text.split("\n").filter((l) => !HEADING.test(l)).join(" ")).slice(0, 600);
    product.imageUrl = photo(listing);
    product.isActive = listing.variants.some((v) => v.available);
    const tags = listing.tags.map((t) => t.toLowerCase());
    product.tags = [
      tags.includes("glutenfree") && "Gluten free",
      tags.includes("vegan") && "Vegan",
      sugarFree.has(key(listing.title)) && "Sugar free",
      tags.includes("best seller") && "Best seller",
    ].filter((t): t is string => Boolean(t));

    const byPiece = category === "gifting" || category === "mocktail" || category === "sharbat";
    for (const variant of listing.variants) {
      const grams = byPiece ? 0 : Number(/^(\d+)\s*(g|gm|gms)\b/i.exec(variant.title)?.[1] ?? 0);
      const price = paise(variant.price);
      if (grams === 250) product.price250Paise = price;
      else if (grams === 300) product.price300Paise = price;
      else if (grams === 500) product.price500Paise = price;
      else {
        product.priceEachPaise = price;
        product.unitLabel =
          category === "mocktail" || category === "sharbat"
            ? "500 ml bottle"
            : /pack of 6/i.test(name)
              ? "Pack of 6"
              : /×/.test(variant.title)
                ? variant.title
                : category === "gifting"
                  ? "1"
                  : /granola/i.test(name)
                    ? "Pouch"
                    : "Box";
        if (product.unitLabel === "1") product.unitLabel = "";
      }
    }

    // The brief sells sweets in 250 g, 500 g and 1 kg; fill what the shop does not list.
    if (sweet && product.priceEachPaise === null) {
      const calculated: string[] = [];
      if (product.price500Paise === null && product.price250Paise !== null) {
        product.price500Paise = product.price250Paise * 2;
        calculated.push("500 g");
      }
      if (product.price250Paise === null && product.price500Paise !== null) {
        product.price250Paise = Math.round(product.price500Paise / 200) * 100;
        calculated.push("250 g");
      }
      if (product.price500Paise !== null) {
        product.price1000Paise = product.price500Paise * 2;
        calculated.push("1 kg");
      }
      if (calculated.length) product.priceNote = `Calculated, not in the online shop: ${calculated.join(", ")}. Please confirm.`;
    }
    return product;
  });

const OLD = "From the old picture catalogue, not sold online. Confirm the price before switching on.";
for (const [name, small, large] of [
  ["Roasted Kaju Caramel", 310, 610],
  ["Mewa Khajur", 310, 610],
  ["Mohan Thal", 230, 450],
  ["Badam Thor", 210, 410],
  ["Badam Pak", 260, 510],
] as const) {
  const product = blank(name, sweetCategory(name)!);
  product.price250Paise = paise(small);
  product.price500Paise = paise(large);
  product.priceNote = OLD;
  if (name === "Mewa Khajur") product.tags = ["Sugar free"];
  products.push(product);
}
for (const [name, category, rupees] of [
  ["Ostra Apple", "mocktail", 250],
  ["Rose Strawberry", "mocktail", 250],
  ["Concord", "mocktail", 250],
  ["Ocean Passion", "mocktail", 250],
  ["Kiwi Nectar", "mocktail", 250],
  ["Chocolate Sharbat", "sharbat", 130],
  ["Orange Sharbat", "sharbat", 130],
] as const) {
  const product = blank(name, category);
  product.priceEachPaise = paise(rupees);
  product.unitLabel = "500 ml bottle";
  product.priceNote = OLD;
  products.push(product);
}
products.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

const sitemap = await get(`${SITE}/sitemap.xml`);
const locations = async (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
const urls = new Set<string>();
for (const map of await locations(sitemap)) {
  if (!/sitemap_(pages|blogs|articles)/.test(map)) continue;
  for (const url of await locations(await get(map))) if (/\/(pages|blogs\/[^/]+)\//.test(url)) urls.add(url);
}
for (const policy of ["shipping-policy", "refund-policy", "privacy-policy", "terms-of-service"]) urls.add(`${SITE}/policies/${policy}`);

const pages = [];
for (const url of [...urls].sort()) {
  const html = await get(url);
  // The website still shows older and mistyped addresses in places: the shop uses the one.
  const body = readable(/<main[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? "")
    .replace(/connect@hetashomemade\.com|hetals?homemade@gmail\.com/gi, "connect@hetalshomemade.com")
    .slice(0, 20_000);
  // Pages made only of pictures have nothing to read.
  if (body.length < 100) continue;
  const slug = url.split("/").pop()!;
  const heading = readable(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? slug).replace(/\s*[-–|]\s*Hetal'?s Homemade[\s\S]*$/i, "").trim();
  pages.push({ slug, kind: url.includes("/policies/") ? "policy" : url.includes("/blogs/") ? "article" : "page", title: heading, url, body });
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "catalogue.json"), `${JSON.stringify({ products, boxTypes }, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, "site-pages.json"), `${JSON.stringify(pages, null, 2)}\n`);
console.log(`> ${all.length} shop listings -> ${products.length} items and ${boxTypes.length} boxes; ${pages.length} pages`);
console.log(`> on sale: ${products.filter((p) => p.isActive).length} items, ${boxTypes.filter((b) => b.isActive).length} boxes`);
