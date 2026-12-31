/** Suppliers: who is bought from, what is owed to each, and paying it off oldest purchase first. */
import {
  GST_STATES,
  formatMoney,
  gstinState,
  payableUpTo,
  receivedValue,
  type Supplier,
  type SupplierDetail,
  type SupplierPaymentInput,
  type SupplierRow,
  type supplierSchema,
  DEBIT_NOTE,
} from "@hetal/core";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import { encryptId } from "../crypto/idParam";
import { db, type Tx } from "../db/client";
import { purchases, supplierPayments, suppliers } from "../db/schema";
import { conflict, invalid, notFound } from "../http/errors";
import { audit, diff, historyOf, showYesNo, type By, type FieldSpec } from "./audit";
import { allPurchases, creditOf, onOrderOf, purchasesChanged, recordPayment, settle, toPaymentRow, toPurchaseRow, type PurchaseRecord } from "./purchasing";
import { isUniqueViolation } from "./util";

type SupplierRecord = typeof suppliers.$inferSelect;
type Input = z.output<typeof supplierSchema>;

export const toSupplier = (s: SupplierRecord): Supplier => ({
  id: s.id,
  ref: encryptId(s.id),
  name: s.name,
  contactName: s.contactName,
  phone: s.phone,
  email: s.email,
  address: s.address,
  gstin: s.gstin,
  stateCode: s.stateCode,
  notes: s.notes,
  isActive: s.isActive,
  createdAt: s.createdAt.toISOString(),
});

function toSupplierRow(s: SupplierRecord, theirs: PurchaseRecord[]): SupplierRow {
  // Drafts and cancelled ones are not business done.
  const real = theirs.filter((r) => r.status !== "draft" && r.status !== "cancelled");
  const sum = (of: (r: PurchaseRecord) => number) => real.reduce((total, r) => total + of(r), 0);
  const arrived = real.filter((r) => r.status === "received" || r.status === "part_received").map((r) => r.orderDate);
  const settled = settle(theirs);
  const credit = settled.credit.get(s.id);
  return {
    ...toSupplier(s),
    purchases: real.length,
    boughtPaise: sum((r) => receivedValue(r.lines)),
    owedPaise: sum((r) => settled.due.get(r.id) ?? 0),
    creditPaise: credit?.paise ?? 0,
    creditLeftPaise: credit?.leftPaise ?? 0,
    onOrderPaise: sum(onOrderOf),
    lastBoughtOn: arrived.sort().at(-1) ?? null,
  };
}

/** Everyone, by name (names are sealed, so they are put in order here). */
export async function listSuppliers(): Promise<SupplierRow[]> {
  const [rows, records] = await Promise.all([db().select().from(suppliers), allPurchases()]);
  return rows.map((s) => toSupplierRow(s, records.filter((r) => r.supplierId === s.id))).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getSupplier(id: string): Promise<SupplierDetail> {
  const [row] = await db().select().from(suppliers).where(eq(suppliers.id, id));
  if (!row) throw notFound("That supplier");
  const theirs = await db().select().from(purchases).where(eq(purchases.supplierId, id)).orderBy(desc(purchases.orderDate), desc(purchases.createdAt));
  const numbers = new Map(theirs.map((r) => [r.id, r.purchaseNo]));
  const [paid, history] = await Promise.all([
    theirs.length
      ? db()
          .select()
          .from(supplierPayments)
          .where(inArray(supplierPayments.purchaseId, [...numbers.keys()]))
          .orderBy(desc(supplierPayments.paidOn), desc(supplierPayments.createdAt))
      : Promise.resolve([]),
    historyOf("supplier", id),
  ]);
  const names = new Map([[row.id, row.name]]);
  const returned = new Map<string, number>();
  for (const p of paid) if (p.method === DEBIT_NOTE) returned.set(p.purchaseId, (returned.get(p.purchaseId) ?? 0) + p.amountPaise);
  return {
    ...toSupplierRow(row, theirs),
    list: theirs.map((r) => toPurchaseRow(r, names, settle(theirs), returned)),
    payments: paid.filter((p) => p.method !== DEBIT_NOTE).map((p) => toPaymentRow(p, numbers.get(p.purchaseId) ?? "")),
    history,
  };
}

/* ---------------------------------------------------------------- writing */

const FIELDS: Record<string, FieldSpec> = {
  name: { label: "Name" },
  contactName: { label: "Contact person" },
  phone: { label: "Phone" },
  email: { label: "E-mail" },
  address: { label: "Address" },
  gstin: { label: "GSTIN" },
  stateCode: { label: "State", show: (value) => GST_STATES[String(value)] ?? "" },
  notes: { label: "Notes" },
  isActive: { label: "In use", show: showYesNo },
};

export async function saveSupplier(input: Input, by: By, id?: string): Promise<SupplierRow> {
  // A GSTIN says which state it is registered in.
  const values = { ...input, stateCode: gstinState(input.gstin) || input.stateCode };
  try {
    const saved = await db().transaction(async (tx) => {
      const all = await tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers);
      // "Amul" and "amul" are one supplier.
      if (all.some((s) => s.id !== id && s.name.toLowerCase() === values.name.toLowerCase())) {
        throw invalid("A supplier with this name already exists", { name: "Already in the list" });
      }
      const [before] = id ? await tx.select().from(suppliers).where(eq(suppliers.id, id)).for("update") : [];
      if (id && !before) throw notFound("That supplier");
      const [after] = id ? await tx.update(suppliers).set(values).where(eq(suppliers.id, id)).returning() : await tx.insert(suppliers).values(values).returning();
      const changes = diff(before ?? null, after!, FIELDS);
      if (!before || changes.length) {
        const action = !before ? "Created" : before.isActive !== after!.isActive ? (after!.isActive ? "Switched on" : "Switched off") : "Details changed";
        await audit(tx, by, { module: "supplier", recordId: after!.id, label: after!.name, action, changes });
      }
      return after!;
    });
    purchasesChanged();
    const theirs = (await allPurchases()).filter((r) => r.supplierId === saved.id);
    return toSupplierRow(saved, theirs);
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("A supplier with this name already exists");
    throw err;
  }
}

/** One sum paid to a supplier, shared over what is owed to them, the oldest purchase first. */
export async function paySupplier(id: string, payment: Required<SupplierPaymentInput>, by: By): Promise<SupplierDetail> {
  await db().transaction(async (tx) => {
    const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
    if (!supplier) throw notFound("That supplier");
    // Locked in one order, so two payments at once cannot wait on each other.
    const rows = await tx.select().from(purchases).where(eq(purchases.supplierId, id)).orderBy(asc(purchases.orderDate), asc(purchases.createdAt), asc(purchases.id)).for("update");
    // What is owed after their credit: paying more than that would only build the credit up again.
    const settled = settle(rows);
    const netOf = (r: PurchaseRecord) => settled.due.get(r.id) ?? 0;
    const owing = rows.filter((r) => netOf(r) > 0);
    const total = owing.reduce((sum, r) => sum + netOf(r), 0);
    if (!total) throw conflict(`Nothing is owed to ${supplier.name}`);
    if (payment.amountPaise > payableUpTo(total)) throw invalid(`Only ${formatMoney(total)} is owed to ${supplier.name}`, { amountPaise: "More than is owed" });

    let left = payment.amountPaise;
    for (const [i, row] of owing.entries()) {
      // The last one takes the round-off.
      const part = i === owing.length - 1 ? left : Math.min(left, netOf(row));
      if (part <= 0) break;
      await recordPayment(tx, row, { ...payment, amountPaise: part }, by);
      left -= part;
    }
    await audit(tx, by, { module: "supplier", recordId: id, label: supplier.name, action: "Payment made", changes: [{ field: "Amount", from: "", to: formatMoney(payment.amountPaise) }] });
  });
  purchasesChanged();
  return getSupplier(id);
}

/** What suppliers still hold of the shop's money: goods went back after they had been paid for. */
export async function supplierCredits(): Promise<{ supplierId: string | null; purchaseId: string | null; name: string; amountPaise: number }[]> {
  const [records, firms] = await Promise.all([allPurchases(), db().select({ id: suppliers.id, name: suppliers.name }).from(suppliers)]);
  const settled = settle(records);
  return [
    ...firms.map((f) => ({ supplierId: f.id, purchaseId: null, name: f.name, amountPaise: settled.credit.get(f.id)?.leftPaise ?? 0 })),
    // A cash buy has no supplier: the money is held on the purchase itself.
    ...records.filter((r) => !r.supplierId).map((r) => ({ supplierId: null, purchaseId: r.id, name: r.purchaseNo, amountPaise: creditOf(r) })),
  ].filter((row) => row.amountPaise > 0);
}

/** A supplier gives money back: it comes off what was paid on the purchases it is held on, the newest first. */
export async function moneyBackFromSupplier(tx: Tx, from: { supplierId: string | null; purchaseId: string | null }, payment: Required<SupplierPaymentInput>, by: By): Promise<void> {
  const where = from.supplierId ? eq(purchases.supplierId, from.supplierId) : from.purchaseId ? and(eq(purchases.id, from.purchaseId), isNull(purchases.supplierId)) : null;
  const rows = where ? await tx.select().from(purchases).where(where).orderBy(asc(purchases.orderDate), asc(purchases.createdAt), asc(purchases.id)).for("update") : [];
  const held = from.supplierId ? (settle(rows).credit.get(from.supplierId)?.leftPaise ?? 0) : rows[0] ? creditOf(rows[0]) : 0;
  if (!held) throw conflict("They are not holding any money of the shop's");
  if (payment.amountPaise > held) throw invalid(`Only ${formatMoney(held)} is held by them`, { amountPaise: "More than is held" });

  let left = payment.amountPaise;
  for (const row of [...rows].reverse()) {
    const part = Math.min(left, creditOf(row));
    if (part <= 0) continue;
    await recordPayment(tx, row, { ...payment, amountPaise: -part }, by);
    left -= part;
    if (!left) return;
  }
}
