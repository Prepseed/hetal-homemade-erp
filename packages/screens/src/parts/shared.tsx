/** Small pieces several screens show the same way. */
import { AlertTriangle, ChevronLeft, ChevronRight } from "lucide-react";
import { DELIVERY_STATUS_LABELS, addDays, formatDay, formatMoney, relativeDay, todayIso, type DeliveryStatus, type OrderStatus, type OrderSummary } from "@hetal/core";
import { Button, IconButton, Notice, PageHeader, Picker, Skeleton, StatusBadge, cn, type StatusTone } from "@hetal/ui";

const STATUS: Record<OrderStatus, [string, StatusTone]> = {
  draft: ["Draft", "neutral"],
  on_hold: ["On hold", "warning"],
  awaiting_approval: ["Needs approval", "warning"],
  confirmed: ["Confirmed", "success"],
  cancelled: ["Cancelled", "error"],
};

export function OrderBadge({ order }: { order: Pick<OrderSummary, "status"> }) {
  const [label, tone] = STATUS[order.status];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

export function Flags({ order }: { order: OrderSummary }) {
  return (
    <>
      {order.needsReprint ? <StatusBadge tone="error">Reprint</StatusBadge> : null}
      {order.needsApproval && order.status === "confirmed" ? <StatusBadge tone="warning">Late change</StatusBadge> : null}
      {order.stages.check === "failed" ? <StatusBadge tone="error">Check failed</StatusBadge> : null}
      {order.priceDiffers ? <StatusBadge tone="warning">Price differs</StatusBadge> : null}
    </>
  );
}

const DELIVERY_TONE: Record<DeliveryStatus, StatusTone> = { unassigned: "neutral", assigned: "info", out: "active", delivered: "success", failed: "error" };

export function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  return <StatusBadge tone={DELIVERY_TONE[status]}>{DELIVERY_STATUS_LABELS[status]}</StatusBadge>;
}

/** What still has to be taken at the door, or 0 when this is not a "collect on delivery" order. */
export const dueAtDoor = (order: Pick<OrderSummary, "collectOnDelivery" | "status" | "totalPaise" | "paidPaise">) =>
  order.collectOnDelivery && order.status !== "cancelled" ? Math.max(0, order.totalPaise - order.paidPaise) : 0;

/** Where a delivery stands: its status, who has it and what they collect. Nothing for a pickup. */
export function DeliveryNote({ order }: { order: OrderSummary }) {
  if (order.fulfilment !== "delivery") return null;
  const due = dueAtDoor(order);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <DeliveryBadge status={order.deliveryStatus ?? "unassigned"} />
      {order.deliveryPerson ? <span className="text-xs text-slate-600">{order.deliveryPerson}</span> : null}
      {due ? <span className="text-xs font-semibold whitespace-nowrap text-status-warning-fg">Collect {formatMoney(due)}</span> : null}
    </span>
  );
}

/** Packing → final check → payment → invoice → handover, as five small cells: what is outstanding, at a glance. */
export function StageStrip({ order }: { order: OrderSummary }) {
  const s = order.stages;
  const cells: [string, "done" | "part" | "bad" | "open", string][] = [
    ["Pack", s.packing === "done" ? "done" : "open", s.packing === "done" ? "Packed" : "Not packed"],
    ["Check", s.check === "passed" ? "done" : s.check === "failed" ? "bad" : "open", `Final check ${s.check}`],
    ["Paid", s.payment === "paid" ? "done" : s.payment === "partial" ? "part" : "open", s.payment],
    ["Bill", s.invoice === "done" ? "done" : "open", s.invoice === "done" ? "Invoiced" : "No invoice"],
    ["Out", s.handover !== "pending" ? "done" : "open", s.handover],
  ];
  const look = { done: "bg-status-success-bg text-status-success-fg", part: "bg-status-warning-bg text-status-warning-fg", bad: "bg-status-error-bg text-status-error-fg", open: "bg-slate-100 text-slate-500" };
  return (
    <span className="inline-flex gap-px overflow-hidden rounded-md text-[11px] font-medium" aria-label={cells.map((c) => c[2]).join(", ")}>
      {cells.map(([label, state, title]) => (
        <span key={label} title={title} className={cn("w-11 py-1 text-center whitespace-nowrap", look[state])}>
          {state === "done" ? "✓ " : state === "bad" ? "✕ " : ""}
          {label}
        </span>
      ))}
    </span>
  );
}

export function DayPicker({ date, onChange }: { date: string; onChange: (date: string) => void }) {
  const today = todayIso();
  const quick: [string, string][] = [
    ["Today", today],
    ["Tomorrow", addDays(today, 1)],
  ];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">
      <div className="flex min-w-0 items-center gap-1 max-sm:w-full">
        <IconButton icon={<ChevronLeft size={18} />} label="Previous day" variant="ghost" onClick={() => onChange(addDays(date, -1))} />
        <Picker aria-label="Date" className="min-w-0 flex-1 sm:w-44 sm:flex-none" clearable={false} value={date} onChange={(next) => next && onChange(next)} />
        <IconButton icon={<ChevronRight size={18} />} label="Next day" variant="ghost" onClick={() => onChange(addDays(date, 1))} />
      </div>
      <div className="inline-flex gap-0.5 rounded-control bg-slate-200/60 p-0.5">
        {quick.map(([label, day]) => (
          <Button key={label} size="sm" variant={date === day ? "secondary" : "ghost"} className={date === day ? undefined : "border border-transparent"} onClick={() => onChange(day)}>
            {label}
          </Button>
        ))}
      </div>
      <span className="ml-1 hidden text-sm font-semibold 2xl:inline">
        {relativeDay(date)}
        {relativeDay(date) !== formatDay(date) ? <span className="font-normal text-slate-500"> · {formatDay(date)}</span> : null}
      </span>
    </div>
  );
}

/** The shape of a list that is coming: a toolbar line and a few rows. */
export function Loading() {
  return (
    <div className="space-y-3" aria-busy="true">
      <Skeleton className="h-9 w-56 rounded-control" />
      <div className="panel overflow-hidden">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex items-center gap-6 border-b border-border px-3 py-2.5 last:border-0">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="ml-auto h-3.5 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Notice
      tone="error"
      action={
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {message}
    </Notice>
  );
}

export function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs font-medium text-status-warning-fg">
      <AlertTriangle size={14} className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * Every screen: its heading, then its blocks, which arrive one after another. On a phone the heading's buttons take a row
 * of their own and share its width, and long titles break instead of pushing the page sideways.
 */
export function Page({ title, actions, description, children, wide }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn("mx-auto w-full min-w-0 px-3 py-3 sm:px-4 lg:py-3", wide ? "max-w-[120rem]" : "max-w-page")}>
      <PageHeader className="rise-in break-words max-sm:[&>div>div+div]:w-full max-sm:[&>div>div+div>button]:flex-1" title={title} description={description} actions={actions} />
      <div className="stagger min-w-0">{children}</div>
    </div>
  );
}
