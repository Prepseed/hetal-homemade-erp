/** The blocks of the order page: its items and totals, money, commitments, price check, delivery and history. */
import type { ReactNode } from "react";
import { Check, X } from "lucide-react";
import {
  GST_STATES,
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_METHOD_LABELS,
  PLATFORM_LABELS,
  TIME_ZONE,
  WALK_IN_PHONE,
  bookedListPrice,
  formatDateTime,
  formatDay,
  formatMoney,
  freeValue,
  hasOwnPrice,
  offerSavings,
  timeLabel,
  todayIso,
  type DeliveryStatus,
  type OrderDetail,
  type PaymentPromise,
  type PricedLine,
} from "@hetal/core";
import { Button, Card, CardHeader, Link, StatusBadge, cn } from "@hetal/ui";
import { PriceHistoryTable } from "./History";
import { CoverNote, type Cover } from "./LineEditor";
import { longDate } from "./period";
import { DeliveryBadge } from "./shared";

/** A heading, what it amounts to, at most one button, and the table under it. */
function Section({ title, hint, action, children }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {hint ? <p className="text-sm break-words text-slate-500">{hint}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="panel px-4 py-3 text-sm text-slate-500">{children}</p>;

/** A figure with the one it replaced struck through above it. */
function Price({ was, now }: { was: number; now: number }) {
  return (
    <>
      {was && was !== now ? <s className="block text-xs text-slate-500">{formatMoney(was)}</s> : null}
      {formatMoney(now)}
    </>
  );
}

const packing = (l: PricedLine) => [l.sleeve && "Sleeve", l.separateBag && "Separate bag", l.sticker && `Sticker: ${l.sticker}`].filter(Boolean).join(" · ");

function Sum({ label, value, strong, tone }: { label: ReactNode; value: ReactNode; strong?: boolean; tone?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3", strong && "text-lg font-bold")}>
      <dt className={cn(!strong && "text-slate-600")}>{label}</dt>
      <dd className={cn("tabular-nums", tone)}>{value}</dd>
    </div>
  );
}

export function ItemsTable({ order, cover }: { order: OrderDetail; cover?: ReadonlyMap<string, Cover> }) {
  const saved = offerSavings(order.lines);
  const free = freeValue(order.lines);
  const balance = order.totalPaise - order.paidPaise;
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Boxes</th>
            <th>Item</th>
            <th className="max-md:hidden">Packing</th>
            <th className="text-right max-sm:hidden">Rate</th>
            <th className="text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => {
            const list = bookedListPrice(l);
            const stock = cover?.get(l.id);
            return (
              <tr key={l.id} className="align-top">
                <td className="text-lg font-bold tabular-nums">{l.boxes}</td>
                <td className="break-words">
                  <span className="font-semibold">{l.title}</span>
                  {l.detail ? <span className="block text-xs text-slate-600">{l.detail}</span> : null}
                  {l.offerName ? (
                    <span className="block text-xs font-semibold text-status-success-fg">
                      Offer: {l.offerName}
                      {l.coupon ? ` (coupon ${l.coupon})` : ""}
                    </span>
                  ) : null}
                  {l.complimentary ? (
                    <span className="block">
                      <StatusBadge tone="warning">Complimentary</StatusBadge>
                    </span>
                  ) : null}
                  {hasOwnPrice(l) ? <span className="block text-xs font-semibold text-status-warning-fg">Own price{l.priceBy ? `, set by ${l.priceBy}` : ""}</span> : null}
                  {packing(l) ? <span className="block text-xs text-slate-500 md:hidden">{packing(l)}</span> : null}
                  <span className="block text-xs text-slate-500 sm:hidden">{formatMoney(l.unitPricePaise)} each</span>
                  {/* A special package is made to its note: it must not be missed. */}
                  {l.note ? <span className="mt-1 block rounded-lg bg-brand-50 px-2 py-1 text-sm break-words">{l.note}</span> : null}
                  {stock ? <CoverNote cover={stock} /> : null}
                </td>
                <td className="text-xs text-slate-600 max-md:hidden">{packing(l) || "—"}</td>
                <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">
                  <Price was={list} now={l.unitPricePaise} />
                </td>
                <td className="text-right whitespace-nowrap tabular-nums">
                  <Price was={list * l.boxes} now={l.unitPricePaise * l.boxes} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="border-t border-border px-4 py-3">
        <dl className="ml-auto max-w-sm space-y-1 text-sm">
          <Sum label="Items" value={formatMoney(order.itemsTotalPaise)} />
          {saved > 0 ? <p className="text-right text-xs font-semibold text-status-success-fg">after {formatMoney(saved)} off in offers</p> : null}
          {free ? (
            <p className="text-right text-xs font-semibold break-words text-status-warning-fg">
              {formatMoney(free)} complimentary, not charged{order.complimentaryReason ? `: ${order.complimentaryReason}` : ""}
            </p>
          ) : null}
          {order.discountPaise ? (
            <>
              <Sum label="Discount" value={`−${formatMoney(order.discountPaise)}`} tone="text-status-success-fg" />
              {order.discountReason ? <p className="text-right text-xs break-words text-slate-500">{order.discountReason}</p> : null}
            </>
          ) : null}
          {order.deliveryFeePaise ? <Sum label={order.extras?.platform ? "Parcel charge" : "Local delivery"} value={formatMoney(order.deliveryFeePaise)} /> : null}
          <div className="border-t border-border pt-1">
            <Sum strong label="Total" value={formatMoney(order.totalPaise)} />
          </div>
          {/* Money only: a credit note counts towards what is paid, but nothing came in for it. */}
          <Sum label="Paid" value={formatMoney(order.paidPaise - (order.returnedPaise ?? 0))} />
          {order.returnedPaise ? <Sum label="Returned (credit notes)" value={formatMoney(order.returnedPaise)} /> : null}
          {order.status !== "cancelled" ? (
            <Sum label={balance > 0 ? "Due" : "Balance"} value={balance > 0 ? formatMoney(balance) : "Paid in full"} tone={balance > 0 ? "font-semibold text-status-warning-fg" : "text-status-success-fg"} />
          ) : null}
        </dl>
      </div>
    </div>
  );
}

export function Payments({ order, action }: { order: OrderDetail; action?: ReactNode }) {
  const invoice = order.invoice ? `Invoice ${order.invoice.invoiceNo} · ` : "";
  // Credit notes count towards what is paid, but no money came in for them.
  const returned = order.returnedPaise ?? 0;
  const credited = returned ? ` · ${formatMoney(returned)} returned` : "";
  return (
    <Section title="Payments" hint={`${invoice}${formatMoney(order.paidPaise - returned)} of ${formatMoney(order.totalPaise)} received${credited}`} action={action}>
      {order.payments.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>When</th>
                <th className="text-right">Amount</th>
                <th>Method</th>
                <th className="max-lg:hidden">Reference</th>
                <th className="max-lg:hidden">Where</th>
                <th className="max-sm:hidden">Collected by</th>
                <th className="hidden 2xl:table-cell">Recorded by</th>
                <th>Handed in</th>
              </tr>
            </thead>
            <tbody>
              {order.payments.map((p) => {
                const collector = p.collectedBy || p.by;
                return (
                  <tr key={p.id} className="align-top">
                    <td className="text-xs">{formatDateTime(p.at)}</td>
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(p.amountPaise)}</td>
                    <td>
                      {PAYMENT_METHOD_LABELS[p.method]}
                      {p.amountPaise < 0 ? " (handed back)" : ""}
                      {p.reference ? <span className="block text-xs break-all text-slate-500 lg:hidden">{p.reference}</span> : null}
                      <span className="block text-xs text-slate-500 sm:hidden">{collector}</span>
                    </td>
                    <td className="break-all max-lg:hidden">{p.reference || "—"}</td>
                    <td className="max-lg:hidden">{PAYMENT_CHANNEL_LABELS[p.channel]}</td>
                    <td className="max-sm:hidden">{collector}</td>
                    <td className="hidden 2xl:table-cell">{p.by}</td>
                    <td>
                      {p.channel !== "delivery" ? (
                        <span className="text-xs text-slate-500">At the shop</span>
                      ) : p.handedInAt ? (
                        <span className="text-xs text-status-success-fg">{formatDateTime(p.handedInAt)}</span>
                      ) : (
                        <StatusBadge tone="warning">Not yet</StatusBadge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>No payment recorded yet.</Empty>
      )}
    </Section>
  );
}

const clock = () => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TIME_ZONE }).format(new Date());

/** "Due" and "overdue" are an open commitment read against now. */
function PromiseBadge({ promise }: { promise: PaymentPromise }) {
  if (promise.status === "kept") return <StatusBadge tone="success">Kept</StatusBadge>;
  if (promise.status === "cancelled") return <StatusBadge tone="neutral">Cancelled</StatusBadge>;
  const today = todayIso();
  if (promise.dueDate < today || (promise.dueDate === today && promise.dueTime && promise.dueTime < clock())) return <StatusBadge tone="error">Overdue</StatusBadge>;
  if (promise.dueDate === today) return <StatusBadge tone="warning">Due today</StatusBadge>;
  return <StatusBadge tone="info">Open</StatusBadge>;
}

export function Commitments({
  promises,
  action,
  canChange,
  onKept,
  onReschedule,
  onCancel,
}: {
  promises: PaymentPromise[];
  action?: ReactNode;
  canChange: (promise: PaymentPromise) => boolean;
  onKept: (promise: PaymentPromise) => void;
  onReschedule: (promise: PaymentPromise) => void;
  onCancel: (promise: PaymentPromise) => void;
}) {
  const desk = (p: PaymentPromise) => p.assignedName || "Billing desk";
  /** In their own column, or under the status on a phone where that column would be off the screen. */
  const actions = (p: PaymentPromise, className: string) =>
    p.status === "open" && canChange(p) ? (
      <span className={className}>
        <Button size="sm" variant="secondary" onClick={() => onKept(p)}>
          Kept
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onReschedule(p)}>
          New date
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onCancel(p)}>
          Cancel
        </Button>
      </span>
    ) : null;
  return (
    <Section title="Payment commitments" hint="What the customer promised to pay, and who is reminded." action={action}>
      {promises.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Due</th>
                <th className="text-right">Amount</th>
                <th className="max-sm:hidden">Reminds</th>
                <th className="max-lg:hidden">Note</th>
                <th>Status</th>
                <th className="hidden 2xl:table-cell">Made by</th>
                <th className="max-sm:hidden">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {promises.map((p) => (
                <tr key={p.id} className="align-top">
                  <td>
                    <span className="block sm:whitespace-nowrap">{longDate(p.dueDate)}</span>
                    {p.dueTime ? <span className="block text-xs text-slate-500">{timeLabel(p.dueTime)}</span> : null}
                    <span className="block text-xs text-slate-500 sm:hidden">{desk(p)}</span>
                  </td>
                  <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(p.amountPaise)}</td>
                  <td className="max-sm:hidden">{desk(p)}</td>
                  <td className="max-w-56 break-words text-slate-600 max-lg:hidden">{p.note || "—"}</td>
                  <td>
                    <PromiseBadge promise={p} />
                    {p.closedAt ? (
                      <span className="mt-0.5 block text-xs text-slate-500">
                        {formatDateTime(p.closedAt)}
                        {p.closedBy ? ` · ${p.closedBy}` : ""}
                      </span>
                    ) : null}
                    {actions(p, "mt-1 flex flex-col items-start gap-1 sm:hidden")}
                  </td>
                  <td className="hidden 2xl:table-cell">
                    <span className="block">{p.createdBy}</span>
                    <span className="block text-xs text-slate-500">{formatDateTime(p.createdAt)}</span>
                  </td>
                  <td className="max-sm:hidden">{actions(p, "flex flex-wrap justify-end gap-1")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>No commitment recorded.</Empty>
      )}
    </Section>
  );
}

export function PriceCheckSection({ order }: { order: OrderDetail }) {
  const checks = order.priceChecks;
  const moved = checks.filter((c) => c.differs).length;
  const history = [...new Map(checks.flatMap((c) => c.history).map((row) => [row.id, row])).values()].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Section title="Price check" hint={moved ? `${moved} of ${checks.length} items have a different list price today.` : "No booked price is out of step with today's list."}>
      <div className="table-card">
        <table className="table-quiet">
          <thead>
            <tr>
              <th>Item</th>
              <th className="text-right max-md:hidden">Boxes</th>
              <th className="text-right">Booked</th>
              <th className="text-right max-sm:hidden">List at booking</th>
              <th className="text-right">List now</th>
              <th className="max-sm:hidden">Check</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((c) => {
              const change = c.listNowPaise - c.listAtBookingPaise;
              const verdict = c.complimentary ? (
                <StatusBadge tone="neutral">Complimentary</StatusBadge>
              ) : c.ownPrice ? (
                <StatusBadge tone="info">Own price</StatusBadge>
              ) : c.differs ? (
                <StatusBadge tone="warning">
                  {change > 0 ? "Up" : "Down"} {formatMoney(Math.abs(change))}
                </StatusBadge>
              ) : (
                <StatusBadge tone="success">Same</StatusBadge>
              );
              return (
                <tr key={c.lineId} className="align-top">
                  <td className="break-words">
                    <span className="font-semibold">{c.title}</span>
                    {c.offerName ? <span className="block text-xs text-status-success-fg">Offer: {c.offerName}</span> : null}
                    <span className="block text-xs text-slate-500 sm:hidden">List at booking {formatMoney(c.listAtBookingPaise)}</span>
                  </td>
                  <td className="text-right tabular-nums max-md:hidden">{c.boxes}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(c.bookedPaise)}</td>
                  <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{formatMoney(c.listAtBookingPaise)}</td>
                  <td className={cn("text-right whitespace-nowrap tabular-nums", c.differs && "font-semibold text-status-warning-fg")}>
                    {formatMoney(c.listNowPaise)}
                    <span className="mt-1 flex justify-end sm:hidden">{verdict}</span>
                  </td>
                  <td className="max-sm:hidden">{verdict}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-xs text-slate-500">Prices are per box. “Booked” is what this order charges, after any offer.</p>
      <h3 className="mt-3 mb-2 text-sm font-semibold">Price history of these items</h3>
      <PriceHistoryTable rows={history} />
    </Section>
  );
}

const REACHED: Record<DeliveryStatus, number> = { unassigned: 0, assigned: 1, out: 2, delivered: 3, failed: 3 };

export function DeliveryPanel({ order, actions }: { order: OrderDetail; actions?: ReactNode }) {
  const d = order.delivery;
  const status = d?.status ?? order.deliveryStatus ?? "unassigned";
  const failed = status === "failed";
  const balance = Math.max(0, order.totalPaise - order.paidPaise);
  const steps: [string, string | null | undefined][] = [
    ["Assigned", null],
    ["Out for delivery", d?.dispatchedAt],
    [failed ? "Not delivered" : "Delivered", failed ? null : d?.deliveredAt],
  ];
  return (
    <Card>
      <CardHeader title="Delivery" action={<DeliveryBadge status={status} />} />
      <ol className="space-y-2 text-sm" aria-label="Delivery steps">
        {steps.map(([label, at], i) => {
          const done = REACHED[status] > i;
          const bad = failed && i === 2;
          return (
            <li key={label} className="flex items-center gap-2" aria-current={REACHED[status] === i + 1 ? "step" : undefined}>
              <span className={cn("grid size-5 shrink-0 place-content-center rounded-full text-[11px]", bad ? "bg-status-error-bg text-status-error-fg" : done ? "bg-status-success-bg text-status-success-fg" : "bg-slate-100 text-slate-400")}>
                {bad ? <X size={12} /> : done ? <Check size={12} /> : i + 1}
              </span>
              <span className={cn("min-w-0 flex-1", !done && "text-slate-400", REACHED[status] === i + 1 && "font-semibold")}>{label}</span>
              {at ? <span className="text-xs text-slate-500">{formatDateTime(at)}</span> : null}
            </li>
          );
        })}
      </ol>

      <div className="mt-3 border-t border-border pt-3 text-sm">
        {d?.person ? (
          <p className="break-words">
            <span className="font-semibold">{d.person}</span>
            {d.userId ? null : <span className="text-slate-500"> · outside agent</span>}
            {d.phone ? (
              <a href={`tel:${d.phone}`} className="block text-brand-700 tabular-nums underline">
                {d.phone}
              </a>
            ) : null}
          </p>
        ) : (
          <p className="text-slate-500">Nobody is assigned yet.</p>
        )}
        {order.status === "cancelled" ? null : d?.collectOnDelivery ? (
          <p className={cn("mt-2 rounded-lg p-2 font-semibold", balance ? "bg-status-warning-bg text-status-warning-fg" : "bg-status-success-bg text-status-success-fg")}>
            {balance ? `Collect ${formatMoney(balance)} on delivery` : "Paid: nothing to collect at the door"}
          </p>
        ) : (
          <p className="mt-2 text-xs text-slate-500">Paid in full before it leaves; not marked to collect on delivery.</p>
        )}
        {d?.note ? <p className="mt-2 break-words text-slate-600">{d.note}</p> : null}
      </div>
      {actions ? <div className="mt-3 flex flex-wrap gap-2 empty:hidden">{actions}</div> : null}
    </Card>
  );
}

export function CustomerCard({ order, link, onDetails }: { order: OrderDetail; link: boolean; /** Edit the delivery contact, purchase order and payment date. */ onDetails?: () => void }) {
  const walkIn = order.phone === WALK_IN_PHONE;
  const billing = order.billing?.type === "gst" ? order.billing : null;
  const extras = order.extras;
  const overdue = Boolean(extras?.paymentDueDate) && extras!.paymentDueDate < todayIso() && order.status !== "cancelled" && order.paidPaise < order.totalPaise;
  return (
    <Card>
      <CardHeader
        title={
          link && order.customerRef && !walkIn ? (
            <Link href={`/customers/${order.customerRef}`} className="break-words text-brand-700 hover:underline">
              {order.customerName}
            </Link>
          ) : (
            order.customerName
          )
        }
        description={
          walkIn ? undefined : (
            <a href={`tel:${order.phone}`} className="tabular-nums hover:underline">
              {order.phone}
            </a>
          )
        }
      />
      {order.address ? <p className="text-sm break-words">{order.address}</p> : null}
      {extras?.contactName || extras?.contactPhone ? (
        <div className="mt-2 text-sm break-words">
          <p className="text-xs font-semibold text-slate-500">Contact person</p>
          <p>
            {extras.contactName}
            {extras.contactName && extras.contactPhone ? " · " : null}
            {extras.contactPhone ? (
              <a href={`tel:${extras.contactPhone}`} className="tabular-nums hover:underline">
                {extras.contactPhone}
              </a>
            ) : null}
          </p>
        </div>
      ) : null}
      {extras?.poNumber || extras?.poDate ? (
        <div className="mt-2 text-sm break-words">
          <p className="text-xs font-semibold text-slate-500">Purchase order</p>
          <p>{[extras.poNumber, extras.poDate ? formatDay(extras.poDate) : ""].filter(Boolean).join(" · ")}</p>
        </div>
      ) : null}
      {extras?.paymentDueDate ? (
        <div className="mt-2 text-sm">
          <p className="text-xs font-semibold text-slate-500">Payment due</p>
          <p className={cn(overdue && "font-semibold text-status-error-fg")}>
            {formatDay(extras.paymentDueDate)}
            {overdue ? " · overdue" : ""}
          </p>
        </div>
      ) : null}
      {billing ? (
        <div className="mt-2 text-sm break-words">
          <p className="text-xs font-semibold text-slate-500">GST invoice to</p>
          <p className="font-semibold">{billing.company}</p>
          <p>
            {billing.gstin}
            {GST_STATES[billing.stateCode] ? ` · ${GST_STATES[billing.stateCode]}` : ""}
          </p>
          {billing.address && billing.address !== order.address ? <p>{billing.address}</p> : null}
        </div>
      ) : null}
      {order.notes ? (
        <div className="mt-2 rounded-lg bg-brand-50 p-2 text-sm break-words">
          <p className="text-xs font-semibold text-slate-500">Notes for this order</p>
          <p className="whitespace-pre-line">{order.notes}</p>
        </div>
      ) : null}
      {order.extras?.platform ? (
        <p className="mt-2 text-sm font-semibold break-all">
          {PLATFORM_LABELS[order.extras.platform.platform]} order {order.extras.platform.orderId}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-slate-500">
        {order.channel === "pos" ? "Billed" : "Booked"} by {order.createdBy} ({order.source}) on {formatDateTime(order.createdAt)}
      </p>
      {onDetails ? (
        <Button size="sm" variant="ghost" className="mt-1" onClick={onDetails}>
          Contact, PO and payment date (U)
        </Button>
      ) : null}
    </Card>
  );
}

export function HistoryCard({ events }: { events: OrderDetail["history"] }) {
  return (
    <Card>
      <CardHeader title="History" />
      <ol className="text-sm">
        {events.map((e) => (
          // A timeline: a dot for each entry, joined by a hairline to the next.
          <li
            key={e.id}
            className="relative flex gap-x-3 pb-3 pl-5 before:absolute before:top-1.5 before:left-0 before:size-2 before:rounded-full before:bg-slate-300 after:absolute after:top-4 after:bottom-0 after:left-[3.5px] after:w-px after:bg-slate-200 last:pb-0 last:after:hidden max-sm:flex-col"
          >
            <span className="w-28 shrink-0 text-xs text-slate-500">{formatDateTime(e.at)}</span>
            <span className="min-w-0 break-words">
              {e.text} <span className="text-slate-500">· {e.by}</span>
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
