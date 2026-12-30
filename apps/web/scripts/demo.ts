/**
 * The acceptance scenario from the brief, run against a RUNNING server through the same encrypted API client the
 * apps use. It books real records, so it refuses anything but a local server.
 *
 *   yarn db:local   (one terminal)     yarn dev   (another)     yarn demo
 */
import "dotenv/config";
import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { addDays, todayIso, type Catalogue, type OrderDetail, type ProductionSheet, type Settings } from "@hetal/core";
import { ApiError, createApiClient, type SessionStore } from "@hetal/core/client";
import { closeDb, db } from "../src/server/db/client";
import { signInToLocal } from "./local-only";

const base = process.env.DEMO_URL ?? process.env.APP_URL ?? "http://localhost:3000";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw new Error("The demo books records: it only runs against a local server");

let tokens: { accessToken: string; refreshToken: string } | null = null;
const session: SessionStore = {
  mode: "desktop",
  accessToken: () => tokens?.accessToken ?? null,
  refreshToken: async () => tokens?.refreshToken ?? null,
  save: async (next) => void (tokens = next),
};
const api = createApiClient({ baseUrl: base, session });
const anonymous = createApiClient({ baseUrl: base, session: { mode: "desktop", accessToken: () => null, refreshToken: async () => null, save: async () => {} } });

let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? ` (${detail})` : ""}`);
}

async function refused(label: string, run: () => Promise<unknown>, expected: RegExp): Promise<void> {
  try {
    await run();
    check(label, false, "it was accepted");
  } catch (err) {
    const message = err instanceof ApiError ? `${err.status} ${err.code} ${err.message}` : String(err);
    check(label, expected.test(message), message);
  }
}

const id = () => crypto.randomUUID();
const phone = `9${String(crypto.randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
const ticks = { customer: true, items: true, quantities: true, packaging: true, condition: true, instructions: true };
const act = (order: OrderDetail, action: Record<string, unknown>) => api.post<OrderDetail>(`/api/orders/${order.id}/actions`, action);
const confirm = (order: OrderDetail) => act(order, { action: "confirm", reviewedWithCustomer: true, availabilityVerified: true, deliveryFeasible: true });

const demo = await signInToLocal(api);
const catalogue = await api.get<Catalogue>("/api/catalogue");
const settings = await api.get<Settings>("/api/settings");
const celebration = catalogue.boxTypes.find((b) => b.name === "Celebration Box")!;
const sweets = ["Akhrot Crunch", "Cashew Orange", "Almond Choco Torte", "Kesar Pista Square"].map((name) => catalogue.products.find((p) => p.name === name)!);
const today = todayIso();
const date = addDays(today, settings.lateOrderDays + 2);
const sheet = () => api.get<ProductionSheet>("/api/kitchen", { date });
const piecesOf = (s: ProductionSheet, productId: string) => s.rows.find((r) => r.productId === productId)?.specialPieces ?? 0;

// The brief's example: every Celebration Box gets a sleeve and a separate bag, and goes by local delivery.
const celebrationLine = (boxes: number) => ({
  id: "celebration",
  kind: "special",
  boxTypeId: celebration.id,
  boxes,
  varieties: sweets.map((p) => ({ productId: p.id, pieces: 4 })),
  sleeve: true,
  separateBag: true,
});
const address = "12 Demo Society, Ambawadi, Ahmedabad";
const delivery = (boxes: number) => draft([celebrationLine(boxes)], { fulfilment: "delivery", address });
const plainLine = (boxes = 2) => ({ id: id(), kind: "single", productId: sweets[0]!.id, packGrams: 500, boxes });
const draft = (lines: unknown[], extra: Record<string, unknown> = {}) => ({
  source: "phone",
  customerName: "Demo Customer",
  phone,
  requiredDate: date,
  requiredTime: "5 pm",
  fulfilment: "pickup",
  address: "",
  notes: "",
  lines,
  ...extra,
});

console.log("\nThe brief's scenario");
const before = await sheet();
let order = await api.post<OrderDetail>("/api/orders", delivery(2));
check(`${order.orderNo}: 2 Celebration Boxes booked as a draft`, order.status === "draft" && order.boxes === 2);
await refused("cannot confirm without reviewing it with the customer", () => act(order, { action: "confirm", availabilityVerified: true }), /422/);
order = await confirm(order);
check("confirmed after review and availability", order.status === "confirmed", order.status);
order = await act(order, { action: "printed" });

order = await api.patch<OrderDetail>(`/api/orders/${order.id}`, { ...delivery(3), revision: order.revision, changeNote: "Customer asked for one more box" });
check("amended to 3 boxes, revision 2", order.boxes === 3 && order.revision === 2, `boxes ${order.boxes}, revision ${order.revision}`);
const line = order.lines[0]!;
check("Sales Order carries 3 boxes, 3 sleeves and 3 separate bags", order.lines.length === 1 && line.boxes === 3 && line.sleeve && line.separateBag);
check("and the name, phone, date and address", order.customerName === "Demo Customer" && order.phone === phone && order.requiredDate === date && order.address === address);
check("old printout is flagged for reprint", order.needsReprint);
await refused("an editor holding the old revision cannot overwrite it", () => api.patch(`/api/orders/${order.id}`, { ...delivery(5), revision: 1, changeNote: "stale" }), /409/);

const after = await sheet();
check("kitchen sheet gains 48 pieces", after.totalPieces - before.totalPieces === 48, `${after.totalPieces - before.totalPieces}`);
for (const p of sweets) check(`  12 pieces of ${p.name}`, piecesOf(after, p.id) - piecesOf(before, p.id) === 12);

const again = await api.get<OrderDetail>(`/api/orders/${order.ref}`);
check("an order keeps the same encrypted address", again.ref === order.ref && !order.ref.includes(order.id));

console.log("\nNothing is billed or released early");
await refused("no invoice before the final check", () => act(order, { action: "invoice" }), /final check/);
await refused("no final check before packing", () => act(order, { action: "check", checklist: ticks }), /Pack the order/);
order = await act(order, { action: "pack", packed: true });
order = await act(order, { action: "check", checklist: { ...ticks, quantities: false }, notes: "One box short" });
check("a failed check sends it back to packing", order.stages.check === "failed" && order.stages.packing === "pending");
order = await act(order, { action: "pack", packed: true });
order = await act(order, { action: "check", checklist: ticks });
check("final check approved", order.stages.check === "passed");
await refused("no agent handover before payment", () => act(order, { action: "handover" }), /Payment pending/);
await refused("no cash on a delivery order", () => act(order, { action: "payment", method: "cash", amountPaise: order.totalPaise }), /not paid in cash/);
order = await act(order, { action: "payment", method: "upi", amountPaise: order.totalPaise, reference: "DEMO-UPI" });
await refused("no handover before the invoice", () => act(order, { action: "handover" }), /invoice/i);
order = await act(order, { action: "invoice" });
check(`invoice ${order.invoice?.invoiceNo ?? "?"} raised`, order.invoice?.totalPaise === order.totalPaise);
order = await act(order, { action: "handover", agent: "Demo agent" });
check("dispatched with the delivery agent", order.stages.handover === "dispatched");

console.log("\nA change after billing undoes the billing");
let second = await confirm(await api.post<OrderDetail>("/api/orders", draft([plainLine()])));
second = await act(second, { action: "pack", packed: true });
second = await act(second, { action: "check", checklist: ticks });
second = await act(second, { action: "invoice" });
second = await api.patch<OrderDetail>(`/api/orders/${second.id}`, { ...draft([plainLine(3)]), revision: second.revision, changeNote: "One more" });
check("invoice voided, packing and check reset", !second.invoice && second.stages.packing === "pending" && second.stages.check === "pending");

console.log("\nStore pickup");
second = await act(second, { action: "pack", packed: true });
second = await act(second, { action: "check", checklist: ticks });
second = await act(second, { action: "payment", method: "cash", amountPaise: second.totalPaise });
second = await act(second, { action: "invoice" });
await refused("pickup needs the customer verified", () => act(second, { action: "handover" }), /Verify the customer/);
second = await act(second, { action: "handover", customerVerified: true });
check("paid in cash and collected", second.stages.handover === "collected" && second.stages.payment === "paid");

console.log("\nBox rules");
const mixed = (boxes: number, pack: number) => ({ id: id(), kind: "mixed", packGrams: pack, boxes, varieties: sweets.slice(0, 2).map((p) => ({ productId: p.id })) });
await refused("mixed 250 g on a small order", () => api.post("/api/orders", draft([mixed(2, 250)])), /250 g/);
await refused("three varieties in a mixed 1 kg", () => api.post("/api/orders", draft([{ ...mixed(1, 1000), varieties: sweets.slice(0, 3).map((p) => ({ productId: p.id })) }])), /2 or 4/);
await refused("a Celebration Box with three varieties", () => api.post("/api/orders", draft([{ ...celebrationLine(1), varieties: sweets.slice(0, 3).map((p) => ({ productId: p.id, pieces: 4 })) }])), /exactly 4/);

console.log("\nLate requests and delivery");
let late = await confirm(await api.post<OrderDetail>("/api/orders", draft([plainLine()], { requiredDate: today, fulfilment: "delivery", address: "12 Demo Society, Ambawadi, Ahmedabad" })));
check("a same-day order waits for approval", late.status === "awaiting_approval", late.status);
late = await act(late, { action: "approve", as: "production" });
check("production alone is not enough", late.status === "awaiting_approval");
late = await act(late, { action: "approve", as: "management" });
check("confirmed once management agrees too", late.status === "confirmed");
late = await act(late, { action: "pack", packed: true });
late = await act(late, { action: "check", checklist: ticks });
late = await act(late, { action: "cancel", reason: "Demo clean-up" });

console.log("\nWhatsApp order form");
const { url } = await api.post<{ url: string }>("/api/whatsapp/link", { phone, name: "Demo Customer" });
const token = url.split("/").pop()!;
const info = await anonymous.get<{ phone: string; used: boolean }>(`/api/public/order/${token}`);
check("customer opens the link without signing in", info.phone === phone && !info.used);
const { orderNo } = await anonymous.post<{ orderNo: string }>(`/api/public/order/${token}`, draft([plainLine(1)]));
const [fromForm] = await api.get<OrderDetail[]>("/api/orders", { search: orderNo });
check(`${orderNo} arrives as a WhatsApp draft`, fromForm?.status === "draft" && fromForm.source === "whatsapp");
await refused("the link cannot be used twice", () => anonymous.post(`/api/public/order/${token}`, draft([plainLine(1)])), /already used|409/);
await act(fromForm!, { action: "cancel", reason: "Demo clean-up" });
const menu = await api.post<{ needsStaff: boolean; sent: boolean }>("/api/whatsapp/preview", { phone, text: "Send menu" });
const human = await api.post<{ needsStaff: boolean }>("/api/whatsapp/preview", { phone, text: "I want to talk to a person" });
check('"Send menu" is answered automatically; asking for a person is not', !menu.needsStaff && !menu.sent && human.needsStaff);

console.log("\nSecurity");
/** Runs a call the way a browser on another origin would send it. */
async function fromOrigin<T>(origin: string, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("origin", origin);
    headers.set("sec-fetch-site", "cross-site");
    return original(input, { ...init, headers });
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}
const signIn = () => createApiClient({ baseUrl: base, session: { mode: "desktop", accessToken: () => null, refreshToken: async () => null, save: async () => {} } }).login(demo.email, demo.password);
check("the desktop app's origin can sign in", Boolean((await fromOrigin("app://hetal", signIn).catch(() => null))?.name));
await refused("another website cannot post to the API", () => fromOrigin("https://example.invalid", signIn), /403/);
const preflight = await fetch(`${base}/api/orders`, { method: "OPTIONS", headers: { origin: "app://hetal", "access-control-request-method": "GET" } });
check("the desktop app passes the CORS preflight", preflight.headers.get("access-control-allow-origin") === "app://hetal");
await refused("orders need a signed-in user", () => anonymous.get("/api/orders"), /401/);
const plain = await fetch(`${base}/api/orders`, { headers: { authorization: `Bearer ${tokens!.accessToken}` } });
check("a request without the encryption handshake is refused", plain.status === 401);
const webhook = await fetch(`${base}/api/webhooks/interakt`, { method: "POST", body: "{}", headers: { "interakt-signature": "sha256=00" } });
check("an unsigned WhatsApp webhook is refused", webhook.status === 401);
const stored = await db().execute<{ phone: string; address: string | null }>(sql`select phone, address from orders where order_no = ${late.orderNo}`);
const raw = stored.rows[0]!;
check("mobile number and address are encrypted in the database", !raw.phone.includes(phone) && !String(raw.address).includes("Ambawadi"));

await api.logout();
await closeDb();
console.log(failed ? `\n${failed} check(s) FAILED\n` : "\nAll checks passed\n");
process.exit(failed ? 1 : 0);
