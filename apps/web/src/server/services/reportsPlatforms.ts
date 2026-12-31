/**
 * Sales through Swiggy and Zomato, bill by bill, with what each platform keeps and what it owes. Behind both the screen
 * and the Excel sheet; the contract is `@hetal/core/platform`. Money is sealed in the database, so it is added up here.
 */
import { PLATFORMS, type PlatformReport, type PlatformSaleRow, type PlatformTotal, type ReportQuery } from "@hetal/core";
import { and, between, eq, inArray } from "drizzle-orm";
import { encryptId } from "../crypto/idParam";
import { db } from "../db/client";
import { orders, salesReturns } from "../db/schema";

const sumOf = <T>(rows: readonly T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

/** Counter bills of the period (by the day billed) sold through a platform; cancelled ones are not sales. */
export async function platformReport(range: ReportQuery): Promise<PlatformReport> {
  const bills = await db()
    .select({ id: orders.id, orderNo: orders.orderNo, invoiceNo: orders.invoiceNo, date: orders.requiredDate, totalPaise: orders.totalPaise, extras: orders.extras })
    .from(orders)
    .where(and(eq(orders.channel, "pos"), eq(orders.status, "confirmed"), inArray(orders.source, [...PLATFORMS]), between(orders.requiredDate, range.from, range.to)));
  const notes = bills.length
    ? await db()
        .select({ orderId: salesReturns.orderId, totalPaise: salesReturns.totalPaise })
        .from(salesReturns)
        .where(
          inArray(
            salesReturns.orderId,
            bills.map((b) => b.id),
          ),
        )
    : [];

  const rows = bills
    .flatMap((b): PlatformSaleRow[] => {
      const sale = b.extras?.platform;
      if (!sale) return [];
      const returnedPaise = sumOf(
        notes.filter((n) => n.orderId === b.id),
        (n) => n.totalPaise,
      );
      return [
        {
          ref: encryptId(b.id),
          date: b.date,
          platform: sale.platform,
          orderId: sale.orderId,
          billNo: b.orderNo,
          invoiceNo: b.invoiceNo ?? "",
          amountPaise: b.totalPaise,
          parcelPaise: sale.parcelPaise,
          returnedPaise,
          commissionPct: sale.commissionPct,
          // As frozen on the bill, and as the books carry it: a credit note does not change it.
          commissionPaise: sale.commissionPaise,
          netPaise: b.totalPaise - returnedPaise - sale.commissionPaise,
        },
      ];
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.billNo.localeCompare(a.billNo));

  const totals: PlatformTotal[] = PLATFORMS.map((platform) => {
    const its = rows.filter((r) => r.platform === platform);
    return {
      platform,
      count: its.length,
      amountPaise: sumOf(its, (r) => r.amountPaise),
      parcelPaise: sumOf(its, (r) => r.parcelPaise),
      returnedPaise: sumOf(its, (r) => r.returnedPaise),
      commissionPaise: sumOf(its, (r) => r.commissionPaise),
      netPaise: sumOf(its, (r) => r.netPaise),
    };
  });
  return { from: range.from, to: range.to, rows, totals };
}
