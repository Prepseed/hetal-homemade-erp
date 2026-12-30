/** Small pieces the purchase screens share: typed quantities, the status badge and the table of purchases. */
import type { CSSProperties } from "react";
import {
  DISPLAY_UNIT,
  PURCHASE_STATUS_LABELS,
  formatMoney,
  formatDay,
  fromBase,
  toBase,
  todayIso,
  type PurchaseRow,
  type PurchaseStatus,
  type UnitKind,
} from "@hetal/core";
import { Button, Input, StatusBadge, cn, keyLabel, type StatusTone } from "@hetal/ui";
import { useApp } from "../context";
import { longDate, shortDate } from "./period";

const TONES: Record<PurchaseStatus, StatusTone> = { draft: "neutral", ordered: "info", part_received: "warning", received: "success", cancelled: "error" };

export function PurchaseBadge({ status }: { status: PurchaseStatus }) {
  return <StatusBadge tone={TONES[status]}>{PURCHASE_STATUS_LABELS[status]}</StatusBadge>;
}

/** A button's shortcut, written after its name. A touch screen has no keyboard, so it is left out there. */
export function KeyHint({ keys }: { keys: string }) {
  return <span className="pointer-coarse:hidden">({keyLabel(keys)})</span>;
}

/** Still to come, though the day it was expected has passed. */
export const isLate = (p: Pick<PurchaseRow, "status" | "expectedDate">) => (p.status === "ordered" || p.status === "part_received") && Boolean(p.expectedDate) && p.expectedDate! < todayIso();

/** A stored quantity as it is typed: grams as kg, ml as litres. */
export const qtyText = (qty: number, unit: UnitKind): string => (qty ? String(fromBase(qty, unit)) : "");

const SUFFIXES: Record<UnitKind, RegExp> = { weight: /^(kg|g|gm|gms)$/i, volume: /^(l|ltr|ml)$/i, count: /^(pc|pcs|nos)$/i };

/** "2", "1.5 kg" or "500g" in base units; 0 for anything that cannot be read. */
export function parseQty(text: string, unit: UnitKind): number {
  const match = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*([a-z]*)\.?\s*$/i.exec(text.replace(/,/g, ""));
  if (!match) return 0;
  const value = Number(match[1]);
  const suffix = match[2] ?? "";
  if (suffix && !SUFFIXES[unit].test(suffix)) return 0;
  return /^(g|gm|gms|ml)$/i.test(suffix) ? Math.round(value) : toBase(value, unit);
}

export const rupeeText = (paise: number): string => (paise ? String(paise / 100) : "");

export function QtyInput({ unit, value, onChange, label, id, invalid, autoFocus }: { unit: UnitKind | null; value: string; onChange: (value: string) => void; label: string; id?: string; invalid?: boolean; autoFocus?: boolean }) {
  return (
    <span className="relative block">
      <Input
        id={id}
        autoFocus={autoFocus}
        aria-label={label}
        inputMode="decimal"
        className="pr-9 text-right tabular-nums"
        invalid={invalid}
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(e.target.value)}
      />
      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-slate-500">
        {unit ? DISPLAY_UNIT[unit] : ""}
      </span>
    </span>
  );
}

const enter = (i: number) => (i < 12 ? ({ "--i": Math.min(i, 6) } as CSSProperties) : undefined);

/** Purchases as a full table. A row opens the purchase. */
export function PurchaseTable({ rows, withSupplier = true }: { rows: PurchaseRow[]; withSupplier?: boolean }) {
  const { nav } = useApp();
  const sum = (of: (r: PurchaseRow) => number) => rows.filter((r) => r.status !== "cancelled" && r.status !== "draft").reduce((total, r) => total + of(r), 0);
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Purchase</th>
            <th className="max-sm:hidden">Date</th>
            {withSupplier ? <th>Supplier</th> : null}
            <th className={cn(withSupplier && "max-sm:hidden")}>Items</th>
            <th className="max-sm:hidden">Status</th>
            <th className="max-lg:hidden">Expected</th>
            <th className="text-right">Total</th>
            <th className="text-right max-md:hidden">Paid</th>
            <th className="text-right">Owed</th>
            <th className="max-xl:hidden">Supplier's bill</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id} className={cn("cursor-pointer", i < 12 && "row-enter")} style={enter(i)} onClick={() => nav.push(`/purchases/${r.ref}`)}>
              <td className="whitespace-nowrap">
                <button type="button" className="font-semibold">
                  {r.purchaseNo}
                </button>
                {/* A phone has no room for these as columns, so they sit under the number. */}
                <span className="block sm:hidden">
                  <span className="block text-xs text-slate-500">{shortDate(r.orderDate)}</span>
                  <PurchaseBadge status={r.status} />
                </span>
              </td>
              <td className="whitespace-nowrap max-sm:hidden" title={formatDay(r.orderDate)}>
                {shortDate(r.orderDate)}
              </td>
              {withSupplier ? (
                <td className="sm:min-w-32">
                  {r.supplierName || <span className="text-slate-500">Cash buy</span>}
                  <span className="line-clamp-2 text-xs text-slate-500 sm:hidden">{r.summary}</span>
                </td>
              ) : null}
              <td className={cn("text-slate-600 sm:min-w-48", withSupplier && "max-sm:hidden")}>
                <span className="line-clamp-2" title={r.itemNames}>
                  {r.summary}
                </span>
              </td>
              <td className="max-sm:hidden">
                <PurchaseBadge status={r.status} />
              </td>
              <td className={cn("whitespace-nowrap max-lg:hidden", isLate(r) && "font-semibold text-status-error-fg")}>
                {r.expectedDate && r.status !== "received" ? `${isLate(r) ? "Late: " : ""}${shortDate(r.expectedDate)}` : <span className="text-slate-400">—</span>}
              </td>
              <td className={cn("text-right whitespace-nowrap tabular-nums", r.status === "cancelled" && "text-slate-400 line-through")}>{formatMoney(r.totalPaise)}</td>
              <td className="text-right whitespace-nowrap text-slate-500 tabular-nums max-md:hidden">{r.paidPaise ? formatMoney(r.paidPaise) : "—"}</td>
              <td className={cn("text-right whitespace-nowrap tabular-nums", r.duePaise > 0 ? "font-semibold text-status-warning-fg" : "text-slate-400")}>{r.duePaise > 0 ? formatMoney(r.duePaise) : "—"}</td>
              <td className="max-w-40 max-xl:hidden">
                <span className="block truncate text-slate-600" title={r.billNo}>
                  {r.billNo || "—"}
                </span>
                {r.billDate ? <span className="block text-xs text-slate-500">{longDate(r.billDate)}</span> : null}
              </td>
              <td className="text-right">
                {r.status === "ordered" || r.status === "part_received" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={(e) => {
                      e.stopPropagation();
                      nav.push(`/purchases/${r.ref}?receive=1`);
                    }}
                  >
                    Receive
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border font-semibold">
            <td colSpan={withSupplier ? 6 : 5} className="px-3 py-2 max-lg:hidden">
              {rows.length} {rows.length === 1 ? "purchase" : "purchases"}
            </td>
            <td colSpan={withSupplier ? 5 : 4} className="px-3 py-2 max-sm:hidden lg:hidden">
              {rows.length}
            </td>
            {/* On a phone only two columns come before the total. */}
            <td colSpan={2} className="px-3 py-2 sm:hidden">
              {rows.length}
            </td>
            <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums">{formatMoney(sum((r) => r.totalPaise))}</td>
            <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums max-md:hidden">{formatMoney(sum((r) => r.paidPaise))}</td>
            <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums">{formatMoney(sum((r) => r.duePaise))}</td>
            <td className="max-xl:hidden" />
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
