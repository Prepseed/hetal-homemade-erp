/** The day's deliveries: who takes each one, what to collect at the door, and what happened. Used on a phone on the road. */
import { useEffect, useState, type CSSProperties } from "react";
import { MapPin, Phone, Truck } from "lucide-react";
import {
  DELIVERY_STATUSES,
  DELIVERY_STATUS_LABELS,
  addDays,
  formatDateTime,
  formatDay,
  formatMoney,
  relativeDay,
  timeLabel,
  todayIso,
  type DeliveryRow,
  type DeliveryStatus,
  type OrderDetail,
} from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, Combobox, EmptyState, Kbd, Link, SegmentedControl, StatusBadge, buttonClassName, cn, useConfirm, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { AssignDialog, DeliveredDialog, NotDeliveredDialog } from "../parts/DeliveryDialogs";
import { plural } from "../parts/period";
import { DayPicker, DeliveryBadge, LoadError, Loading, Page } from "../parts/shared";

/** The office starts with what has nobody; a delivery person with what is in the bag. */
const OFFICE_ORDER: DeliveryStatus[] = [...DELIVERY_STATUSES.filter((s) => s !== "delivered" && s !== "failed"), "failed", "delivered"];
const ROAD_ORDER: DeliveryStatus[] = ["out", "assigned", "failed", "unassigned", "delivered"];
/** A status box: the word over the number on a phone, side by side with more room. */
const TILE = "flex min-w-0 flex-col items-start justify-between gap-0.5 px-2.5 py-1 sm:flex-row sm:items-center sm:gap-2";
/** How far back an unfinished delivery is still shown with today's. */
const CARRY_DAYS = 14;

type Act = "assign" | "send" | "delivered" | "failed";
const ACT_KEYS: Record<Act, string> = { assign: "a", send: "s", delivered: "d", failed: "n" };

interface Step {
  act: Act;
  label: string;
  /** Why it cannot be done yet. */
  why?: string;
}

/** Why an order cannot leave the shop yet, in the order the work is done. */
function notReady(row: DeliveryRow): string | undefined {
  if (row.status !== "confirmed") return "The order is not confirmed";
  if (row.stages.check !== "passed") return "Waiting for the final check";
  if (row.needsApproval) return "A late change needs approval";
  if (row.duePaise > 0 && !row.delivery.collectOnDelivery) return `${formatMoney(row.duePaise)} unpaid: take it first, or mark collect on delivery`;
  if (row.stages.invoice !== "done") return "Waiting for the invoice";
  return undefined;
}

function stepsFor(row: DeliveryRow, billing: boolean): Step[] {
  const status = row.delivery.status;
  if (row.status === "cancelled" || status === "delivered") return [];
  if (status === "out") {
    return [
      { act: "delivered", label: "Delivered" },
      { act: "failed", label: "Not delivered" },
    ];
  }
  // Assigning and sending out belong to the office.
  if (!billing) return [];
  if (status === "unassigned") return [{ act: "assign", label: "Assign" }];
  const failed = status === "failed";
  return [
    { act: "send", label: failed ? "Send out again" : "Send out", why: notReady(row) },
    { act: "assign", label: failed ? "Reassign" : "Change" },
  ];
}

/** What is to be taken at this door, said so it cannot be missed. */
function collectText(row: DeliveryRow): { amount: string; hint: string; tone: "collect" | "paid" | "unpaid" } {
  if (row.duePaise <= 0) return { amount: "Paid", hint: "Nothing to collect", tone: "paid" };
  if (row.delivery.collectOnDelivery) return { amount: formatMoney(row.duePaise), hint: "Collect at the door", tone: "collect" };
  return { amount: formatMoney(row.duePaise), hint: "Unpaid, not marked for the door", tone: "unpaid" };
}

const TONE_BOX = { collect: "bg-status-warning-bg text-status-warning-fg", paid: "bg-status-success-bg text-status-success-fg", unpaid: "bg-status-error-bg text-status-error-fg" };
const mapsUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

function useWide() {
  const [wide, setWide] = useState(() => globalThis.matchMedia?.("(min-width: 1024px)").matches ?? true);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

export function DeliveriesScreen() {
  const { client, nav, user } = useApp();
  const can = useCan();
  const toast = useToast();
  const confirm = useConfirm();
  const billing = can("billing");
  const today = todayIso();
  const wide = useWide();

  const [date, setDate] = useRemembered("delivery-date", today);
  const [whose, setWhose] = useRemembered<"all" | "mine">("delivery-whose", billing ? "all" : "mine");
  const [view, setView] = useRemembered<"table" | "cards">("delivery-view", "table");
  const [person, setPerson] = useState("");
  const [only, setOnly] = useState<DeliveryStatus | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ act: Exclude<Act, "send">; row: DeliveryRow } | null>(null);
  const [sending, setSending] = useState<string | null>(null);

  const from = date === today ? addDays(today, -CARRY_DAYS) : date;
  const query = useQuery(() => client.get<DeliveryRow[]>("/api/deliveries", { from, to: date, mine: whose === "mine" ? 1 : undefined }), [from, date, whose]);

  const all = (query.data ?? []).filter((r) => r.status !== "cancelled" && (r.requiredDate === date || (r.status === "confirmed" && r.delivery.status !== "delivered")));
  const names = [...new Set(all.map((r) => r.delivery.person).filter(Boolean))].sort();
  // A name that has left the list (another day) stops filtering.
  const chosen = person === "-" || names.includes(person) ? person : "";
  const mine = all.filter((r) => !chosen || (chosen === "-" ? !r.delivery.person : r.delivery.person === chosen));
  const rows = mine.filter((r) => !only || r.delivery.status === only);
  const sequence = billing ? OFFICE_ORDER : ROAD_ORDER;
  const byTime = (a: DeliveryRow, b: DeliveryRow) => `${a.requiredDate} ${a.requiredTime}`.localeCompare(`${b.requiredDate} ${b.requiredTime}`);
  const groups = sequence.map((status) => ({ status, items: rows.filter((r) => r.delivery.status === status).sort(byTime) })).filter((g) => g.items.length);
  const flat = groups.flatMap((g) => g.items);
  const current = flat.find((r) => r.id === selected) ?? flat[0];
  const toCollect = mine.filter((r) => r.delivery.status !== "delivered" && r.delivery.collectOnDelivery && r.duePaise > 0);
  const toCollectPaise = toCollect.reduce((total, r) => total + r.duePaise, 0);
  const todays = mine.filter((r) => r.requiredDate === date).length;
  const carried = mine.length - todays;
  const table = wide && view === "table";

  const send = async (row: DeliveryRow) => {
    if (sending) return;
    const money = row.delivery.collectOnDelivery && row.duePaise > 0 ? `Collect ${formatMoney(row.duePaise)} at the door.` : "Nothing to collect.";
    const ok = await confirm({ title: `Send ${row.orderNo} out?`, message: `${row.delivery.person || "The delivery agent"} takes it to ${row.customerName}. ${money}`, confirmLabel: "Out for delivery" });
    if (!ok) return;
    setSending(row.id);
    try {
      await client.post<OrderDetail>(`/api/orders/${row.id}/actions`, { action: "handover", agent: row.delivery.person });
      toast.success(`${row.orderNo} is out for delivery`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSending(null);
      query.reload();
    }
  };

  const run = (row: DeliveryRow, step: Step) => {
    setSelected(row.id);
    if (step.why) return void toast.info(step.why);
    if (step.act === "send") void send(row);
    else setDialog({ act: step.act, row });
  };

  const move = (by: number) => {
    const at = flat.findIndex((r) => r.id === current?.id);
    const next = flat[Math.max(0, Math.min(flat.length - 1, at + by))];
    if (!next) return;
    setSelected(next.id);
    requestAnimationFrame(() => document.querySelector(`[data-delivery="${next.id}"]`)?.scrollIntoView({ block: "nearest" }));
  };

  const steps = current ? stepsFor(current, billing) : [];
  useShortcuts([
    { keys: "arrowleft", label: "Previous day", group: "Deliveries", bar: true, run: () => setDate(addDays(date, -1)) },
    { keys: "arrowright", label: "Next day", group: "Deliveries", bar: true, run: () => setDate(addDays(date, 1)) },
    { keys: "t", label: "Today", group: "Deliveries", bar: true, run: () => setDate(today) },
    { keys: "m", label: whose === "mine" ? "Show everyone's" : "Show mine", group: "Deliveries", bar: true, run: () => setWhose(whose === "mine" ? "all" : "mine") },
    { keys: "arrowdown", label: "Next delivery", group: "Deliveries", run: () => move(1) },
    { keys: "arrowup", label: "Previous delivery", group: "Deliveries", run: () => move(-1) },
    { keys: "enter", label: "Open the order", group: "Deliveries", disabled: !current, run: () => current && nav.push(`/orders/${current.ref}`) },
    ...(["assign", "send", "delivered", "failed"] as const).map((act) => {
      const step = steps.find((s) => s.act === act);
      return {
        keys: ACT_KEYS[act],
        label: step?.label ?? { assign: "Assign", send: "Send out", delivered: "Delivered", failed: "Not delivered" }[act],
        group: "Deliveries",
        bar: true,
        disabled: !step,
        run: () => current && step && run(current, step),
      };
    }),
  ]);

  const close = () => setDialog(null);
  const item = { billing, selected: current?.id, sending, onSelect: setSelected, onStep: run, date };

  return (
    <Page
      wide
      title="Deliveries"
      description={`${relativeDay(date)}: ${plural(todays, "delivery", "deliveries")}${carried ? `, ${carried} still open from earlier` : ""}${whose === "mine" ? `, assigned to ${user?.name.split(" ")[0] ?? "you"}` : ""}`}
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <DayPicker date={date} onChange={setDate} />
        <SegmentedControl
          label="Whose deliveries"
          value={whose}
          onChange={setWhose}
          options={[
            { value: "all", label: "Everyone's" },
            { value: "mine", label: "Mine" },
          ]}
        />
        {whose === "all" ? (
          <Combobox
            aria-label="Delivery person"
            className="min-w-0 flex-1 sm:w-56 sm:flex-none"
            value={chosen}
            options={[{ value: "", label: "All delivery people" }, { value: "-", label: "Nobody assigned" }, ...names.map((n) => ({ value: n, label: n }))]}
            onChange={setPerson}
          />
        ) : null}
        <div className="hidden lg:ml-auto lg:block">
          <SegmentedControl
            label="Layout"
            value={view}
            onChange={setView}
            options={[
              { value: "table", label: "Table" },
              { value: "cards", label: "Cards" },
            ]}
          />
        </div>
      </div>

      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {query.loading ? (
        <Loading />
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 xl:grid-cols-6">
            {DELIVERY_STATUSES.map((status) => {
              const count = mine.filter((r) => r.delivery.status === status).length;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={only === status}
                  onClick={() => setOnly(only === status ? null : status)}
                  className={cn(TILE, "panel text-left transition-shadow hover:shadow-md", only === status && "ring-2 ring-brand-500")}
                >
                  <span className="text-xs text-slate-600 sm:text-sm">{DELIVERY_STATUS_LABELS[status]}</span>
                  <span className={cn("text-base font-semibold tabular-nums", count ? "text-ink" : "text-slate-300")}>{count}</span>
                </button>
              );
            })}
            <div className={cn(TILE, "rounded-card", toCollectPaise ? TONE_BOX.collect : "panel text-slate-500")} title={toCollect.length ? `At ${plural(toCollect.length, "door")}` : undefined}>
              <span className="text-xs sm:text-sm">To collect</span>
              <span className="text-base font-semibold whitespace-nowrap tabular-nums">{formatMoney(toCollectPaise)}</span>
            </div>
          </div>

          {groups.length && table ? (
            <DeliveryTable groups={groups} {...item} />
          ) : groups.length ? (
            groups.map((group) => (
              <section key={group.status} aria-label={DELIVERY_STATUS_LABELS[group.status]}>
                <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
                  {DELIVERY_STATUS_LABELS[group.status]}
                  <StatusBadge tone="neutral">{group.items.length}</StatusBadge>
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {group.items.map((row, i) => (
                    <DeliveryCard key={row.id} row={row} index={i} {...item} />
                  ))}
                </div>
              </section>
            ))
          ) : (
            <EmptyState
              className="panel"
              icon={Truck}
              title={only ? `Nothing is "${DELIVERY_STATUS_LABELS[only].toLowerCase()}"` : whose === "mine" ? "Nothing is assigned to you" : "No deliveries for this day"}
              description={only ? "Press the box again to see all." : whose === "mine" ? "Switch to everyone's to see the rest." : "Delivery orders appear here on the date they are needed."}
              action={
                only ? (
                  <Button onClick={() => setOnly(null)}>Show all</Button>
                ) : whose === "mine" ? (
                  <Button onClick={() => setWhose("all")}>Show everyone's (M)</Button>
                ) : undefined
              }
            />
          )}
        </div>
      )}

      {dialog?.act === "assign" ? <AssignDialog order={dialog.row} current={dialog.row.delivery} onClose={close} onDone={query.reload} /> : null}
      {dialog?.act === "delivered" ? <DeliveredDialog order={dialog.row} onClose={close} onDone={query.reload} /> : null}
      {dialog?.act === "failed" ? <NotDeliveredDialog order={dialog.row} onClose={close} onDone={query.reload} /> : null}
    </Page>
  );
}

interface ItemProps {
  billing: boolean;
  selected: string | undefined;
  sending: string | null;
  date: string;
  onSelect: (id: string) => void;
  onStep: (row: DeliveryRow, step: Step) => void;
}

function When({ row, date }: { row: DeliveryRow; date: string }) {
  return (
    <span className="block text-xs text-slate-500">
      {row.requiredDate !== date ? <span className="font-semibold text-status-error-fg">{formatDay(row.requiredDate)} </span> : null}
      {timeLabel(row.requiredTime) || "Any time"}
    </span>
  );
}

/** The times that have happened, and the note or the reason left with the delivery. */
function Trail({ row }: { row: DeliveryRow }) {
  const { dispatchedAt, deliveredAt, note } = row.delivery;
  return (
    <>
      {dispatchedAt ? <span className="block text-xs text-slate-500">Left {formatDateTime(dispatchedAt)}</span> : null}
      {deliveredAt ? <span className="block text-xs text-slate-500">Delivered {formatDateTime(deliveredAt)}</span> : null}
      {note ? <span className="block text-xs break-words text-slate-600">{note}</span> : null}
    </>
  );
}

/** Who is to receive it, when that is not the customer. */
function Receiver({ row }: { row: DeliveryRow }) {
  const { contactName, contactPhone } = row.extras ?? {};
  if (!contactName && !contactPhone) return null;
  return (
    <span className="block text-xs break-words text-slate-600">
      Contact: <span className="font-semibold text-ink">{contactName}</span>
      {contactPhone ? (
        <a href={`tel:${contactPhone}`} className={cn("text-brand-700 tabular-nums hover:underline", contactName && "ml-1.5")}>
          {contactPhone}
        </a>
      ) : null}
    </span>
  );
}

function DeliveryCard({ row, index, billing, selected, sending, date, onSelect, onStep }: ItemProps & { row: DeliveryRow; index: number }) {
  const money = collectText(row);
  const steps = stepsFor(row, billing);
  const blocked = steps.find((s) => s.why)?.why;
  return (
    <article
      data-delivery={row.id}
      onClick={() => onSelect(row.id)}
      className={cn("panel flex min-w-0 flex-col gap-3 p-4", selected === row.id && "ring-2 ring-brand-500", index < 8 && "row-enter")}
      style={index < 8 ? ({ "--i": Math.min(index, 6) } as CSSProperties) : undefined}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href={`/orders/${row.ref}`} className="font-semibold text-brand-700 hover:underline">
            {row.orderNo}
          </Link>
          <When row={row} date={date} />
        </div>
        <span className="flex flex-wrap gap-1">
          {row.status !== "confirmed" ? <StatusBadge tone="neutral">Not confirmed</StatusBadge> : null}
          <DeliveryBadge status={row.delivery.status} />
        </span>
      </header>

      <div className="min-w-0">
        <p className="text-base font-semibold break-words">{row.customerName}</p>
        <p className="mt-0.5 text-sm break-words whitespace-pre-line text-slate-700">{row.address || "No address"}</p>
        <Receiver row={row} />
      </div>

      <div className={cn("flex flex-wrap items-baseline justify-between gap-x-3 rounded-control px-3 py-2", TONE_BOX[money.tone])}>
        <span className="text-xs font-medium">{money.hint}</span>
        <span className="text-2xl font-semibold tabular-nums">{money.amount}</span>
      </div>

      <div className="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
        <a href={`tel:${row.phone}`} className={buttonClassName({ variant: "secondary" })}>
          <Phone size={16} /> {row.phone}
        </a>
        {row.address ? (
          <a href={mapsUrl(row.address)} target="_blank" rel="noreferrer" className={buttonClassName({ variant: "secondary" })}>
            <MapPin size={16} /> Directions
          </a>
        ) : null}
      </div>

      <p className="text-sm text-slate-600">
        <span className="font-semibold text-ink">{plural(row.boxes, "box", "boxes")}</span> · {row.summary}
      </p>

      <div className="text-sm">
        <span className="text-slate-500">With: </span>
        {row.delivery.person ? <span className="font-semibold">{row.delivery.person}</span> : <span className="text-slate-500">nobody yet</span>}
        {row.delivery.phone ? (
          <a href={`tel:${row.delivery.phone}`} className="ml-2 text-brand-700 tabular-nums hover:underline">
            {row.delivery.phone}
          </a>
        ) : null}
        <Trail row={row} />
      </div>

      {steps.length ? (
        <div className="mt-auto space-y-1.5">
          <div className="flex flex-wrap gap-2">
            {steps.map((step, i) => (
              <Button
                key={step.act}
                size="lg"
                className={cn("min-w-0 flex-1", step.why && "opacity-60")}
                variant={i === 0 ? "primary" : "secondary"}
                aria-disabled={Boolean(step.why) || undefined}
                loading={step.act === "send" && sending === row.id}
                onClick={() => onStep(row, step)}
              >
                {step.label}
              </Button>
            ))}
          </div>
          {blocked ? <p className="text-xs font-medium text-status-warning-fg">{blocked}</p> : null}
        </div>
      ) : row.delivery.status === "assigned" ? (
        <p className="mt-auto text-xs text-slate-500">Waiting for the office to send it out.</p>
      ) : null}
    </article>
  );
}

function DeliveryTable({ groups, billing, selected, sending, date, onSelect, onStep }: ItemProps & { groups: { status: DeliveryStatus; items: DeliveryRow[] }[] }) {
  const { nav } = useApp();
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer and address</th>
            <th>Items</th>
            <th className="text-right">To collect</th>
            <th>Delivery person</th>
            <th>Actions</th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.status}>
            <tr className="bg-surface-sunken">
              <th colSpan={6} scope="rowgroup" className="px-3 py-0.5 text-left text-xs font-semibold text-slate-600">
                {DELIVERY_STATUS_LABELS[group.status]} · {group.items.length}
              </th>
            </tr>
            {group.items.map((row) => {
            const money = collectText(row);
            const steps = stepsFor(row, billing);
            const blocked = steps.find((s) => s.why)?.why;
            return (
              <tr
                key={row.id}
                data-delivery={row.id}
                aria-selected={selected === row.id}
                className="cursor-pointer"
                onClick={(e) => {
                  onSelect(row.id);
                  if (!(e.target as HTMLElement).closest("a, button")) nav.push(`/orders/${row.ref}`);
                }}
              >
                <td className="font-semibold whitespace-nowrap">
                  <Link href={`/orders/${row.ref}`} className="text-brand-700 hover:underline">
                    {row.orderNo}
                  </Link>
                  <When row={row} date={date} />
                  {row.status !== "confirmed" ? <StatusBadge tone="neutral">Not confirmed</StatusBadge> : null}
                </td>
                <td className="max-w-72 min-w-44">
                  <span className="block font-semibold">{row.customerName}</span>
                  <a href={`tel:${row.phone}`} className="block text-xs text-slate-500 tabular-nums hover:underline">
                    {row.phone}
                  </a>
                  <span className="line-clamp-1 text-xs text-slate-600" title={row.address}>
                    {row.address || "No address"}
                  </span>
                  <Receiver row={row} />
                </td>
                <td className="max-w-52 text-slate-600">
                  <span className="block font-semibold text-ink">{plural(row.boxes, "box", "boxes")}</span>
                  <span className="line-clamp-1 text-xs" title={row.summary}>
                    {row.summary}
                  </span>
                </td>
                <td className="text-right">
                  <span className={cn("inline-block rounded-md px-2 py-0.5 font-semibold whitespace-nowrap tabular-nums", TONE_BOX[money.tone])}>{money.amount}</span>
                  <span className="block text-xs text-slate-500">{money.hint}</span>
                </td>
                <td className="min-w-36">
                  {row.delivery.person ? <span className="block font-semibold">{row.delivery.person}</span> : <span className="block text-slate-400">Nobody yet</span>}
                  {row.delivery.phone ? <span className="block text-xs text-slate-500 tabular-nums">{row.delivery.phone}</span> : null}
                  <Trail row={row} />
                </td>
                <td className="min-w-40">
                  <span className="flex flex-wrap gap-1">
                    {steps.map((step, i) => (
                      <Button key={step.act} size="sm" className={step.why ? "opacity-60" : undefined} variant={i === 0 ? "primary" : "secondary"} aria-disabled={Boolean(step.why) || undefined} loading={step.act === "send" && sending === row.id} title={step.why} onClick={() => onStep(row, step)}>
                        {step.label}
                        <Kbd>{ACT_KEYS[step.act].toUpperCase()}</Kbd>
                      </Button>
                    ))}
                  </span>
                  {blocked ? <span className="mt-1 block text-xs text-status-warning-fg">{blocked}</span> : null}
                </td>
              </tr>
            );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
