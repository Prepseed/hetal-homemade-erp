/** The Dashboard: money to chase, what needs attention right now, sales for the chosen period, and the days ahead. Every number opens the list behind it. */
import { CirclePause, ClipboardCheck, FilePenLine, MessageCircle, Package, PenLine, Printer, ReceiptIndianRupee, ShieldQuestion, Truck, type LucideIcon } from "lucide-react";
import { TIME_ZONE, formatDay, formatQty, relativeDay, todayIso, type Dashboard, type StockAlerts } from "@hetal/core";
import { Card, CardHeader, ColumnStrip, EmptyState, StatCard, cn, keyLabel } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { PaymentsDue } from "../parts/PaymentsDue";
import { plural, weekdayDate } from "../parts/period";
import { SalesDashboard } from "../parts/SalesDashboard";
import { LoadError, Loading, Page } from "../parts/shared";
import { StockAlertStrip, type AlertGroup } from "../parts/StockAlertStrip";
import { buyPath, expiryText, makePath } from "../parts/stockInput";
import { OrderTable } from "./OrderBook";

/** By the clock in India, wherever the PC thinks it is. */
function greeting(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: TIME_ZONE }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  return "Good evening";
}

interface Task {
  label: string;
  value: number;
  hint: string;
  to: string;
  icon: LucideIcon;
  warns?: boolean;
}

function tasksOf(o: Dashboard["outstanding"]): Task[] {
  return [
    // Shown only when there is one: most shops' days have none.
    ...(o.written ? [{ label: "Written to type up", value: o.written, hint: "Orders written by hand", to: "/drafts", icon: PenLine }] : []),
    { label: "Drafts to confirm", value: o.toConfirm, hint: "Review with the customer", to: "/drafts", icon: FilePenLine },
    { label: "Waiting approval", value: o.approvals, hint: "Late requests", to: "/floor?tab=approvals", icon: ShieldQuestion, warns: true },
    { label: "On hold", value: o.held, hint: "Queries to resolve", to: "/floor?tab=held", icon: CirclePause, warns: true },
    { label: "To pack", value: o.toPack, hint: "Today and tomorrow", to: "/floor?tab=toPack", icon: Package },
    { label: "Final check", value: o.toCheck, hint: "Packed, not approved", to: "/floor?tab=toCheck", icon: ClipboardCheck },
    { label: "To bill", value: o.toBill, hint: "Payment or invoice", to: "/floor?tab=toBill", icon: ReceiptIndianRupee },
    { label: "To hand over", value: o.toHandOver, hint: "Paid and checked", to: "/floor?tab=toHandOver", icon: Truck },
    { label: "Reprint", value: o.reprint, hint: "Changed after printing", to: "/floor?tab=reprint", icon: Printer, warns: true },
    { label: "WhatsApp", value: o.enquiries, hint: "Need a person", to: "/whatsapp", icon: MessageCircle, warns: true },
  ];
}

/** The same work as small chips, so the sales figures stay on the first screen. */
function TaskStrip({ tasks, onOpen }: { tasks: Task[]; onOpen: (to: string) => void }) {
  return (
    <ul aria-label="Needs attention" className="flex flex-wrap gap-1">
      {tasks.map(({ label, value, hint, to, icon: Icon, warns }) => (
        <li key={label} className="max-sm:grow">
          <button type="button" title={hint} onClick={() => onOpen(to)} className="card-interactive flex h-8 w-full items-center gap-1 rounded-control bg-surface px-1.5 text-left shadow-sm ring-1 ring-border hover:ring-brand-300 pointer-coarse:h-11">
            <span aria-hidden="true" className={cn("grid size-5 shrink-0 place-content-center rounded", !value ? "bg-slate-100 text-slate-400" : warns ? "bg-status-warning-bg text-status-warning-fg" : "bg-brand-100 text-brand-700")}>
              <Icon size={12} />
            </span>
            <span className="flex-1 text-label font-medium whitespace-nowrap text-slate-700">{label}</span>
            <span className={cn("text-sm font-semibold tabular-nums", value ? "text-ink" : "text-slate-400")}>{value}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What the shelves need, each with the screen that deals with it. Follows stock and orders as they change. */
function StockToday({ today }: { today: string }) {
  const { client, nav } = useApp();
  const can = useCan();
  const { data } = useQuery(() => client.get<StockAlerts>("/api/stock/alerts"), [], ["stock", "orders", "catalogue"]);
  if (!data) return null;
  const canBuy = can("purchase");
  const canMake = can("production");
  const canStock = can("stock");
  /** A button only for someone who may use the screen behind it. */
  const open = (label: string, to: string, may = true) => (may ? { label, run: () => nav.push(to) } : undefined);

  const short = new Set(data.toMake.map((t) => t.productId));
  const suggested = new Map(data.finished.map((a) => [a.itemId, a.suggestQty]));
  const groups: AlertGroup[] = [
    {
      key: "make",
      title: "To make today",
      action: open("Production", "/production", canMake),
      items: data.toMake.map((t) => ({
        key: t.productId,
        name: t.name,
        detail: `${formatQty(t.qty, t.unit)} short`,
        // Running low as well: make enough for both.
        action: canMake ? open("Make", makePath(t.productId, Math.max(t.qty, suggested.get(t.productId) ?? 0))) : open("View", "/finished", canStock),
      })),
    },
    {
      key: "low",
      title: "Materials low",
      action: data.materials.length ? (canBuy ? open("Buy all", buyPath(data.materials)) : open("View", "/materials", canStock)) : undefined,
      items: data.materials.map((a) => ({
        key: a.itemId,
        name: a.name,
        detail: `${formatQty(a.haveQty, a.unit)} left · min ${formatQty(a.minQty, a.unit)}`,
        action: open("Buy", buyPath([a]), canBuy),
      })),
    },
    {
      key: "finished",
      title: "Finished stock low",
      action: open("View", "/finished", canStock),
      items: data.finished
        .filter((a) => !short.has(a.itemId))
        .map((a) => ({
          key: a.itemId,
          name: a.name,
          detail: `${formatQty(a.haveQty, a.unit)} free · min ${formatQty(a.minQty, a.unit)}`,
          // Some things are bought in ready made: who cannot make may still order them.
          action: canMake ? open("Make", makePath(a.itemId, a.suggestQty)) : open("Buy", buyPath([a]), canBuy),
        })),
    },
    {
      key: "expiring",
      title: "Expiring",
      items: data.expiring.map((e, i) => ({
        key: `${e.itemId}-${i}`,
        name: e.name,
        detail: `${formatQty(e.qty, e.unit)} · ${expiryText(e.expiresOn, today)}`,
        action: open("View", e.kind === "material" ? "/materials" : "/finished", canStock),
      })),
    },
  ];

  return (
    <div className="mt-3">
      <StockAlertStrip groups={groups} quiet="Stock is fine: nothing to make for today, nothing running low or about to expire." />
    </div>
  );
}

export function TodayScreen() {
  const { client, nav, user } = useApp();
  const can = useCan();
  const reports = can("reports");
  const shelves = can("orders.view") && (can("stock") || can("purchase") || can("production"));
  const { data, error, loading, reload } = useQuery(() => client.get<Dashboard>("/api/dashboard"), [], ["orders", "inbox"]);
  const description = `${greeting()}, ${user?.name.split(" ")[0] ?? ""} · ${formatDay(data?.today ?? todayIso())}`;
  const state = error && !data ? <LoadError message={error} onRetry={reload} /> : loading || !data ? <Loading /> : null;

  return (
    <Page wide title="Dashboard" description={description}>
      <PaymentsDue />
      {!data || state ? state : reports ? (
        <TaskStrip tasks={tasksOf(data.outstanding)} onOpen={(to) => nav.push(to)} />
      ) : (
        <div className="stagger grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {tasksOf(data.outstanding).map(({ label, value, hint, to, icon: Icon, warns }) => (
            <StatCard key={label} label={label} value={value} hint={hint} icon={<Icon />} tone={warns && value > 0 ? "warn" : "plain"} onClick={() => nav.push(to)} />
          ))}
        </div>
      )}

      {shelves ? <StockToday today={data?.today ?? todayIso()} /> : null}

      {reports ? <SalesDashboard /> : null}

      {data && !state ? (
        <>
          <Card className="mt-3 min-w-0">
            <CardHeader title="The next seven days" description="Boxes to be ready each day, open orders. Press a day to open it." />
            <ColumnStrip
              ariaLabel="Boxes needed on each of the next seven days"
              items={data.days.map((d, i) => ({
                key: d.date,
                label: i < 2 ? relativeDay(d.date, data.today) : weekdayDate(d.date),
                value: d.boxes,
                detail: plural(d.orders, "order"),
                spoken: `${formatDay(d.date)}: ${plural(d.boxes, "box", "boxes")} in ${plural(d.orders, "order")}`,
                current: i === 0,
              }))}
              onSelect={(day) => nav.push(`/orders?date=${day.key}`)}
            />
          </Card>

          <section className="mt-3">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 className="text-base font-semibold">Orders needed today</h2>
              {data.todayOrders.length ? <span className="text-sm text-slate-500">{plural(data.todayOrders.length, "order")}</span> : null}
            </div>
            {data.todayOrders.length ? <OrderTable orders={data.todayOrders} /> : <EmptyState compact className="panel" title="Nothing is due today" description={`Press ${keyLabel("f2")} to book an order.`} />}
          </section>
        </>
      ) : null}
    </Page>
  );
}
