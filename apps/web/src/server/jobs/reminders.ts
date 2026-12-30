/** Reminders that replace someone having to remember to look. */
import { addDays, formatDay, formatMoney, formatQty, timeLabel, todayIso, type NoticeEvent } from "@hetal/core";
import { notice, noticeUser } from "../realtime";
import { productionSheet } from "../services/kitchen";
import { orderPath } from "../services/notices";
import { VIEWS, listOpenOrders } from "../services/orders";
import { dueReminders, markReminded, openPromises, type DueReminder } from "../services/promises";
import { stockAlerts } from "../services/stockAlerts";
import { clockTime } from "../services/util";

const orders = (n: number) => `${n} ${n === 1 ? "order" : "orders"}`;
const payments = (n: number) => `${n} ${n === 1 ? "payment" : "payments"}`;
const sumOf = (list: readonly { amountPaise: number }[]) => formatMoney(list.reduce((sum, p) => sum + p.amountPaise, 0));

/** "HH-1002, HH-1005, HH-1009 and 2 more". */
function numbers(list: readonly { orderNo: string }[]): string {
  const all = [...new Set(list.map((p) => p.orderNo))];
  return all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.join(", ");
}

/** The order itself when everything in the list is about one order, else the screen that lists them. */
const target = (pages: readonly string[], otherwise: string) => (new Set(pages).size === 1 ? pages[0]! : otherwise);
const pageOf = (p: { orderRef: string }) => `/orders/${p.orderRef}`;

/** What was promised to be paid and is now to be followed up. */
function followUp(list: DueReminder[], today: string, billingOnly: boolean): NoticeEvent {
  const [first] = list;
  if (list.length > 1 || !first) {
    // The person named on them may not have the Collections screen: the dashboard lists their own.
    return { title: `${payments(list.length)} to follow up`, body: `${sumOf(list)} in all\n${numbers(list)}`, path: target(list.map((p) => orderPath(p.orderId)), billingOnly ? "/collections" : "/") };
  }
  const late = first.dueDate < today;
  const when = late ? formatDay(first.dueDate) : `today${first.dueTime ? `, ${timeLabel(first.dueTime)}` : ""}`;
  return {
    title: `${late ? "Payment overdue" : "Payment due"} · ${first.orderNo}`,
    body: `${formatMoney(first.amountPaise)} was promised for ${when}.`,
    path: orderPath(first.orderId),
  };
}

/**
 * Every quarter hour in working hours: each commitment that has fallen due goes to the person named on it, and again
 * every three hours while it stays open. One with nobody named, or a day overdue, goes to billing as well.
 */
export async function paymentReminder(now: Date = new Date()): Promise<void> {
  if (clockTime(now) > "20:00") return;
  const today = todayIso(now);
  const due = await dueReminders(now);
  if (!due.length) return;
  // One notice for each set of people who hear it, so nobody gets the same commitment twice.
  const groups = new Map<string, { userId: string | null; billing: boolean; list: DueReminder[] }>();
  for (const promise of due) {
    const billing = !promise.userId || promise.dueDate < today;
    const key = `${promise.userId ?? ""}|${billing}`;
    const group = groups.get(key) ?? { userId: promise.userId, billing, list: [] };
    group.list.push(promise);
    groups.set(key, group);
  }
  for (const { userId, billing, list } of groups.values()) {
    const event = followUp(list, today, !userId);
    if (userId) noticeUser(userId, event, billing ? ["billing"] : []);
    else notice(["billing"], event);
  }
  await markReminded(
    due.map((p) => p.id),
    now,
  );
}

/** Each person hears what they are to collect today; billing hears the whole list. */
async function commitmentBriefing(today: string): Promise<void> {
  const open = (await openPromises()).filter((p) => p.dueDate <= today);
  if (!open.length) return;
  const overdue = open.filter((p) => p.dueDate < today).length;
  const late = overdue ? ` · ${overdue} overdue` : "";
  notice(["billing"], { title: `${payments(open.length)} to collect today`, body: `${sumOf(open)} in all${late}\n${numbers(open)}`, path: target(open.map(pageOf), "/collections") });

  const mine = new Map<string, typeof open>();
  for (const p of open) if (p.assignedTo) mine.set(p.assignedTo, [...(mine.get(p.assignedTo) ?? []), p]);
  for (const [userId, list] of mine) {
    noticeUser(userId, { title: `Your follow-ups today · ${payments(list.length)}`, body: `${sumOf(list)} to collect\n${numbers(list)}`, path: target(list.map(pageOf), "/") });
  }
}

/** What has to be made today, what has to be bought, and what will not keep. */
export async function stockBriefing(): Promise<void> {
  const { toMake, materials, finished, expiring } = await stockAlerts();
  const lines = <T>(list: T[], write: (item: T) => string) => list.slice(0, 3).map(write).join("\n") + (list.length > 3 ? `\nand ${list.length - 3} more` : "");
  if (toMake.length) {
    notice(["production", "kitchen"], { title: "To make today", body: lines(toMake, (m) => `${m.name}: ${formatQty(m.qty, m.unit)}`), path: "/finished" });
  }
  if (materials.length) {
    notice(["purchase"], { title: `${materials.length} to buy: running low`, body: lines(materials, (a) => `${a.name}: ${formatQty(a.haveQty, a.unit)} left`), path: "/materials" });
  }
  if (finished.length) {
    notice(["production"], { title: `${finished.length} finished ${finished.length === 1 ? "item" : "items"} running low`, body: lines(finished, (a) => `${a.name}: ${formatQty(a.haveQty, a.unit)} free`), path: "/finished" });
  }
  if (expiring.length) {
    notice(["stock"], { title: "Use or check: expiring stock", body: lines(expiring, (e) => `${e.name}: ${formatQty(e.qty, e.unit)} by ${formatDay(e.expiresOn)}`), path: "/finished" });
  }
}

export async function morningBriefing(): Promise<void> {
  const today = todayIso();
  const due = (await listOpenOrders(today)).filter((o) => o.requiredDate === today && o.stages.handover === "pending");
  if (due.length) {
    const toPack = due.filter(VIEWS.toPack!).length;
    notice(["orders.view"], { title: `${orders(due.length)} due today`, body: `${toPack ? `${toPack} still to pack\n` : ""}${numbers(due)}`, path: target(due.map((o) => `/orders/${o.ref}`), "/floor?tab=toPack") });
  }
  await commitmentBriefing(today);
  await stockBriefing();
}

/** The day before: unconfirmed orders are missing from the kitchen totals, and the sheet must be on the whiteboard. */
export async function eveningCheck(): Promise<void> {
  const today = todayIso();
  const tomorrow = addDays(today, 1);
  const unconfirmed = (await listOpenOrders(today)).filter((o) => o.requiredDate === tomorrow && o.status !== "confirmed");
  if (unconfirmed.length) {
    notice(["orders.confirm"], {
      title: "Confirm tomorrow's orders",
      body: `${orders(unconfirmed.length)} for ${formatDay(tomorrow)} not confirmed yet\n${numbers(unconfirmed)}`,
      path: target(unconfirmed.map((o) => `/orders/${o.ref}`), `/orders?date=${tomorrow}`),
    });
  }
  const sheet = await productionSheet(tomorrow);
  if (sheet.orderCount && (!sheet.lastPrintedAt || sheet.changedSincePrint)) {
    const body = sheet.lastPrintedAt ? "The totals changed after it was printed. Print it again." : "It has not been printed yet.";
    notice(["kitchen"], { title: `Kitchen sheet for ${formatDay(tomorrow)}`, body, path: "/kitchen" });
  }
}

export async function approvalReminder(): Promise<void> {
  const today = todayIso();
  const waiting = (await listOpenOrders(today)).filter((o) => o.requiredDate === today && VIEWS.approvals!(o));
  if (!waiting.length) return;
  notice(["approve.production", "approve.management"], {
    title: `${orders(waiting.length)} waiting for approval`,
    body: `Due today\n${numbers(waiting)}`,
    path: target(waiting.map((o) => `/orders/${o.ref}`), "/floor?tab=approvals"),
  });
}
