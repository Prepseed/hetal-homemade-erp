/**
 * The everyday actions of the books. A person says what happened in their own words (an expense, cash taken to the
 * bank, a platform's payout, GST paid) and the voucher is written for them; nobody chooses a debit or a credit. Repeating
 * expenses book themselves from the scheduled job.
 */
import {
  MONEY_COMES_IN,
  MONEY_MOVE_LABELS,
  MOVE_NAMED,
  PLATFORMS,
  PLATFORM_LABELS,
  addDays,
  formatDay,
  formatMoney,
  gstSetOff,
  monthName,
  taxTotal,
  todayIso,
  type AccountKind,
  type GstDue,
  type QuickBooks,
  type RepeatExpense,
  type TaxHeads,
  type Voucher,
  type entrySchema,
  type repeatSchema,
} from "@hetal/core";
import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Tx } from "../db/client";
import { accountGroups, ledgers, openingBalances, orders, repeatExpenses, voucherLines, vouchers } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { changed, notice, noticeUser } from "../realtime";
import { nameIn, namesOf, postVoucher, readBooks, readChart, recentEntries, getVoucher, type Chart } from "./accounts";
import { balancesOf, ledgerKey, readBook, type Book } from "./accountsReports";
import { audit, type By } from "./audit";
import { arrivedFile } from "./orderFiles";
import { purchasesChanged } from "./purchasing";
import { moneyBackFromSupplier, supplierCredits } from "./purchasingSuppliers";

type Input = z.output<typeof entrySchema>;
type Of<K extends Input["entry"]> = Extract<Input, { entry: K }>;
type Line = { kind: AccountKind; id: string; amountPaise: number };

/** One at a time: the server is a single process, and a double press must not pay the same thing twice. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

const line = (id: string, amountPaise: number, kind: AccountKind = "ledger"): Line => ({ kind, id, amountPaise });
const system = (chart: Chart, code: string) => chart.system(code).id;

/** A cash or bank ledger that is in use. `field` names the box it was chosen in. */
function moneyLedger(chart: Chart, id: string, field: string) {
  const ledger = chart.ledgers.get(id);
  if (!ledger?.money || !ledger.isActive) throw invalid("Choose cash or a bank account", { [field]: "Choose cash or a bank account" });
  return ledger;
}

/* ---------------------------------------------------------------- accounts made from a name */

const HEADS = {
  expense: { into: "indirect_expenses", within: ["direct_expenses", "indirect_expenses", "fixed_assets"] },
  asset: { into: "fixed_assets", within: ["fixed_assets"] },
  income: { into: "other_income", within: ["other_income"] },
  loan: { into: "loans", within: ["loans"] },
  advance: { into: "current_assets", within: ["current_assets"] },
};

/** The ledger of this name, made when the name is new. */
async function headLedger(tx: Tx, chart: Chart, name: string, kind: keyof typeof HEADS, by: By): Promise<string> {
  const wanted = name.trim().toLowerCase();
  const found = [...chart.ledgers.values()].find((l) => l.name.toLowerCase() === wanted);
  if (found) {
    if (!HEADS[kind].within.includes(found.section) || found.automatic) throw invalid(`"${found.name}" is already used for something else in the books: give this another name`, { head: "Used for something else" });
    if (!found.isActive) await tx.update(ledgers).set({ isActive: true }).where(eq(ledgers.id, found.id));
    return found.id;
  }
  const [group] = await tx.select({ id: accountGroups.id }).from(accountGroups).where(eq(accountGroups.code, HEADS[kind].into));
  const [row] = await tx.insert(ledgers).values({ name: name.trim(), groupId: group!.id }).returning({ id: ledgers.id });
  await audit(tx, by, { module: "books", recordId: row!.id, label: name.trim(), action: "Ledger created" });
  return row!.id;
}

/* ---------------------------------------------------------------- the actions */

async function expense(e: Of<"expense">, by: By & { id: string }): Promise<string> {
  // Asked of storage before anything is written.
  const bill = e.upload ? await arrivedFile(e.upload, by.id) : null;
  return db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const from = moneyLedger(chart, e.paidFrom, "paidFrom");
    const head = await headLedger(tx, chart, e.head, e.kept ? "asset" : "expense", by);
    return postVoucher(tx, await readChart(tx), { type: "payment", date: e.date, narration: e.note || e.head, lines: [line(head, e.amountPaise), line(from.id, -e.amountPaise)], source: "expense", bill }, by);
  });
}

async function money(e: Of<"money">, by: By): Promise<string> {
  return db().transaction(async (tx) => {
    let chart = await readChart(tx);
    const account = moneyLedger(chart, e.account, "account").id;
    const named = MOVE_NAMED[e.move];
    const other = named ? await headLedger(tx, chart, e.head, named, by) : system(chart, e.move === "owner_in" ? "capital" : "drawings");
    if (named) chart = await readChart(tx);
    const into = MONEY_COMES_IN.includes(e.move);
    const signed = into ? e.amountPaise : -e.amountPaise;
    const narration = e.note || [MONEY_MOVE_LABELS[e.move], named ? e.head : ""].filter(Boolean).join(": ");
    return postVoucher(tx, chart, { type: into ? "receipt" : "payment", date: e.date, narration, lines: [line(account, signed), line(other, -signed)], source: "money" }, by);
  });
}

async function deposit(e: Of<"deposit">, by: By): Promise<string> {
  return db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const { methodLedgers } = await readBooks(chart, tx);
    const bank = moneyLedger(chart, e.bank ?? methodLedgers.bank, "bank");
    const cash = moneyLedger(chart, methodLedgers.cash, "bank");
    if (bank.money !== "bank" || bank.id === cash.id) throw invalid("Choose a bank account", { bank: "Choose a bank account" });
    const toBank = e.direction === "to_bank";
    const signed = toBank ? e.amountPaise : -e.amountPaise;
    const narration = toBank ? "Cash taken to the bank" : "Cash taken from the bank";
    return postVoucher(tx, chart, { type: "contra", date: e.date, narration, lines: [line(bank.id, signed), line(cash.id, -signed)], source: "deposit" }, by);
  });
}

async function payout(e: Of<"payout">, by: By): Promise<string> {
  const book = await readBook(e.date);
  const name = PLATFORM_LABELS[e.platform];
  const owed = balancesOf(book).get(ledgerKey(system(book.chart, e.platform))) ?? 0;
  if (owed <= 0) throw invalid(`${name} owes nothing as on ${formatDay(e.date)}`, { date: "Nothing owed" });
  const total = e.receivedPaise + e.tdsPaise + e.tcsPaise + e.otherPaise;
  // Commission is an estimate until the platform settles, so a little more than the books expect is normal.
  const excess = Math.max(0, total - owed);
  if (excess > owed / 4) throw invalid(`${name} owes ${formatMoney(owed)} in the books. Check the figures, and that every ${name} order has been billed.`, { receivedPaise: "Much more than is owed" });

  return db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const into = moneyLedger(chart, e.into, "into").id;
    const lines = [
      line(into, e.receivedPaise),
      line(system(chart, "tds_receivable"), e.tdsPaise),
      line(system(chart, "tcs_receivable"), e.tcsPaise),
      line(system(chart, "platform_charges"), e.otherPaise),
      line(system(chart, e.platform), -(total - excess)),
      line(system(chart, `${e.platform}_commission`), -excess),
    ];
    return postVoucher(tx, chart, { type: e.receivedPaise ? "receipt" : "journal", date: e.date, narration: `${name} payout`, reference: e.reference, lines, source: "payout" }, by);
  });
}

/* ---------------------------------------------------------------- GST */

const HEAD_KEYS = ["cgst", "sgst", "igst"] as const;
const lastDayOf = (period: string) => addDays(`${addDays(`${period}-28`, 7).slice(0, 7)}-01`, -1);
const lastMonth = (today: string) => addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);

/**
 * What is to be paid for everything up to the end of a month: tax charged less input credit, both less what earlier
 * payments have already dealt with. `book` must run up to today, so that those payments are in it.
 */
async function gstDue(book: Book, period: string): Promise<GstDue> {
  const upTo = lastDayOf(period);
  const payments = await db()
    .select({ id: vouchers.id, period: vouchers.period })
    .from(vouchers)
    .where(and(eq(vouchers.source, "gst"), isNull(vouchers.cancelledAt)));
  const every = new Set(payments.map((p) => p.id));
  const counted = new Set(payments.filter((p) => p.period! <= period).map((p) => p.id));
  const balance = (code: string) => {
    const key = ledgerKey(system(book.chart, code));
    let total = book.openings.get(key) ?? 0;
    for (const e of book.entries) {
      if (e.voucherId && every.has(e.voucherId) ? !counted.has(e.voucherId) : e.date > upTo) continue;
      for (const l of e.lines) if (l.account === key) total += l.paise;
    }
    return total;
  };
  const owed = Object.fromEntries(HEAD_KEYS.map((h) => [h, Math.max(0, -balance(`${h}_out`))])) as unknown as TaxHeads;
  const credit = Object.fromEntries(HEAD_KEYS.map((h) => [h, Math.max(0, balance(`${h}_in`))])) as unknown as TaxHeads;
  const { used, cash } = gstSetOff(owed, credit);
  return { period, upTo, paid: payments.some((p) => p.period! >= period), owed, credit, used, cash, cashPaise: taxTotal(cash), creditLeftPaise: taxTotal(credit) - taxTotal(used) };
}

/** For a month other than the last one. */
export async function gstFor(period: string): Promise<GstDue> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || lastDayOf(period) >= todayIso()) throw invalid("Choose a month that has ended", { period: "Choose a month that has ended" });
  return gstDue(await readBook(todayIso()), period);
}

async function payGst(e: Of<"gst">, by: By): Promise<string> {
  const due = await gstFor(e.period);
  const month = monthName(e.period);
  if (due.paid) throw conflict(`GST up to ${month} has already been entered. Cancel that entry to enter it again.`);
  if (!taxTotal(due.owed)) throw conflict(`No GST is due up to ${month}`);
  if (e.date <= due.upTo) throw invalid(`GST for ${month} is paid after the month ends`, { date: "After the month ends" });

  return db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const from = moneyLedger(chart, e.from, "from").id;
    const lines = [
      ...HEAD_KEYS.map((h) => line(system(chart, `${h}_out`), due.owed[h])),
      ...HEAD_KEYS.map((h) => line(system(chart, `${h}_in`), -due.used[h])),
      line(from, -e.paidPaise),
      // Rounding, a late fee or interest: whatever was paid over or under what the books work out.
      line(system(chart, "gst_adjustments"), e.paidPaise - due.cashPaise),
    ];
    const narration = e.paidPaise ? `GST up to ${month}` : `GST up to ${month}, met by input credit`;
    return postVoucher(tx, chart, { type: e.paidPaise ? "payment" : "journal", date: e.date, narration, reference: e.reference, lines, source: "gst", period: e.period }, by);
  });
}

/* ---------------------------------------------------------------- balances the books started with */

/** What is still open of each customer's and supplier's opening balance, after what has been entered against them. */
async function oldDues(): Promise<{ kind: "customer" | "supplier"; id: string; amountPaise: number }[]> {
  const openings = (await db().select().from(openingBalances).where(inArray(openingBalances.kind, ["customer", "supplier"]))).filter((o) => o.amountPaise !== 0);
  if (!openings.length) return [];
  const entered = await db()
    .select({ kind: voucherLines.kind, id: voucherLines.partyId, paise: voucherLines.amountPaise })
    .from(voucherLines)
    .innerJoin(vouchers, eq(vouchers.id, voucherLines.voucherId))
    .where(and(isNull(vouchers.cancelledAt), inArray(voucherLines.partyId, openings.map((o) => o.partyId))));
  return openings.flatMap((o) => {
    const left = entered.filter((l) => l.kind === o.kind && l.id === o.partyId).reduce((sum, l) => sum + l.paise, o.amountPaise);
    return Math.sign(left) === Math.sign(o.amountPaise) ? [{ kind: o.kind as "customer" | "supplier", id: o.partyId, amountPaise: left }] : [];
  });
}

async function dues(e: Of<"dues">, by: By): Promise<string> {
  const open = (await oldDues()).find((d) => d.kind === e.kind && d.id === e.id);
  if (!open) throw conflict("Nothing is left of their old balance");
  if (e.amountPaise > Math.abs(open.amountPaise)) throw invalid(`Only ${formatMoney(Math.abs(open.amountPaise))} is left of the old balance`, { amountPaise: "More than is left" });
  return db().transaction(async (tx) => {
    const chart = await readChart(tx);
    const account = moneyLedger(chart, e.account, "account").id;
    // They owe the shop: money comes in. The shop owes them: money goes out.
    const signed = open.amountPaise > 0 ? e.amountPaise : -e.amountPaise;
    const narration = open.amountPaise > 0 ? "Old balance received" : "Old balance paid";
    return postVoucher(tx, chart, { type: signed > 0 ? "receipt" : "payment", date: e.date, narration, reference: e.reference, lines: [line(account, signed), line(e.id, -signed, e.kind)], source: "dues" }, by);
  });
}

/* ---------------------------------------------------------------- one door for all of them */

/** Does what was said. The voucher written is handed back; a supplier's money back is a purchase record, not a voucher. */
export async function enter(input: Input, by: By & { id: string }): Promise<{ voucher: Voucher | null }> {
  const id = await inTurn(async () => {
    switch (input.entry) {
      case "expense":
        return expense(input, by);
      case "money":
        return money(input, by);
      case "deposit":
        return deposit(input, by);
      case "payout":
        return payout(input, by);
      case "gst":
        return payGst(input, by);
      case "dues":
        return dues(input, by);
      case "supplier_refund":
        await db().transaction((tx) => moneyBackFromSupplier(tx, input, { method: input.method, amountPaise: input.amountPaise, reference: input.reference, paidOn: input.date }, by));
        purchasesChanged();
        return null;
    }
  });
  changed("accounts");
  return { voucher: id ? await getVoucher(id) : null };
}

/* ---------------------------------------------------------------- repeating expenses */

const daysIn = (month: string) => Number(lastDayOf(month).slice(8));
const dayOf = (month: string, day: number) => `${month}-${String(Math.min(day, daysIn(month))).padStart(2, "0")}`;
const monthAfter = (date: string) => addDays(`${date.slice(0, 7)}-28`, 7).slice(0, 7);

/** The first time it is due from today on: nothing earlier is booked behind anyone's back. */
function firstDue(today: string, day: number): string {
  const thisMonth = dayOf(today.slice(0, 7), day);
  return thisMonth >= today ? thisMonth : dayOf(monthAfter(today), day);
}

type RepeatRow = typeof repeatExpenses.$inferSelect;

function toRepeat(r: RepeatRow, chart: Chart): RepeatExpense {
  return {
    id: r.id,
    head: chart.ledgers.get(r.ledgerId)?.name ?? "",
    amountPaise: r.amountPaise,
    paidFromId: r.fromLedgerId,
    paidFrom: chart.ledgers.get(r.fromLedgerId)?.name ?? "",
    day: r.dayOfMonth,
    nextDate: r.nextDate,
    note: r.note,
    isActive: r.isActive,
  };
}

async function listRepeats(chart: Chart): Promise<RepeatExpense[]> {
  const rows = await db().select().from(repeatExpenses).where(eq(repeatExpenses.isActive, true)).orderBy(asc(repeatExpenses.nextDate), asc(repeatExpenses.createdAt));
  return rows.map((r) => toRepeat(r, chart));
}

export async function saveRepeat(repeatId: string | null, input: z.output<typeof repeatSchema>, by: By & { id: string }): Promise<{ id: string }> {
  const id = await inTurn(() =>
    db().transaction(async (tx) => {
      const chart = await readChart(tx);
      const from = moneyLedger(chart, input.paidFrom, "paidFrom");
      const [before] = repeatId ? await tx.select().from(repeatExpenses).where(eq(repeatExpenses.id, repeatId)).for("update") : [];
      if (repeatId && !before?.isActive) throw notFound("That repeating expense");
      const head = await headLedger(tx, chart, input.head, "expense", by);

      let nextDate = before && before.dayOfMonth === input.day ? before.nextDate : firstDue(todayIso(), input.day);
      // A month that has had its turn does not get another because the day was changed.
      if (before) {
        const booked = new Set((await tx.select({ period: vouchers.period }).from(vouchers).where(eq(vouchers.repeatId, before.id))).map((v) => v.period));
        while (booked.has(nextDate.slice(0, 7))) nextDate = dayOf(monthAfter(nextDate), input.day);
      }
      const set = { ledgerId: head, fromLedgerId: from.id, amountPaise: input.amountPaise, note: input.note, dayOfMonth: input.day, nextDate };
      const [row] = before
        ? await tx.update(repeatExpenses).set(set).where(eq(repeatExpenses.id, before.id)).returning({ id: repeatExpenses.id })
        : await tx.insert(repeatExpenses).values({ ...set, createdBy: by.name, createdByUserId: by.id }).returning({ id: repeatExpenses.id });
      await audit(tx, by, {
        module: "books",
        recordId: row!.id,
        label: input.head,
        action: before ? "Repeating expense changed" : "Repeating expense set up",
        changes: [
          { field: "Amount", from: before ? formatMoney(before.amountPaise) : "", to: formatMoney(input.amountPaise) },
          { field: "Day of the month", from: before ? String(before.dayOfMonth) : "", to: String(input.day) },
        ],
      });
      return row!.id;
    }),
  );
  // Due today: it is booked while the person is looking.
  await bookRepeats(new Date(), id);
  changed("accounts");
  return { id };
}

export async function stopRepeat(repeatId: string, by: By): Promise<{ id: string }> {
  await inTurn(() =>
    db().transaction(async (tx) => {
      const [row] = await tx.update(repeatExpenses).set({ isActive: false }).where(and(eq(repeatExpenses.id, repeatId), eq(repeatExpenses.isActive, true))).returning();
      if (!row) throw notFound("That repeating expense");
      const chart = await readChart(tx);
      await audit(tx, by, { module: "books", recordId: row.id, label: chart.ledgers.get(row.ledgerId)?.name ?? "", action: "Repeating expense stopped" });
    }),
  );
  changed("accounts");
  return { id: repeatId };
}

/**
 * Books every repeating expense that has fallen due, each dated its own day, and tells whoever set it up. The next date
 * moves on in the same transaction, so a restart, a second run or a missed week neither skips one nor books it twice.
 */
export function bookRepeats(now: Date = new Date(), only?: string): Promise<number> {
  return inTurn(async () => {
    const today = todayIso(now);
    const due = await db()
      .select({ id: repeatExpenses.id })
      .from(repeatExpenses)
      .where(and(eq(repeatExpenses.isActive, true), lte(repeatExpenses.nextDate, today), only ? eq(repeatExpenses.id, only) : undefined));

    let count = 0;
    for (const { id } of due) {
      try {
        const booked = await db().transaction(async (tx) => {
          const [row] = await tx.select().from(repeatExpenses).where(eq(repeatExpenses.id, id)).for("update");
          if (!row?.isActive) return null;
          const chart = await readChart(tx);
          const { startsOn } = await readBooks(chart, tx);
          const repeat = toRepeat(row, chart);
          const done: string[] = [];
          let next = row.nextDate;
          for (; next <= today; next = dayOf(monthAfter(next), row.dayOfMonth)) {
            const period = next.slice(0, 7);
            const [had] = await tx.select({ id: vouchers.id }).from(vouchers).where(and(eq(vouchers.repeatId, row.id), eq(vouchers.period, period)));
            if (had || next < startsOn) continue;
            const lines = [line(row.ledgerId, row.amountPaise), line(row.fromLedgerId, -row.amountPaise)];
            await postVoucher(tx, chart, { type: "payment", date: next, narration: row.note || repeat.head, lines, source: "repeat", period, repeatId: row.id }, { name: row.createdBy, id: row.createdByUserId });
            done.push(next);
          }
          await tx.update(repeatExpenses).set({ nextDate: next }).where(eq(repeatExpenses.id, row.id));
          return { repeat, done, userId: row.createdByUserId };
        });
        if (!booked?.done.length) continue;
        count += booked.done.length;
        changed("accounts");
        const { repeat, done, userId } = booked;
        const event = {
          title: `${repeat.head} booked`,
          body: `${formatMoney(repeat.amountPaise)} from ${repeat.paidFrom}, dated ${done.map(formatDay).join(", ")}. Cancel it in Accounts if it was not paid.`,
          path: "/accounts",
          brief: true,
        };
        if (userId) noticeUser(userId, event, ["accounts"]);
        else notice(["accounts"], event);
      } catch (err) {
        // One that cannot be booked (its ledger switched off, say) must not hold up the rest.
        console.error("A repeating expense could not be booked", err instanceof Error ? err.message : err);
        notice(["accounts"], { title: "A repeating expense could not be booked", body: err instanceof Error ? err.message : "Open Accounts to see it.", path: "/accounts" });
      }
    }
    return count;
  });
}

/* ---------------------------------------------------------------- what the everyday screen is filled in from */

export async function quickBooks(): Promise<QuickBooks> {
  const today = todayIso();
  const book = await readBook(today);
  const balances = balancesOf(book);
  const all = [...book.chart.ledgers.values()];
  const active = all.filter((l) => l.isActive);
  const heads = (sections: string[]) => active.filter((l) => sections.includes(l.section) && !l.automatic).map((l) => l.name);

  const [old, supplierHeld, cancelled, repeats, recent, gst] = await Promise.all([
    oldDues(),
    supplierCredits(),
    db()
      .select({ id: orders.id, orderNo: orders.orderNo, name: orders.customerName, paidPaise: orders.paidPaise })
      .from(orders)
      .where(and(eq(orders.status, "cancelled"), eq(orders.channel, "order"))),
    listRepeats(book.chart),
    recentEntries(30),
    gstDue(book, lastMonth(today)),
  ]);
  const names = await namesOf(old, book.chart);

  return {
    today,
    startsOn: book.records.startsOn,
    // Cash still with a delivery person is not somewhere to pay from: it arrives by being handed in.
    money: active.filter((l) => l.money && l.code !== "delivery_cash").map((l) => ({ id: l.id, name: l.name, money: l.money!, balancePaise: balances.get(ledgerKey(l.id)) ?? 0 })),
    cashId: book.records.methodLedgers.cash,
    bankId: book.records.methodLedgers.bank,
    heads: { expense: heads(["direct_expenses", "indirect_expenses"]), asset: heads(["fixed_assets"]), income: heads(["other_income"]), loan: heads(["loans"]), advance: heads(["current_assets"]) },
    platforms: PLATFORMS.map((platform) => ({ platform, owedPaise: balances.get(ledgerKey(system(book.chart, platform))) ?? 0 })),
    gst,
    oldDues: old.map((o) => ({ ...o, name: nameIn(names, o).name })),
    supplierCredits: supplierHeld,
    customerRefunds: cancelled.filter((o) => o.paidPaise > 0).map((o) => ({ orderRef: encryptId(o.id), orderNo: o.orderNo, name: o.name, amountPaise: o.paidPaise })),
    repeats,
    recent,
  };
}
