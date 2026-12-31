/**
 * Checks offers, discounts, price history, delivery, collections, commitments, audit and reports against a RUNNING local
 * server, through the same encrypted API client the apps use. It books real records, so it refuses anything but local.
 *
 *   yarn db:local   (one terminal)     yarn dev   (another)     yarn workspace @hetal/web demo:business
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import {
  addDays,
  todayIso,
  type AuditPage,
  type Catalogue,
  type Collections,
  type Customer,
  type CustomerDetail,
  type DeliveryRow,
  type ExportFile,
  type ItemDetail,
  type MoneyReport,
  type OfferDetail,
  type OfferRow,
  type OrderDetail,
  type OrderSummary,
  type PaymentPromise,
  type Product,
  type SalesSnapshot,
} from "@hetal/core";
import { ApiError, createApiClient, type ApiClient, type SessionStore } from "@hetal/core/client";
import { closeDb, db } from "../src/server/db/client";
import { signInToLocal } from "./local-only";

const base = process.env.DEMO_URL ?? process.env.APP_URL ?? "http://localhost:3000";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw new Error("These checks book records: they only run against a local server");

function client(): ApiClient {
  let tokens: { accessToken: string; refreshToken: string } | null = null;
  const session: SessionStore = {
    mode: "desktop",
    accessToken: () => tokens?.accessToken ?? null,
    refreshToken: async () => tokens?.refreshToken ?? null,
    save: async (next) => void (tokens = next),
  };
  return createApiClient({ baseUrl: base, session });
}
const api = client();

let failed = 0;
function check(label: string, ok: boolean, detail: unknown = ""): void {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail !== "" ? ` (${typeof detail === "string" ? detail : JSON.stringify(detail)})` : ""}`);
}
async function refused(label: string, run: () => Promise<unknown>, expected: RegExp): Promise<void> {
  try {
    await run();
    check(label, false, "it was accepted");
  } catch (err) {
    const text = err instanceof ApiError ? `${err.status} ${err.message} ${JSON.stringify(err.fields ?? {})}` : String(err);
    check(label, expected.test(text), text);
  }
}
async function section(title: string, run: () => Promise<void>): Promise<void> {
  console.log(`\n${title}`);
  try {
    await run();
  } catch (err) {
    failed++;
    console.log(` FAIL  stopped: ${err instanceof ApiError ? `${err.status} ${err.message} ${JSON.stringify(err.fields ?? {})}` : err}`);
  }
}

await signInToLocal(api).catch((err) => {
  console.error(String(err));
  process.exit(1);
});

const today = todayIso();
const later = addDays(today, 6);
const phone = `9${String(Date.now()).slice(-9)}`;
const id = () => `line-${Math.random().toString(36).slice(2, 10)}`;
const act = (order: { id: string }, body: Record<string, unknown>) => api.post<OrderDetail>(`/api/orders/${order.id}/actions`, body);
const ticks = { customer: true, items: true, quantities: true, packaging: true, condition: true, instructions: true };

const catalogue = await api.get<Catalogue>("/api/catalogue");
const sweet = catalogue.products.find((p) => p.isActive && p.price500Paise !== null)!;
const original = sweet.price500Paise!;
const line = (boxes = 2) => ({ id: id(), kind: "single", productId: sweet.id, packGrams: 500, boxes });
const booking = (extra: Record<string, unknown> = {}) => ({
  source: "phone",
  customerName: "Check Customer",
  phone,
  requiredDate: later,
  requiredTime: "17:00",
  fulfilment: "pickup",
  address: "",
  notes: "",
  lines: [line()],
  ...extra,
});
const doorstep = (extra: Record<string, unknown> = {}) => booking({ fulfilment: "delivery", address: "12 Check Society, Ambawadi, Ahmedabad", ...extra });
const savePrice = (price500Paise: number) => {
  const { id: _id, ref: _ref, ...fields } = sweet as Product;
  return api.patch(`/api/products/${sweet.id}`, { ...fields, price500Paise });
};
/** Books, confirms, packs, checks and invoices: ready to pay or send out. */
async function ready(body: Record<string, unknown>): Promise<OrderDetail> {
  let order = await api.post<OrderDetail>("/api/orders", body);
  order = await act(order, { action: "confirm", reviewedWithCustomer: true, availabilityVerified: true, deliveryFeasible: true });
  order = await act(order, { action: "pack", packed: true });
  order = await act(order, { action: "check", checklist: ticks });
  return act(order, { action: "invoice" });
}

let offer: OfferRow | null = null;
let booked: OrderDetail | null = null;

await section("Price history", async () => {
  await savePrice(original + 1000);
  const item = await api.get<ItemDetail>(`/api/products/${sweet.id}`);
  const row = item.priceHistory[0];
  check("a price change is recorded with who and what", Boolean(row && row.field === "500 g price" && row.from && row.to && row.by), row);
  check("and appears in the sweet's change history", item.history.some((h) => h.changes.some((c) => c.field === "500 g price")));
  await savePrice(original);
});

await section("Offers and discounts", async () => {
  offer = await api.post<OfferRow>("/api/offers", { name: "Check 10 percent", kind: "percent", value: 10, scope: "product", targetId: sweet.id, startsOn: today, endsOn: later, isActive: true });
  const live = await api.get<Catalogue>("/api/catalogue");
  check("a running offer reaches the order form", Boolean(live.offers?.some((o) => o.id === offer!.id)));
  booked = await api.post<OrderDetail>("/api/orders", booking());
  const [first] = booked.lines;
  check("the offer is applied to the line", first!.offerName === "Check 10 percent" && first!.unitPricePaise === original - Math.round(original / 10) && first!.listPricePaise === original, first);
  await refused("a discount needs a reason", () => api.post("/api/orders", booking({ discountPaise: 5000 })), /422/);
  await refused("a discount cannot exceed the items", () => api.post("/api/orders", booking({ discountPaise: 90_000_000, discountReason: "Too much" })), /422/);
  const cheaper = await api.post<OrderDetail>("/api/orders", booking({ discountPaise: 5000, discountReason: "Regular customer" }));
  check("the discount comes off the total", cheaper.discountPaise === 5000 && cheaper.totalPaise === cheaper.itemsTotalPaise - 5000, cheaper);
  const manual = await api.get<{ orderNo: string; reason: string }[]>("/api/offers/manual", { from: today, to: later });
  check("and is listed with its reason", manual.some((m) => m.orderNo === cheaper.orderNo && m.reason === "Regular customer"), manual.length);
  const detail = await api.get<OfferDetail>(`/api/offers/${offer.id}`);
  check("the offer shows the orders that used it", detail.orders >= 2 && detail.savedPaise > 0 && detail.usedBy.length >= 2, { orders: detail.orders, saved: detail.savedPaise });
});

await section("Price check", async () => {
  await savePrice(original + 2000);
  const order = await api.get<OrderDetail>(`/api/orders/${booked!.id}`);
  const row = order.priceChecks[0];
  check("a price that moved since booking is flagged", Boolean(row?.differs && row.listNowPaise === original + 2000 && row.listAtBookingPaise === original), row);
  check("with its history beside it", Boolean(row?.history.length));
  const [found] = await api.get<OrderSummary[]>("/api/orders", { search: order.orderNo });
  check("and in the order book", found?.priceDiffers === true);
  const { id: orderId, revision } = order;
  const amended = await api.patch<OrderDetail>(`/api/orders/${orderId}`, { ...booking({ lines: [{ ...line(3), id: order.lines[0]!.id }] }), revision, changeNote: "One more box" });
  check("amending keeps the agreed price and offer", amended.lines[0]!.unitPricePaise === order.lines[0]!.unitPricePaise && amended.lines[0]!.offerName === order.lines[0]!.offerName, amended.lines[0]);
  await savePrice(original);
  await api.patch(`/api/offers/${offer!.id}`, { name: offer!.name, kind: "percent", value: 10, scope: "product", targetId: sweet.id, startsOn: today, endsOn: later, isActive: false });
  const plain = await api.post<OrderDetail>("/api/orders", booking());
  check("a switched-off offer no longer applies", !plain.lines[0]!.offerName && plain.lines[0]!.unitPricePaise === original, plain.lines[0]);
});

await section("Delivery and money collected at the door", async () => {
  const strict = await ready(doorstep());
  await refused("without 'collect on delivery' a balance blocks dispatch", () => act(strict, { action: "handover" }), /Payment pending/);
  await refused("and cash is not taken", () => act(strict, { action: "payment", method: "cash", amountPaise: strict.totalPaise }), /cash/i);

  let order = await ready(doorstep());
  check("a new delivery is not assigned", order.delivery?.status === "unassigned", order.delivery);
  order = await act(order, { action: "assign", agentName: "Check Rider", agentPhone: "9825012345", collectOnDelivery: true });
  check("assigned to a person who collects", order.delivery?.status === "assigned" && order.delivery.person === "Check Rider" && order.delivery.collectOnDelivery, order.delivery);
  order = await act(order, { action: "handover" });
  check("goes out with the balance due", order.delivery?.status === "out" && order.paidPaise === 0, order.delivery);
  order = await act(order, { action: "delivered", collected: { method: "cash", amountPaise: order.totalPaise } });
  const [paid] = order.payments;
  check("delivered, cash recorded against the rider", order.delivery?.status === "delivered" && paid?.channel === "delivery" && paid.collectedBy === "Check Rider" && !paid.handedInAt, paid);
  let money = await api.get<Collections>("/api/collections", { from: today, to: today });
  const outside = money.withDelivery.find((c) => c.orderNo === order.orderNo);
  check("shown as money still with the delivery person", Boolean(outside) && money.totals.withDeliveryPaise >= order.totalPaise);
  const { count } = await api.post<{ count: number }>("/api/collections/hand-in", { paymentIds: [outside!.id] });
  money = await api.get<Collections>("/api/collections", { from: today, to: today });
  check("handed in at the office", count === 1 && !money.withDelivery.some((c) => c.orderNo === order.orderNo), count);

  let back = await ready(doorstep());
  back = await act(back, { action: "assign", agentName: "Check Rider", collectOnDelivery: true });
  back = await act(back, { action: "handover" });
  await refused("a failed delivery needs a reason", () => act(back, { action: "delivery_failed", reason: "" }), /422/);
  back = await act(back, { action: "delivery_failed", reason: "Nobody at home" });
  check("not delivered, and it can be sent again", back.delivery?.status === "failed" && back.stages.handover === "pending", back.delivery);
  back = await act(back, { action: "handover" });
  check("sent out a second time", back.delivery?.status === "out");
  const list = await api.get<DeliveryRow[]>("/api/deliveries", { from: later, to: later });
  check("the deliveries list shows them with what to collect", list.some((d) => d.orderNo === back.orderNo && d.duePaise === back.totalPaise), list.length);
});

await section("Payment commitments", async () => {
  let order = await ready(booking());
  order = await api.post<OrderDetail>(`/api/orders/${order.id}/promises`, { amountPaise: order.totalPaise, dueDate: today, note: "Will pay today" });
  check("a commitment is recorded on the order", order.promises[0]?.status === "open", order.promises[0]);
  const due = await api.get<PaymentPromise[]>("/api/promises", { due: 1 });
  check("and listed as due", due.some((p) => p.orderNo === order.orderNo), due.length);
  order = await act(order, { action: "payment", method: "upi", amountPaise: order.totalPaise });
  check("paying closes it as kept", order.promises[0]?.status === "kept", order.promises[0]);
});

await section("Customer", async () => {
  const [found] = await api.get<Customer[]>("/api/customers", { search: phone });
  check("found by mobile", Boolean(found));
  await refused("a mobile needs exactly 10 digits", () => api.patch(`/api/customers/${found!.id}`, { name: found!.name, address: "", notes: "", phone: "98250123" }), /422/);
  await api.patch(`/api/customers/${found!.id}`, { name: found!.name, address: found!.address, notes: "Likes less sugar", email: "check@hetalshomemade.com", altPhone: "9825012346", birthday: "1990-05-04", anniversary: "", gstin: "" });
  const detail = await api.get<CustomerDetail>(`/api/customers/${found!.id}`);
  check("details saved", detail.customer.email === "check@hetalshomemade.com" && detail.customer.birthday === "1990-05-04" && detail.customer.phone === phone, detail.customer);
  check("orders, favourites, payments and totals shown", detail.orders.length > 0 && detail.favourites.length > 0 && detail.payments.length > 0 && detail.totals.valuePaise > 0, detail.totals);
  check("changes are in the customer's history", detail.history.some((h) => h.changes.some((c) => c.to === "check@hetalshomemade.com")), detail.history.length);
});

await section("Item page, audit trail, reports and Excel", async () => {
  const item = await api.get<ItemDetail>(`/api/products/${sweet.id}`);
  check("sales, buyers and recent orders on the sweet", item.totals.orders > 0 && item.buyers.length > 0 && item.recentOrders.length > 0, item.totals);
  for (const module of ["order", "payment", "product", "offer", "customer"] as const) {
    const page = await api.get<AuditPage>("/api/audit", { module, limit: 5 });
    check(`audit trail has ${module} entries`, page.entries.length > 0);
  }
  const searched = await api.get<AuditPage>("/api/audit", { search: "Check 10 percent" });
  check("audit search finds by name", searched.entries.length > 0);
  const snapshot = await api.get<SalesSnapshot>("/api/dashboard/money", { from: later, to: later });
  check("dashboard figures for a day", snapshot.orders > 0 && snapshot.salesPaise > 0 && snapshot.hourly.length === 24 && snapshot.daily.length >= 7, { orders: snapshot.orders, days: snapshot.daily.length, hours: snapshot.hourly.length });
  const received = await api.get<SalesSnapshot>("/api/dashboard/money", { from: today, to: today });
  check("money received today", received.receivedPaise > 0, received.receivedPaise);
  const report = await api.get<MoneyReport>("/api/reports/money", { from: today, to: later });
  check("income report adds up", report.income.receivedPaise === report.income.byMethod.reduce((sum, m) => sum + m.amountPaise, 0) && report.income.receivedPaise > 0);
  check("sales: gross - offers - discounts + delivery = net", report.sales.grossPaise - report.sales.offerDiscountPaise - report.sales.ownPriceDiscountPaise - report.sales.manualDiscountPaise + report.sales.deliveryFeePaise === report.sales.netPaise, report.sales);
  check("dues listed", report.dues.totalPaise > 0 && report.dues.rows.length > 0);
  const period = { from: today, to: later };
  const books: [string, Record<string, string>][] = [
    ["sales", period], ["orders", period], ["items", period], ["payments", period], ["invoices", period], ["collections", period], ["discounts", period],
    ["customers", {}], ["dues", {}], ["audit", {}], ["production", { date: later }],
  ];
  for (const [kind, params] of books) {
    const file = await api.get<ExportFile>(`/api/exports/${kind}`, params);
    check(`Excel: ${kind} (${file.rows} rows)`, file.base64.length > 1000);
  }
});

await section("Who may see what", async () => {
  const email = `rider-${phone}@hetalshomemade.com`;
  const password = "check-rider-pass";
  await api.post("/api/users", { name: "Check Rider", email, phone: "9825012347", roles: ["delivery"], isActive: true, password });
  const rider = client();
  await rider.login(email, password);
  check("a delivery person sees deliveries", Array.isArray(await rider.get<DeliveryRow[]>("/api/deliveries", { from: later, to: later })));
  await refused("but not offers", () => rider.get("/api/offers"), /403/);
  await refused("nor the audit trail", () => rider.get("/api/audit"), /403/);
  await refused("nor collections", () => rider.get("/api/collections", { from: today, to: today }), /403/);
  await refused("nor sales figures", () => rider.get("/api/dashboard/money", { from: today, to: today }), /403/);
  await refused("nor the customer list", () => rider.get("/api/customers"), /403/);
});

await section("Stored encrypted", async () => {
  const raw = await db().execute<{ name: string; value: string }>(sql`select name, value from offers limit 1`);
  const log = await db().execute<{ label: string; changes: string }>(sql`select label, changes from audit_log order by created_at desc limit 20`);
  check("offer name and value unreadable", !raw.rows[0]!.name.includes("Check") && raw.rows[0]!.value !== "10");
  check("audit labels and changes unreadable", log.rows.every((r) => !`${r.label}${r.changes}`.includes("Check") && !r.label.includes(sweet.name)));
});

await api.logout();
await closeDb();
console.log(failed ? `\n${failed} check(s) FAILED\n` : "\nAll checks passed\n");
process.exit(failed ? 1 : 0);
