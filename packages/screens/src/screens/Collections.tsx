/** Money: what came in, what is still out with delivery people, what is owed, and what has been promised. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AlarmClock, Bike, CalendarClock, CircleCheck, IndianRupee, SearchX, Truck, Wallet } from "lucide-react";
import {
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_METHOD_LABELS,
  TIME_ZONE,
  formatDateTime,
  formatDay,
  formatMoney,
  relativeDay,
  timeLabel,
  todayIso,
  type CollectionRow,
  type Collections,
  type DueRow,
  type PaymentMethod,
  type PaymentPromise,
} from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { BarList, Button, Card, CardHeader, ChartCard, Checkbox, DonutChart, EmptyState, Kbd, Link, Notice, SearchInput, SegmentedControl, Spinner, StatCard, StatusBadge, Tabs, TrendChart, cn, useConfirm, useShortcuts, useToast, type ChartTone, type TrendPoint } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { ExportMenu, type ExportChoice } from "../parts/ExportControls";
import { METHOD_TONES, methodsShown } from "../parts/reports/common";
import { PeriodBar, useListPeriod } from "../parts/ListPeriod";
import { bucketise, compactRupees, plural, shortDate } from "../parts/period";
import { PromiseDialog } from "../parts/PromiseDialog";
import { LoadError, Loading, Page } from "../parts/shared";

type TabKey = "received" | "delivery" | "dues" | "promises";
const TABS: TabKey[] = ["received", "delivery", "dues", "promises"];
/** What a link or a reminder may ask for: `/collections?tab=...`. */
const ASKED: Record<string, TabKey> = { received: "received", delivery: "delivery", "with-delivery": "delivery", dues: "dues", promises: "promises", commitments: "promises" };

const sum = <T,>(rows: T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);
const enter = (i: number) => (i < 12 ? { className: "row-enter", style: { "--i": Math.min(i, 6) } as CSSProperties } : { className: undefined, style: undefined });

type Match = (...values: string[]) => boolean;

export function CollectionsScreen() {
  const { client, nav } = useApp();
  const period = useListPeriod("collections", "today");
  const [tab, setTab] = useRemembered<TabKey>("collections-tab", "received");
  const [search, setSearch] = useState("");

  const asked = ASKED[new URLSearchParams(nav.search).get("tab") ?? ""];
  useEffect(() => {
    if (asked) setTab(asked);
  }, [asked, setTab]);

  const query = useQuery(() => (period.problem ? Promise.resolve(null) : client.get<Collections>("/api/collections", { from: period.from, to: period.to })), [period.from, period.to]);
  // While the next period loads, the last one stays on screen, dimmed: no jumping.
  const last = useRef<Collections | null>(null);
  if (query.data) last.current = query.data;
  const data = period.problem ? null : (query.data ?? (query.error ? null : last.current));
  const stale = Boolean(data) && !query.data;

  const needle = search.trim().toLowerCase();
  const match: Match = (...values) => !needle || values.some((v) => v.toLowerCase().includes(needle));

  const at = TABS.indexOf(tab);
  useShortcuts([
    { keys: "arrowleft", label: "Previous list", group: "Collections", bar: true, run: () => setTab(TABS[(at - 1 + TABS.length) % TABS.length]!) },
    { keys: "arrowright", label: "Next list", group: "Collections", bar: true, run: () => setTab(TABS[(at + 1) % TABS.length]!) },
    { keys: "/", label: "Search this list", group: "Collections", run: () => document.querySelector<HTMLInputElement>('input[type="search"]')?.focus() },
  ]);

  const choices: ExportChoice[] = [
    ...(period.problem ? [] : [{ kind: "collections", label: "Collections", description: `Money received · ${period.label}`, params: { from: period.from, to: period.to } } satisfies ExportChoice]),
    { kind: "dues", label: "Dues", description: "Every unpaid balance, as of now" },
  ];

  return (
    <Page wide title="Collections" description={period.problem ? "Money received, by the day it was paid" : `${period.label} · money received, by the day it was paid`} actions={<ExportMenu group="Collections" choices={choices} />}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <PeriodBar period={period} group="Collections" />
        {stale ? <Spinner size="sm" /> : null}
      </div>
      {period.problem ? <Notice tone="warning">{period.problem}</Notice> : null}
      {query.error && !data ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {data ? (
        <div className={cn("space-y-3 transition-opacity duration-(--motion-base)", stale && "opacity-60")} aria-busy={stale || undefined}>
          <Headlines data={data} period={period.span === "today" ? "today" : "in the period"} open={setTab} />
          <Charts data={data} />
          <div>
            <Tabs
              label="Lists"
              value={tab}
              onChange={(k) => setTab(k as TabKey)}
              tabs={[
                { key: "received", label: "Received", count: data.received.length },
                { key: "delivery", label: "With delivery person", count: data.withDelivery.length },
                { key: "dues", label: "Dues", count: data.dues.length },
                { key: "promises", label: "Commitments", count: data.promises.length },
              ]}
            />
            <div className="my-3 flex flex-wrap items-center gap-3">
              <SearchInput className="w-full sm:w-80" label="Search this list" placeholder="Order, name, mobile or person" value={search} onChange={setSearch} delay={150} />
            </div>
            {tab === "received" ? <Received rows={data.received.filter((r) => match(r.orderNo, r.customerName, r.collectedBy, r.recordedBy, r.reference))} searching={Boolean(needle)} /> : null}
            {tab === "delivery" ? <WithDelivery rows={data.withDelivery.filter((r) => match(r.orderNo, r.customerName, r.collectedBy))} searching={Boolean(needle)} onDone={query.reload} /> : null}
            {tab === "dues" ? <Dues rows={data.dues.filter((r) => match(r.orderNo, r.customerName, r.phone, r.deliveryPerson))} searching={Boolean(needle)} onDone={query.reload} /> : null}
            {tab === "promises" ? <Commitments rows={data.promises.filter((p) => match(p.orderNo, p.customerName, p.phone, p.assignedName, p.note))} dues={data.dues} searching={Boolean(needle)} onDone={query.reload} /> : null}
          </div>
        </div>
      ) : period.problem || query.error ? null : (
        <Loading />
      )}
    </Page>
  );
}

function Headlines({ data, period, open }: { data: Collections; period: string; open: (tab: TabKey) => void }) {
  const t = data.totals;
  return (
    <div className="stagger grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      <StatCard label={`Received ${period}`} value={formatMoney(t.receivedPaise)} hint={plural(t.count, "payment")} icon={<IndianRupee />} onClick={() => open("received")} />
      <StatCard label="With delivery people" value={formatMoney(t.withDeliveryPaise)} hint="Taken at the door, not handed in" icon={<Bike />} tone={t.withDeliveryPaise ? "warn" : "plain"} onClick={() => open("delivery")} />
      <StatCard label="To collect on delivery" value={formatMoney(t.toCollectOnDeliveryPaise)} hint="Still to be taken at the door" icon={<Truck />} onClick={() => open("dues")} />
      <StatCard label="Total dues" value={formatMoney(t.duePaise)} hint="Every unpaid balance" icon={<Wallet />} onClick={() => open("dues")} />
      <StatCard label="Commitments overdue" value={t.overduePromises} hint="Promised date has passed" icon={<AlarmClock />} tone={t.overduePromises ? "warn" : "plain"} onClick={() => open("promises")} />
      <StatCard label="Due today" value={t.promisesDueToday} hint="Commitments to follow up" icon={<CalendarClock />} tone={t.promisesDueToday ? "warn" : "plain"} onClick={() => open("promises")} />
    </div>
  );
}

const hourIn = new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: TIME_ZONE });
const hourName = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? "am" : "pm"}`;

/** A single day has one point by day, so it is drawn by the hour instead. */
function byHour(rows: CollectionRow[]): TrendPoint[] {
  const totals = new Map<number, number>();
  for (const row of rows) {
    const hour = Number(hourIn.formatToParts(new Date(row.at)).find((p) => p.type === "hour")?.value);
    totals.set(hour, (totals.get(hour) ?? 0) + row.amountPaise);
  }
  const first = Math.min(9, ...totals.keys());
  const last = Math.max(20, ...totals.keys());
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const hour = first + i;
    return { key: String(hour), label: hourName(hour), readout: `${hourName(hour)} to ${hourName((hour + 1) % 24)}`, value: totals.get(hour) ?? 0 };
  });
}

function Charts({ data }: { data: Collections }) {
  const oneDay = data.from === data.to;
  const { unit, buckets } = bucketise(data.daily.map((d) => ({ date: d.date, orders: 0, boxes: 0, valuePaise: d.amountPaise, returnedPaise: 0, pickup: 0, delivery: 0 })));
  const points: TrendPoint[] = oneDay ? byHour(data.received) : buckets.map((b) => ({ key: b.key, label: b.label, readout: b.readout, value: b.valuePaise }));
  const title = oneDay ? "Money received by the hour" : `Money received by ${unit}`;
  const methods = methodsShown((method) => data.byMethod.find((m) => m.key === method)?.amountPaise ?? 0).map((key) => {
    const found = data.byMethod.find((m) => m.key === key);
    return { key, label: PAYMENT_METHOD_LABELS[key], value: found?.amountPaise ?? 0, detail: plural(found?.count ?? 0, "payment"), tone: METHOD_TONES[key] };
  }).filter((m) => m.value > 0);
  const people = [...data.byPerson].sort((a, b) => b.amountPaise - a.amountPaise);
  return (
    <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-4">
      <ChartCard
        className="lg:col-span-2"
        title={title}
        table={{
          columns: [
            { key: "when", header: oneDay ? "Hour" : "Period" },
            { key: "amount", header: "Received", numeric: true },
          ],
          rows: points.filter((p) => !oneDay || p.value).map((p) => ({ key: p.key, cells: { when: p.readout ?? p.label, amount: formatMoney(p.value ?? 0) } })),
        }}
      >
        {data.totals.receivedPaise ? (
          <TrendChart valueLabel="Received" points={points} labels={points.length <= 8 ? "all" : "peak"} formatValue={formatMoney} formatShort={compactRupees} height={140} ariaLabel={`${title}, ${formatMoney(data.totals.receivedPaise)} in total`} />
        ) : (
          <p className="py-8 text-center text-sm text-slate-500">No money received in this period.</p>
        )}
      </ChartCard>
      <Card>
        <CardHeader title="By method" />
        <DonutChart ariaLabel="Money received by payment method" formatValue={formatMoney} formatShort={compactRupees} totalLabel="received" segments={methods} emptyText="No money received in this period." />
      </Card>
      <Card>
        <CardHeader title="By person" description="Who took the money" />
        <BarList
          ariaLabel="Money taken by each person, most first"
          valueLabel="taken"
          maxRows={6}
          formatValue={formatMoney}
          emptyText="Nobody has taken money in this period."
          items={people.map((p) => ({ key: p.name, label: p.name, value: p.amountPaise, detail: p.pendingPaise ? `${formatMoney(p.pendingPaise)} to hand in` : plural(p.count, "payment") }))}
        />
      </Card>
    </div>
  );
}

function Nothing({ searching, title, description }: { searching: boolean; title: string; description?: string }) {
  return <EmptyState className="panel" icon={searching ? SearchX : CircleCheck} title={searching ? "Nothing matches the search" : title} description={searching ? undefined : description} />;
}

function OrderCell({ orderRef, orderNo, name, phone, children }: { orderRef: string; orderNo: string; name: string; phone?: string; children?: ReactNode }) {
  return (
    <td className="min-w-40">
      <Link href={`/orders/${orderRef}`} className="font-semibold whitespace-nowrap text-brand-700 hover:underline">
        {orderNo}
      </Link>
      <span className="block">{name}</span>
      {phone ? (
        <a href={`tel:${phone}`} className="block text-xs text-slate-500 tabular-nums hover:underline" onClick={(e) => e.stopPropagation()}>
          {phone}
        </a>
      ) : null}
      {children}
    </td>
  );
}

function MethodCell({ row }: { row: CollectionRow }) {
  return (
    <td>
      {PAYMENT_METHOD_LABELS[row.method]}
      {row.reference ? <span className="block max-w-40 truncate text-xs text-slate-500" title={row.reference}>{row.reference}</span> : null}
    </td>
  );
}

function CollectorCell({ row }: { row: CollectionRow }) {
  return (
    <td>
      {row.collectedBy || row.recordedBy}
      {row.recordedBy && row.collectedBy && row.recordedBy !== row.collectedBy ? <span className="block text-xs text-slate-500">recorded by {row.recordedBy}</span> : null}
    </td>
  );
}

function Received({ rows, searching }: { rows: CollectionRow[]; searching: boolean }) {
  if (!rows.length) return <Nothing searching={searching} title="No money received in this period" description="Choose a longer period to see earlier payments." />;
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Received</th>
            <th>Order and customer</th>
            <th className="text-right">Amount</th>
            <th>Method</th>
            <th>Where</th>
            <th>Collected by</th>
            <th>Handed in</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id} {...enter(i)}>
              <td className="whitespace-nowrap">{formatDateTime(r.at)}</td>
              <OrderCell orderRef={r.orderRef} orderNo={r.orderNo} name={r.customerName} />
              <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(r.amountPaise)}</td>
              <MethodCell row={r} />
              <td className="whitespace-nowrap">
                {PAYMENT_CHANNEL_LABELS[r.channel]}
                <span className="block text-xs text-slate-500">{r.fulfilment === "pickup" ? "Pickup order" : "Delivery order"}</span>
              </td>
              <CollectorCell row={r} />
              <td className="whitespace-nowrap">
                {r.channel === "store" ? (
                  <span className="text-slate-400">At the counter</span>
                ) : r.handedInAt ? (
                  <>
                    {formatDateTime(r.handedInAt)}
                    <span className="block text-xs text-slate-500">{r.handedInBy}</span>
                  </>
                ) : (
                  <StatusBadge tone="warning">Not yet</StatusBadge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border font-semibold">
            <td colSpan={2} className="px-4 py-2.5">
              {plural(rows.length, "payment")}
            </td>
            <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">{formatMoney(sum(rows, (r) => r.amountPaise))}</td>
            <td colSpan={4} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function WithDelivery({ rows, searching, onDone }: { rows: CollectionRow[]; searching: boolean; onDone: () => void }) {
  const { client } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const selected = rows.filter((r) => picked.has(r.id));
  const total = sum(selected, (r) => r.amountPaise);
  const all = rows.length > 0 && selected.length === rows.length;
  const people = [...new Set(rows.map((r) => r.collectedBy || r.recordedBy))].map((name) => {
    const theirs = rows.filter((r) => (r.collectedBy || r.recordedBy) === name);
    return { name, ids: theirs.map((r) => r.id), paise: sum(theirs, (r) => r.amountPaise) };
  });

  const mark = (ids: string[], on: boolean) =>
    setPicked((before) => {
      const next = new Set(before);
      for (const id of ids) if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const handIn = async () => {
    if (!selected.length || busy) return;
    const names = [...new Set(selected.map((r) => r.collectedBy || r.recordedBy))].join(", ");
    const ok = await confirm({ title: "Mark as handed in?", message: `${formatMoney(total)} from ${names} (${plural(selected.length, "payment")}) has reached the office.`, confirmLabel: "Yes, handed in" });
    if (!ok) return;
    setBusy(true);
    try {
      let count = 0;
      // The server takes 200 at a time.
      for (let i = 0; i < selected.length; i += 200) {
        count += (await client.post<{ count: number }>("/api/collections/hand-in", { paymentIds: selected.slice(i, i + 200).map((r) => r.id) })).count;
      }
      toast.success(`${plural(count, "payment")} marked as handed in`);
      setPicked(new Set());
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
      onDone();
    }
  };

  useShortcuts([
    { keys: "a", label: all ? "Select none" : "Select all", group: "Collections", bar: true, disabled: !rows.length, run: () => mark(rows.map((r) => r.id), !all) },
    { keys: "h", label: "Mark handed in", group: "Collections", bar: true, disabled: !selected.length || busy, run: () => void handIn() },
  ]);

  if (!rows.length) return <Nothing searching={searching} title="Nothing is out with anyone" description="All the money taken at the door has reached the office." />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {people.map((p) => {
          const on = p.ids.every((id) => picked.has(id));
          return (
            <Button key={p.name} size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} onClick={() => mark(p.ids, !on)}>
              {p.name} · {formatMoney(p.paise)}
            </Button>
          );
        })}
        <Button className="w-full sm:ml-auto sm:w-auto" disabled={!selected.length} loading={busy} onClick={() => void handIn()}>
          Mark handed in{selected.length ? ` (${selected.length} · ${formatMoney(total)})` : ""}
          <Kbd className="hidden lg:inline-block">H</Kbd>
        </Button>
      </div>
      <p className="text-xs text-slate-500">Money taken at the door and not yet at the office, whatever the period.</p>
      <div className="table-card">
        <table className="table-quiet">
          <thead>
            <tr>
              <th className="w-10">
                <Checkbox
                  aria-label="Select all"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = !all && selected.length > 0;
                  }}
                  onChange={(e) => mark(rows.map((r) => r.id), e.target.checked)}
                />
              </th>
              <th>Order and customer</th>
              <th className="text-right">Amount</th>
              <th>Collected by</th>
              <th>Taken</th>
              <th>Method</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} aria-selected={picked.has(r.id)} {...enter(i)} onClick={(e) => !(e.target as HTMLElement).closest("a, input, label") && mark([r.id], !picked.has(r.id))}>
                <td>
                  <Checkbox aria-label={`Select ${r.orderNo}, ${formatMoney(r.amountPaise)}`} checked={picked.has(r.id)} onChange={(e) => mark([r.id], e.target.checked)} />
                </td>
                <OrderCell orderRef={r.orderRef} orderNo={r.orderNo} name={r.customerName} />
                <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(r.amountPaise)}</td>
                <CollectorCell row={r} />
                <td className="whitespace-nowrap">{formatDateTime(r.at)}</td>
                <MethodCell row={r} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** How late a commitment is, in a word and a colour. */
function DueWhen({ promise }: { promise: PaymentPromise }) {
  const today = todayIso();
  return (
    <span className="whitespace-nowrap">
      <span className="block">
        {relativeDay(promise.dueDate, today)}
        {promise.dueTime ? `, ${timeLabel(promise.dueTime)}` : ""}
      </span>
      {promise.dueDate < today ? <StatusBadge tone="error">Overdue</StatusBadge> : promise.dueDate === today ? <StatusBadge tone="warning">Due today</StatusBadge> : null}
    </span>
  );
}

/** Kept and cancelled, each after a question. Kept records no money: the payment itself is taken on the order. */
function usePromiseSteps(onDone: () => void) {
  const { client } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  return async (promise: PaymentPromise, action: "kept" | "cancel") => {
    const what = `${formatMoney(promise.amountPaise)} from ${promise.customerName} on ${promise.orderNo}`;
    const ok = await confirm(
      action === "kept"
        ? { title: "Mark the commitment kept?", message: `${what}. This records no money: take the payment on the order first.`, confirmLabel: "Mark kept" }
        : { title: "Cancel the commitment?", message: `${what}. Nobody will be reminded about it any more.`, confirmLabel: "Cancel commitment", cancelLabel: "Leave it", tone: "danger" },
    );
    if (!ok) return;
    try {
      await client.patch<PaymentPromise>(`/api/promises/${promise.id}`, { action });
      toast.success(action === "kept" ? "Marked kept" : "Commitment cancelled");
    } catch (err) {
      toast.error(errorMessage(err));
    }
    onDone();
  };
}

type Editing = { order: { id: string; orderNo: string; totalPaise: number; paidPaise: number; paymentDueDate?: string }; promise?: PaymentPromise };

function Dues({ rows, searching, onDone }: { rows: DueRow[]; searching: boolean; onDone: () => void }) {
  const can = useCan();
  const [editing, setEditing] = useState<Editing | null>(null);
  const edit = (row: DueRow) => setEditing({ order: { id: row.orderRef, orderNo: row.orderNo, totalPaise: row.totalPaise, paidPaise: row.paidPaise, paymentDueDate: row.paymentDueDate }, promise: row.promise ?? undefined });
  const sorted = [...rows].sort((a, b) => a.requiredDate.localeCompare(b.requiredDate));
  return (
    <>
      {sorted.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Order and customer</th>
                <th className="text-right">Due</th>
                <th>Pay by</th>
                <th>Needed</th>
                <th>Goods</th>
                <th className="text-right">Total</th>
                <th className="text-right">Paid</th>
                <th>Commitment</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r, i) => (
                <tr key={r.orderRef} {...enter(i)}>
                  <OrderCell orderRef={r.orderRef} orderNo={r.orderNo} name={r.customerName} phone={r.phone} />
                  <td className="text-right font-semibold whitespace-nowrap text-status-warning-fg tabular-nums">{formatMoney(r.duePaise)}</td>
                  <td className="whitespace-nowrap">
                    {r.paymentDueDate ? (
                      <span className={cn(r.paymentDueDate < todayIso() && "font-semibold text-status-error-fg")}>
                        {shortDate(r.paymentDueDate)}
                        {r.paymentDueDate < todayIso() ? <span className="block text-xs">Overdue</span> : null}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap">{formatDay(r.requiredDate)}</td>
                  <td>
                    <span className="block whitespace-nowrap">
                      {r.fulfilment === "pickup" ? "Pickup" : "Delivery"} · {r.handedOver ? (r.fulfilment === "pickup" ? "collected" : "left the shop") : "still here"}
                    </span>
                    {r.collectOnDelivery ? <span className="block text-xs text-slate-500">Collect on delivery{r.deliveryPerson ? `: ${r.deliveryPerson}` : ""}</span> : null}
                  </td>
                  <td className="text-right whitespace-nowrap tabular-nums">
                    {formatMoney(r.totalPaise)}
                    {r.returnedPaise ? <span className="block text-xs text-slate-500">after {formatMoney(r.returnedPaise)} returned</span> : null}
                  </td>
                  <td className="text-right whitespace-nowrap text-slate-500 tabular-nums">{formatMoney(r.paidPaise)}</td>
                  <td className="min-w-44">
                    {r.promise ? (
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                          <span className="font-semibold tabular-nums">{formatMoney(r.promise.amountPaise)}</span>
                          <span className={cn("block text-xs", r.promise.dueDate < todayIso() ? "font-semibold text-status-error-fg" : "text-slate-500")}>
                            {r.promise.dueDate < todayIso() ? "Overdue: " : "By "}
                            {shortDate(r.promise.dueDate)}
                            {r.promise.assignedName ? ` · ${r.promise.assignedName}` : " · billing desk"}
                          </span>
                        </span>
                        {can("billing") || can("orders.write") ? (
                          <Button size="sm" variant="ghost" onClick={() => edit(r)}>
                            New date
                          </Button>
                        ) : null}
                      </span>
                    ) : can("billing") || can("orders.write") ? (
                      <Button size="sm" variant="secondary" onClick={() => edit(r)}>
                        Add commitment
                      </Button>
                    ) : (
                      <span className="text-slate-400">None</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border font-semibold">
                <td className="px-4 py-2.5">{plural(sorted.length, "order")}</td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">{formatMoney(sum(sorted, (r) => r.duePaise))}</td>
                <td colSpan={6} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <Nothing searching={searching} title="Nothing is owed" description="Every confirmed order is paid." />
      )}
      {editing ? <PromiseDialog order={editing.order} promise={editing.promise} onClose={() => setEditing(null)} onDone={onDone} /> : null}
    </>
  );
}

function Commitments({ rows, dues, searching, onDone }: { rows: PaymentPromise[]; dues: DueRow[]; searching: boolean; onDone: () => void }) {
  const { user } = useApp();
  const [whose, setWhose] = useRemembered<"all" | "mine">("collections-whose", "all");
  const [editing, setEditing] = useState<Editing | null>(null);
  const step = usePromiseSteps(onDone);
  const today = todayIso();

  const shown = rows.filter((p) => whose === "all" || p.assignedTo === user?.id).sort((a, b) => `${a.dueDate} ${a.dueTime}`.localeCompare(`${b.dueDate} ${b.dueTime}`));
  const groups = [
    { key: "late", label: "Overdue", items: shown.filter((p) => p.dueDate < today) },
    { key: "today", label: "Due today", items: shown.filter((p) => p.dueDate === today) },
    { key: "later", label: "Coming up", items: shown.filter((p) => p.dueDate > today) },
  ].filter((g) => g.items.length);

  const reschedule = (p: PaymentPromise) => {
    const due = dues.find((d) => d.orderRef === p.orderRef);
    setEditing({ order: { id: p.orderRef, orderNo: p.orderNo, totalPaise: due?.totalPaise ?? p.amountPaise, paidPaise: due?.paidPaise ?? 0 }, promise: p });
  };

  return (
    <div className="space-y-3">
      <SegmentedControl
        label="Whose"
        value={whose}
        onChange={setWhose}
        options={[
          { value: "all", label: "Everyone's" },
          { value: "mine", label: "Mine" },
        ]}
      />
      {groups.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Pay by</th>
                <th>Order and customer</th>
                <th className="text-right">Amount</th>
                <th>Follow up</th>
                <th>Note</th>
                <th>Recorded</th>
                <th>Actions</th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.key}>
                <tr className="bg-surface-sunken">
                  <th colSpan={7} scope="rowgroup" className={cn("px-4 py-1.5 text-left text-xs font-semibold", group.key === "late" ? "text-status-error-fg" : "text-slate-600")}>
                    {group.label} · {group.items.length} · {formatMoney(sum(group.items, (p) => p.amountPaise))}
                  </th>
                </tr>
                {group.items.map((p, i) => (
                  <tr key={p.id} {...enter(i)}>
                    <td>
                      <DueWhen promise={p} />
                    </td>
                    <OrderCell orderRef={p.orderRef} orderNo={p.orderNo} name={p.customerName} phone={p.phone} />
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(p.amountPaise)}</td>
                    <td className="whitespace-nowrap">{p.assignedName || "Billing desk"}</td>
                    <td className="max-w-56 text-slate-600">
                      <span className="line-clamp-2" title={p.note}>
                        {p.note || "—"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      {p.createdBy}
                      <span className="block text-xs text-slate-500">{formatDateTime(p.createdAt)}</span>
                    </td>
                    <td>
                      <span className="flex gap-1">
                        <Button size="sm" variant="secondary" onClick={() => void step(p, "kept")}>
                          Kept
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => reschedule(p)}>
                          New date
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void step(p, "cancel")}>
                          Cancel
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      ) : (
        <Nothing searching={searching} title={whose === "mine" ? "Nothing is assigned to you" : "No open commitments"} description="Add one from the Dues list or from an order." />
      )}
      {editing ? <PromiseDialog order={editing.order} promise={editing.promise} onClose={() => setEditing(null)} onDone={onDone} /> : null}
    </div>
  );
}
