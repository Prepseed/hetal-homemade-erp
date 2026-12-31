/**
 * The counter's money rules, checked against a RUNNING server: the administrator's code for anything priced, discounted
 * or given free by hand, coupon codes, Swiggy and Zomato sales and what a return gives back. It books real records, so it
 * refuses anything but a local server.
 */
import "dotenv/config";
import crypto from "node:crypto";
import { priceForPack, priceLines, todayIso, type ApprovalAsked, type ApprovalNeeded, type Catalogue, type OrderDetail, type PlatformReport, type PosSale, type Settings } from "@hetal/core";
import { ApiError, createApiClient, type SessionStore } from "@hetal/core/client";
import { signInToLocal } from "./local-only";

const base = process.env.DEMO_URL ?? process.env.APP_URL ?? "http://localhost:3000";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw new Error("The demo books records: it only runs against a local server");

function client() {
  let tokens: { accessToken: string; refreshToken: string } | null = null;
  const session: SessionStore = {
    mode: "desktop",
    accessToken: () => tokens?.accessToken ?? null,
    refreshToken: async () => tokens?.refreshToken ?? null,
    save: async (next) => void (tokens = next),
  };
  return createApiClient({ baseUrl: base, session });
}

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
    const message = err instanceof ApiError ? `${err.status} ${err.code} ${err.message} ${Object.values(err.fields).join(" ")}` : String(err);
    check(label, expected.test(message), message);
  }
}

const api = client();
await signInToLocal(api);
/** A second client with no way of answering for an approval, so that refusals are seen as they are. */
const bare = client();
await bare.login("billing@hetalshomemade.com", process.env.DEMO_PASSWORD!);
const clerk = client();
await clerk.login("billing@hetalshomemade.com", process.env.DEMO_PASSWORD!);

const catalogue = await api.get<Catalogue>("/api/catalogue");
const settings = await api.get<Settings>("/api/settings");
// A sweet with no offer running on it, so that the shop's price is the list price.
const offered = (productId: string) => priceLines([{ id: "p", kind: "single", productId, boxTypeId: null, packGrams: 500, boxes: 1, varieties: [], sleeve: false, separateBag: false, sticker: "", note: "" }], catalogue)[0]!.unitPricePaise;
const sweet = catalogue.products.find((p) => p.isActive && priceForPack(p, 500) && offered(p.id) === priceForPack(p, 500))!;
const list = priceForPack(sweet, 500)!;
const today = todayIso();

const line = (extra: Record<string, unknown> = {}, boxes = 2) => ({ id: crypto.randomUUID(), kind: "single", productId: sweet.id, packGrams: 500, boxes, ...extra });
const bill = (lines: unknown[], totalPaise: number, extra: Record<string, unknown> = {}) => ({
  billId: crypto.randomUUID(),
  lines,
  totalPaise,
  payments: totalPaise ? [{ method: "cash", amountPaise: totalPaise }] : [],
  buyer: { type: "cash", name: "", company: "", address: "" },
  allowShort: true,
  ...extra,
});
const sell = (as: typeof api, body: unknown) => as.post<PosSale>("/api/pos/bills", body);

const approvers = await api.get<{ id: string; name: string; app: boolean }[]>("/api/approvals");
const approver = approvers.find((a) => a.app)!;

console.log("\nA price typed by hand");
const cheap = list - 2000;
const ownPrice = bill([line({ ownPricePaise: cheap })], cheap * 2);
await refused("refused without an administrator's code", () => sell(bare, ownPrice), /APPROVAL_NEEDED/);
await refused("and with a made-up approval", () => sell(bare, { ...ownPrice, approvalId: crypto.randomUUID() }), /APPROVAL_NEEDED/);

let needed: ApprovalNeeded | null = null;
clerk.onApprovalNeeded(async (n) => ((needed = n), null));
await sell(clerk, ownPrice).catch(() => {});
const asked = needed as ApprovalNeeded | null;
check("the refusal says what needs approving, and the total", asked?.totalPaise === cheap * 2 && asked.summary.join(" ").includes("instead of"), asked);
const started = await bare.post<ApprovalAsked>("/api/approvals", { challenge: asked!.challenge, approverId: approver.id, method: "app" });
await refused("a wrong code is not accepted", () => bare.post("/api/approvals/verify", { id: started.id, code: "000000" }), /not right|INVALID/);
await refused("an approval not yet verified does nothing", () => sell(bare, { ...ownPrice, approvalId: started.id }), /APPROVAL_NEEDED/);

// The administrator's own client answers for itself: this is signInToLocal's handler.
const sold = await sell(api, ownPrice);
check(`${sold.billNo}: billed once approved, at the typed price`, sold.invoice.bill.totalPaise === cheap * 2, sold.invoice.bill.totalPaise);
const order = await api.get<OrderDetail>(`/api/orders/${ownPrice.billId}`);
check("who approved is on the order's history", order.history.some((e) => e.text.startsWith("Approved by")), order.history.map((e) => e.type));
check("sent again, nothing new is charged", (await sell(api, ownPrice)).already === true);

console.log("\nFree of charge and discounts");
const free = bill([line({}, 1), line({ complimentary: true }, 1)], list, { complimentaryReason: "Sample for a regular" });
await refused("a free line needs the code", () => sell(bare, free), /APPROVAL_NEEDED/);
await refused("and a reason", () => sell(api, { ...free, complimentaryReason: "" }), /why it is given free|INVALID/i);
const freeSold = await sell(api, free);
check(`${freeSold.billNo}: only the charged line is billed`, freeSold.invoice.bill.totalPaise === list, freeSold.invoice.bill.totalPaise);

const allFree = bill([line({ complimentary: true })], 0, { complimentaryReason: "Festival gift" });
const allFreeSold = await sell(api, allFree);
check(`${allFreeSold.billNo}: a wholly free bill takes no money`, allFreeSold.invoice.bill.totalPaise === 0, allFreeSold.invoice.bill.totalPaise);

const discounted = bill([line()], list * 2 - 1000, { discountPaise: 1000, discountReason: "Damaged box" });
await refused("billing staff cannot type a discount", () => sell(bare, discounted), /403|not allowed/i);
const second = await sell(api, discounted);
check(`${second.billNo}: an administrator's discount goes through with a code`, second.invoice.bill.totalPaise === list * 2 - 1000);

console.log("\nCoupons");
const code = `T${crypto.randomInt(100000, 999999)}`;
const offer = await api.post<{ id: string }>("/api/offers", { name: `Check ${code}`, kind: "percent", value: 10, scope: "all", startsOn: today, endsOn: today, code });
const couponTotal = list * 2 - Math.round(list / 10) * 2;
await refused("a code nobody made is refused", () => sell(bare, bill([line()], list * 2, { coupon: "NOSUCH" })), /coupon|code/i);
try {
  const withCoupon = await sell(bare, bill([line()], couponTotal, { coupon: code }));
  check(`${withCoupon.billNo}: the coupon takes 10% off with no administrator's code`, withCoupon.invoice.bill.totalPaise === couponTotal, withCoupon.invoice.bill.totalPaise);
} catch (err) {
  check("the coupon takes 10% off with no administrator's code", false, err instanceof ApiError ? `${err.code} ${err.message}` : String(err));
}
await api.patch(`/api/offers/${offer.id}`, { name: `Check ${code}`, kind: "percent", value: 10, scope: "all", startsOn: today, endsOn: today, code, isActive: false });
await refused("and not once the offer is off", () => sell(bare, bill([line()], couponTotal, { coupon: code })), /coupon|code|price/i);

console.log("\nSwiggy and Zomato");
const orderId = `SW${crypto.randomInt(1_000_000, 9_999_999)}`;
const amount = list * 2 + 9001;
const platform = { platform: "swiggy", orderId, parcelPaise: 2000, amountPaise: amount };
const viaSwiggy = bill([line({}, 1), line({}, 2)], amount, { payments: [], platform });
const swiggy = await sell(bare, viaSwiggy);
check(`${swiggy.billNo}: billed at the platform's amount with no code`, swiggy.invoice.bill.totalPaise === amount, swiggy.invoice.bill.totalPaise);
await refused("the same order ID is not billed twice", () => sell(bare, bill([line()], amount, { payments: [], platform })), /already|order ID/i);
await refused("no money is taken at the counter", () => sell(bare, bill([line()], amount, { platform: { ...platform, orderId: `${orderId}-2` } })), /no payment|INVALID/i);
await refused("Swiggy is not a way to pay a shop bill", () => sell(bare, bill([line()], list * 2, { payments: [{ method: "swiggy", amountPaise: list * 2 }] })), /INVALID|Invalid|422|400/);
const report = await api.get<PlatformReport>("/api/reports/platforms", { from: today, to: today });
const row = report.rows.find((r) => r.orderId === orderId);
const commission = Math.round((amount * (settings.swiggyCommissionPct ?? 0)) / 100);
check("the report has it, less the commission", row?.commissionPaise === commission && row.netPaise === amount - commission, row);

console.log("\nReturns");
const back = async (billId: string, lineId: string, expected: number, label: string) => {
  await api.post(`/api/orders/${billId}/returns`, { lines: [{ lineId, qty: 1, before: 0 }], reason: "Customer brought it back", restock: false, refundMethod: "cash" });
  const after = await api.get<OrderDetail>(`/api/orders/${billId}`);
  const noted = after.returnedPaise ?? 0;
  check(label, noted === expected, { noted, expected });
};
await back(ownPrice.billId, (ownPrice.lines[0] as { id: string }).id, cheap, "a repriced box comes back at the price it was sold at");
await back(free.billId, (free.lines[0] as { id: string }).id, list, "a charged box beside a free one comes back at its price");

console.log("\nOrders");
const booking = {
  source: "phone",
  customerName: "Counter Check",
  phone: `9${String(crypto.randomInt(0, 1_000_000_000)).padStart(9, "0")}`,
  requiredDate: today,
  requiredTime: "6 pm",
  fulfilment: "pickup",
  address: "",
  notes: "",
  lines: [line({ ownPricePaise: cheap })],
};
const seller = client();
await seller.login("sales@hetalshomemade.com", process.env.DEMO_PASSWORD!);
const draft = await seller.post<OrderDetail>("/api/orders", booking);
check("a draft with a typed price is saved without a code", draft.status === "draft", draft.status);
const confirm = { action: "confirm", reviewedWithCustomer: true, availabilityVerified: true, deliveryFeasible: true };
await refused("but not confirmed without one", () => seller.post(`/api/orders/${draft.id}/actions`, confirm), /APPROVAL_NEEDED/);
const done = await api.post<OrderDetail>(`/api/orders/${draft.id}/actions`, confirm);
check("confirmed once an administrator approves", done.status !== "draft", done.status);
const dearer = { ...booking, revision: done.revision, changeNote: "Price agreed again", lines: [{ ...done.lines[0]!, ownPricePaise: cheap - 1000 }] };
await refused("and the price cannot then be lowered without another", () => seller.patch(`/api/orders/${draft.id}`, dearer), /APPROVAL_NEEDED/);

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
