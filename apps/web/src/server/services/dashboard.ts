import { addDays, todayIso, type Dashboard, type ReportQuery, type SalesSnapshot } from "@hetal/core";
import { and, between, count, eq, isNull } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { enquiries, orders, payments } from "../db/schema";
import { listCollections, listDues } from "./collections";
import { VIEWS, listOpenOrders } from "./orders";
import { analyse, eachDate, incomeOf, indiaDay, indiaHour, previousRange } from "./reports";
import { countWaiting } from "./written";

export async function dashboard(): Promise<Dashboard> {
  const today = todayIso();
  const [open, waiting, written] = await Promise.all([
    listOpenOrders(today),
    db()
      .select({ n: count() })
      .from(enquiries)
      .where(and(eq(enquiries.needsStaff, true), isNull(enquiries.handledAt))),
    countWaiting(),
  ]);
  // Packing and checking happen the day before; billing and handover on the day itself.
  const due = open.filter((o) => o.requiredDate <= today);
  const packBy = open.filter((o) => o.requiredDate <= addDays(today, 1));
  const size = (list: typeof open, view: string) => list.filter(VIEWS[view]!).length;
  return {
    today,
    days: Array.from({ length: 7 }, (_, i) => {
      const date = addDays(today, i);
      const list = open.filter((o) => o.requiredDate === date);
      return { date, orders: list.length, boxes: list.reduce((s, o) => s + o.boxes, 0) };
    }),
    outstanding: {
      toConfirm: size(open, "drafts"),
      held: size(open, "held"),
      approvals: size(open, "approvals"),
      toPack: size(packBy, "toPack"),
      toCheck: size(packBy, "toCheck"),
      toBill: size(due, "toBill"),
      toHandOver: size(due, "toHandOver"),
      reprint: size(open, "reprint"),
      enquiries: waiting[0]?.n ?? 0,
      written,
    },
    todayOrders: open.filter((o) => o.requiredDate === today),
  };
}

/** A trend needs a few points: the daily figures never cover fewer days than this. */
const TREND_DAYS = 7;

/** The headline figures of the Today screen for a chosen period. */
export async function salesSnapshot(range: ReportQuery): Promise<SalesSnapshot> {
  const before = previousRange(range);
  const week = addDays(range.to, 1 - TREND_DAYS);
  const trend: ReportQuery = { from: week < range.from ? week : range.from, to: range.to };

  const [analysis, money, unpaid, atTheDoor, lead] = await Promise.all([
    analyse(range),
    // One read covers the period, the one before it and the trend.
    listCollections({ from: before.from < trend.from ? before.from : trend.from, to: range.to }),
    listDues(),
    db()
      .select({ amountPaise: payments.amountPaise })
      .from(payments)
      .where(and(eq(payments.channel, "delivery"), isNull(payments.handedInAt))),
    // Days of the trend that come before the period asked for.
    trend.from < range.from
      ? db()
          .select({ requiredDate: orders.requiredDate, boxes: orders.boxes, totalPaise: orders.totalPaise })
          .from(orders)
          .where(and(between(orders.requiredDate, trend.from, addDays(range.from, -1)), eq(orders.status, "confirmed")))
      : [],
  ]);

  const { totals, previous } = analysis.summary;
  const taken = money.map((p) => ({ ...p, day: indiaDay(p.at) }));
  const within = ({ from, to }: ReportQuery) => taken.filter((p) => p.day >= from && p.day <= to);
  const inPeriod = within(range);
  const income = incomeOf(inPeriod, range);

  const daily = new Map(eachDate(trend).map((date) => [date, { date, orders: 0, boxes: 0, salesPaise: 0, receivedPaise: 0 }]));
  for (const o of lead) {
    const day = daily.get(o.requiredDate)!;
    day.orders++;
    day.boxes += o.boxes;
    day.salesPaise += o.totalPaise;
  }
  for (const d of analysis.summary.daily) Object.assign(daily.get(d.date)!, { orders: d.orders, boxes: d.boxes, salesPaise: d.valuePaise });
  for (const p of taken) {
    const day = daily.get(p.day);
    if (day) day.receivedPaise += p.amountPaise;
  }

  const hourly = analysis.hourly.map((h) => ({ ...h, receivedPaise: 0 }));
  for (const p of inPeriod) hourly[indiaHour(p.at)]!.receivedPaise += p.amountPaise;

  return {
    from: range.from,
    to: range.to,
    orders: totals.orders,
    boxes: totals.boxes,
    salesPaise: totals.valuePaise,
    returnedPaise: totals.returnedPaise,
    receivedPaise: income.receivedPaise,
    discountPaise: analysis.pricing.offerDiscountPaise + analysis.pricing.manualDiscountPaise,
    averageOrderPaise: totals.averageOrderPaise,
    counter: { bills: totals.counterOrders, salesPaise: totals.counterPaise },
    previous: {
      orders: previous.orders,
      boxes: previous.boxes,
      salesPaise: previous.valuePaise,
      returnedPaise: previous.returnedPaise,
      receivedPaise: within(before).reduce((sum, p) => sum + p.amountPaise, 0),
    },
    duePaise: unpaid.reduce((sum, d) => sum + d.duePaise, 0),
    withDeliveryPaise: atTheDoor.reduce((sum, p) => sum + p.amountPaise, 0),
    daily: [...daily.values()],
    hourly,
    byCategory: analysis.summary.byCategory.map(({ key, boxes, valuePaise }) => ({ key, boxes, valuePaise })),
    byMethod: income.byMethod,
    byFulfilment: analysis.summary.byFulfilment,
    bySource: analysis.summary.bySource,
    byStatus: analysis.summary.byStatus,
    topItems: analysis.items.slice(0, 10).map(({ name, boxes, valuePaise }) => ({ name, boxes, valuePaise })),
    topCustomers: analysis.customers.filter((c) => !c.walkIn).slice(0, 10).map(({ customerId, name, orders, valuePaise }) => ({ ref: encryptId(customerId), name, orders, valuePaise })),
  };
}
