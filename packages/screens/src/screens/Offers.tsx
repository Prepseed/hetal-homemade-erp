/** Offers that apply by themselves between two dates, and the one-off discounts given on single orders. */
import { useRef, useState, type CSSProperties } from "react";
import { BadgePercent, CalendarClock, IndianRupee, Plus, ReceiptText, SearchX, Tag } from "lucide-react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  addDays,
  formatDay,
  formatMoney,
  todayIso,
  type Catalogue,
  type Category,
  type ManualDiscountRow,
  type Offer,
  type OfferDetail,
  type OfferKind,
  type OfferRow,
  type OfferScope,
} from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { BarList, Button, Card, CardHeader, Combobox, EmptyState, Field, Input, Link, Modal, Notice, Picker, SearchInput, SegmentedControl, Skeleton, Spinner, StatCard, StatusBadge, Switch, Tabs, cn, useConfirm, useShortcuts, useToast, type StatusTone, keyLabel } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { ExportMenu, type ExportChoice } from "../parts/ExportControls";
import { FormDialog, hasMouse, moneyText, toPaise, useSave } from "../parts/FormDialog";
import { AuditList } from "../parts/History";
import { PeriodBar, useListPeriod, type ListPeriod } from "../parts/ListPeriod";
import { longDate, plural, presetRange, shortDate } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";

type State = "running" | "upcoming" | "ended" | "off";
const STATES: Record<State, [string, StatusTone]> = { running: ["Running", "success"], upcoming: ["Upcoming", "info"], ended: ["Ended", "neutral"], off: ["Switched off", "warning"] };

function stateOf(offer: Offer, today: string): State {
  if (!offer.isActive) return "off";
  if (offer.endsOn < today) return "ended";
  return offer.startsOn > today ? "upcoming" : "running";
}

const discountText = (offer: Pick<Offer, "kind" | "value">) => (offer.kind === "percent" ? `${offer.value}% off` : `${formatMoney(offer.value)} off a box`);
const SCOPE_LABELS: Record<OfferScope, string> = { all: "All items", category: "Category", product: "One sweet", box: "One box" };
const enter = (i: number) => (i < 12 ? { className: "row-enter", style: { "--i": Math.min(i, 6) } as CSSProperties } : { className: undefined, style: undefined });

/** Everything the server needs to save an offer again, with one thing changed. */
const inputOf = (o: Offer) => ({ name: o.name, code: o.code ?? "", kind: o.kind, value: o.value, scope: o.scope, category: o.category, targetId: o.targetId, startsOn: o.startsOn, endsOn: o.endsOn, isActive: o.isActive });

function useSwitchOffer(onDone: () => void) {
  const { client } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  return async (offer: Offer) => {
    if (offer.isActive) {
      const ok = await confirm({ title: `Switch off "${offer.name}"?`, message: "New orders are no longer discounted. Orders already booked keep their price.", confirmLabel: "Switch off", tone: "danger" });
      if (!ok) return;
    }
    try {
      await client.patch<OfferRow>(`/api/offers/${offer.id}`, { ...inputOf(offer), isActive: !offer.isActive });
      toast.success(offer.isActive ? "Offer switched off" : "Offer switched on");
    } catch (err) {
      toast.error(errorMessage(err));
    }
    onDone();
  };
}

export function OffersScreen() {
  const { client } = useApp();
  const [tab, setTab] = useRemembered<"offers" | "manual">("offers-tab", "offers");
  const period = useListPeriod("offers-manual", "30d");
  /** "new", or the offer being changed. */
  const [editing, setEditing] = useState<Offer | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** Bumped after a change, so an open offer reads its history again. */
  const [version, setVersion] = useState(0);
  const offers = useQuery(() => client.get<OfferRow[]>("/api/offers"), [], ["catalogue", "orders"]);

  const saved = () => {
    offers.reload();
    setVersion((v) => v + 1);
  };
  const switchOffer = useSwitchOffer(saved);
  const addNew = () => {
    setTab("offers");
    setEditing("new");
  };

  useShortcuts([
    { keys: "alt+a", label: "Add offer", group: "Offers", bar: true, run: addNew },
    { keys: "arrowleft", label: "Offers", group: "Offers", run: () => setTab("offers") },
    { keys: "arrowright", label: "One-off discounts", group: "Offers", run: () => setTab("manual") },
  ]);

  const year = presetRange("fy", todayIso());
  const choices: ExportChoice[] = [
    ...(period.problem ? [] : [{ kind: "discounts", label: `Discounts, ${period.span === "today" ? "today" : `${shortDate(period.from)} to ${shortDate(period.to)}`}`, description: "Offers and one-off discounts", params: { from: period.from, to: period.to } } satisfies ExportChoice]),
    { kind: "discounts", label: "Discounts, this financial year", description: `${longDate(year.from)} to ${longDate(year.to)}`, params: { from: year.from, to: year.to } },
  ];

  return (
    <Page
      wide
      title="Offers"
      description="The best running offer applies by itself to each box. One with a coupon code applies only where the code is typed. Offers never add up."
      actions={
        <>
          <ExportMenu group="Offers" choices={choices} />
          <Button onClick={addNew}>
            <Plus size={16} /> Add offer ({keyLabel("alt+a")})
          </Button>
        </>
      }
    >
      <Tabs
        className="mb-4"
        label="Discounts"
        value={tab}
        onChange={(k) => setTab(k as "offers" | "manual")}
        tabs={[
          { key: "offers", label: "Offers", count: offers.data?.length },
          { key: "manual", label: "One-off discounts" },
        ]}
      />
      {tab === "offers" ? (
        <>
          {offers.error ? <LoadError message={offers.error} onRetry={offers.reload} /> : null}
          {offers.loading ? <Loading /> : offers.data ? <OfferList offers={offers.data} onAdd={addNew} onOpen={setOpenId} onEdit={setEditing} onSwitch={(o) => void switchOffer(o)} /> : null}
        </>
      ) : (
        <ManualDiscounts period={period} />
      )}

      {openId ? <OfferPanel id={openId} version={version} onClose={() => setOpenId(null)} onEdit={setEditing} onSwitch={(o) => void switchOffer(o)} /> : null}
      {editing ? <OfferForm offer={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={saved} /> : null}
    </Page>
  );
}

function OfferList({ offers, onAdd, onOpen, onEdit, onSwitch }: { offers: OfferRow[]; onAdd: () => void; onOpen: (id: string) => void; onEdit: (offer: Offer) => void; onSwitch: (offer: Offer) => void }) {
  const today = todayIso();
  const [filter, setFilter] = useRemembered<"all" | State>("offers-state", "all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(0);
  const body = useRef<HTMLTableSectionElement>(null);

  const needle = search.trim().toLowerCase();
  const rows = offers.filter((o) => (filter === "all" || stateOf(o, today) === filter) && (!needle || [o.name, o.targetName, o.code ?? ""].some((text) => text.toLowerCase().includes(needle))));
  const at = Math.min(selected, Math.max(0, rows.length - 1));
  const current = rows[at];
  const move = (by: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, at + by));
    setSelected(next);
    body.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };

  useShortcuts([
    { keys: "arrowdown", label: "Next offer", group: "Offers", run: () => move(1) },
    { keys: "arrowup", label: "Previous offer", group: "Offers", run: () => move(-1) },
    { keys: "enter", label: "Open", group: "Offers", bar: true, disabled: !current, run: () => current && onOpen(current.id) },
    { keys: "e", label: "Edit", group: "Offers", bar: true, disabled: !current, run: () => current && onEdit(current) },
    { keys: "s", label: current?.isActive ? "Switch off" : "Switch on", group: "Offers", bar: true, disabled: !current, run: () => current && onSwitch(current) },
    { keys: "/", label: "Search offers", group: "Offers", run: () => document.querySelector<HTMLInputElement>('input[type="search"]')?.focus() },
  ]);

  if (!offers.length) {
    return (
      <EmptyState
        className="panel"
        icon={Tag}
        title="No offers yet"
        description="Add one for a festival or a season: it applies to new orders between its dates."
        action={
          <Button onClick={onAdd}>
            <Plus size={16} /> Add offer ({keyLabel("alt+a")})
          </Button>
        }
      />
    );
  }

  const count = (state: State) => offers.filter((o) => stateOf(o, today) === state).length;
  const given = offers.reduce((sum, o) => sum + o.savedPaise, 0);
  const chart = [...offers].filter((o) => o.savedPaise > 0).sort((a, b) => b.savedPaise - a.savedPaise);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-4 max-sm:[&_.text-stat]:text-xl">
        <StatCard label="Running today" value={count("running")} hint="Applying to new orders" icon={<BadgePercent />} onClick={() => setFilter("running")} />
        <StatCard label="Upcoming" value={count("upcoming")} hint="Switched on, not started" icon={<CalendarClock />} onClick={() => setFilter("upcoming")} />
        <StatCard label="Given by offers" value={formatMoney(given)} hint="On orders not cancelled, all time" icon={<IndianRupee />} />
        <StatCard label="Times used" value={offers.reduce((sum, o) => sum + o.orders, 0)} hint="Orders, counted once per offer" icon={<ReceiptText />} />
      </div>

      {chart.length ? (
        <Card>
          <CardHeader title="Discount given by each offer" description="Press a bar to open the offer." />
          <BarList
            ariaLabel="Discount given by each offer, most first"
            valueLabel="given"
            maxRows={5}
            formatValue={formatMoney}
            items={chart.map((o) => ({ key: o.id, label: o.name, value: o.savedPaise, detail: `${plural(o.orders, "order")} · ${plural(o.boxes, "box", "boxes")}` }))}
            onSelect={(item) => onOpen(item.key)}
          />
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label="Show"
          size="sm"
          fullWidth
          className="sm:inline-flex sm:w-auto"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "running", label: "Running" },
            { value: "upcoming", label: "Upcoming" },
            { value: "ended", label: "Ended" },
            { value: "off", label: "Off" },
          ]}
        />
        <SearchInput className="w-full sm:ml-auto sm:w-72" label="Search offers" placeholder="Offer, item or coupon" value={search} onChange={setSearch} delay={150} />
      </div>

      {rows.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Offer</th>
                <th>Discount</th>
                <th>Applies to</th>
                <th>Runs</th>
                <th>Status</th>
                <th className="text-right">Orders</th>
                <th className="text-right">Boxes</th>
                <th className="text-right">Given</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody ref={body}>
              {rows.map((o, i) => {
                const [label, tone] = STATES[stateOf(o, today)];
                const look = enter(i);
                return (
                  <tr
                    key={o.id}
                    aria-selected={i === at}
                    className={cn("cursor-pointer", look.className)}
                    style={look.style}
                    onMouseDown={() => setSelected(i)}
                    onClick={(e) => !(e.target as HTMLElement).closest("button") && onOpen(o.id)}
                  >
                    <td className="min-w-40">
                      <span className="block font-semibold">{o.name}</span>
                      {o.code ? <StatusBadge tone="info">Coupon {o.code}</StatusBadge> : null}
                      <span className="block text-xs text-slate-500">
                        {o.createdBy} · {formatDay(o.createdAt.slice(0, 10))}
                      </span>
                    </td>
                    <td className="font-semibold whitespace-nowrap">{discountText(o)}</td>
                    <td>
                      <span className="block">{o.targetName}</span>
                      {o.scope === "all" ? null : <span className="block text-xs text-slate-500">{SCOPE_LABELS[o.scope]}</span>}
                    </td>
                    <td className="whitespace-nowrap">
                      {longDate(o.startsOn)}
                      <span className="block text-xs text-slate-500">to {longDate(o.endsOn)}</span>
                    </td>
                    <td>
                      <StatusBadge tone={tone}>{label}</StatusBadge>
                    </td>
                    <td className="text-right tabular-nums">{o.orders}</td>
                    <td className="text-right tabular-nums">{o.boxes}</td>
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(o.savedPaise)}</td>
                    <td>
                      <span className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => onEdit(o)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => onSwitch(o)}>
                          {o.isActive ? "Switch off" : "Switch on"}
                        </Button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState className="panel" icon={SearchX} title="No offer matches" description="Change the filter or the search." />
      )}
    </div>
  );
}

function OfferPanel({ id, version, onClose, onEdit, onSwitch }: { id: string; version: number; onClose: () => void; onEdit: (offer: Offer) => void; onSwitch: (offer: Offer) => void }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<OfferDetail>(`/api/offers/${id}`), [id, version], ["catalogue", "orders"]);
  const offer = query.data;
  const state = offer ? STATES[stateOf(offer, todayIso())] : null;

  return (
    <Modal open onClose={onClose} size="xl" title={offer?.name ?? "Offer"}>
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {!offer ? (
        query.error ? null : <Skeleton className="h-48 w-full" />
      ) : (
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
            {(
              [
                ["Discount", discountText(offer)],
                ["Coupon", offer.code || "None: applies by itself"],
                ["Applies to", offer.targetName],
                ["From", formatDay(offer.startsOn)],
                ["To", formatDay(offer.endsOn)],
                ["Orders", offer.orders],
                ["Boxes", offer.boxes],
                ["Discount given", formatMoney(offer.savedPaise)],
                ["Added by", offer.createdBy],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className="font-semibold break-words">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="flex flex-wrap items-center gap-2">
            {state ? <StatusBadge tone={state[1]}>{state[0]}</StatusBadge> : null}
            <span className="flex-1" />
            <Button size="sm" variant="secondary" onClick={() => onEdit(offer)}>
              Edit
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onSwitch(offer)}>
              {offer.isActive ? "Switch off" : "Switch on"}
            </Button>
          </div>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Orders that used it</h3>
            {offer.usedBy.length ? (
              <div className="table-card max-h-72 overflow-y-auto">
                <table className="table-quiet">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Needed</th>
                      <th>Customer</th>
                      <th className="text-right">Boxes</th>
                      <th className="text-right">Discount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {offer.usedBy.map((u) => (
                      <tr key={u.orderRef}>
                        <td className="whitespace-nowrap">
                          <Link href={`/orders/${u.orderRef}`} className="font-semibold text-brand-700 hover:underline">
                            {u.orderNo}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap">{formatDay(u.date)}</td>
                        <td>{u.customerName}</td>
                        <td className="text-right tabular-nums">{u.boxes}</td>
                        <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(u.savedPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">No order has used it yet.</p>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">History</h3>
            <AuditList entries={offer.history} />
          </section>
        </div>
      )}
    </Modal>
  );
}

function OfferForm({ offer, onClose, onSaved }: { offer: Offer | null; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const catalogue = useQuery(() => client.get<Catalogue>("/api/catalogue"), [], ["catalogue"]);
  const today = todayIso();
  const [name, setName] = useState(offer?.name ?? "");
  const [code, setCode] = useState(offer?.code ?? "");
  const [kind, setKind] = useState<OfferKind>(offer?.kind ?? "percent");
  const [value, setValue] = useState(offer ? String(offer.kind === "percent" ? offer.value : offer.value / 100) : "");
  const [scope, setScope] = useState<OfferScope>(offer?.scope ?? "all");
  const [category, setCategory] = useState<Category | null>(offer?.category ?? null);
  const [targetId, setTargetId] = useState<string | null>(offer?.targetId ?? null);
  const [startsOn, setStartsOn] = useState(offer?.startsOn ?? today);
  const [endsOn, setEndsOn] = useState(offer?.endsOn ?? addDays(today, 6));
  const [isActive, setActive] = useState(offer?.isActive ?? true);

  const percent = kind === "percent" ? Number(value) || 0 : 0;
  const stored = kind === "percent" ? (Number.isInteger(percent) ? percent : 0) : toPaise(value);
  const items = scope === "box" ? (catalogue.data?.boxTypes ?? []) : (catalogue.data?.products ?? []);
  const options = items.filter((item) => item.isActive || item.id === targetId).map((item) => ({ value: item.id, label: item.name, code: "code" in item ? item.code : undefined }));
  const target = options.find((o) => o.value === targetId);
  const valueError = kind === "percent" && value && (stored < 1 || stored > 90) ? "A whole number from 1 to 90" : fields.value;
  const datesWrong = Boolean(startsOn && endsOn && startsOn > endsOn);
  const incomplete = name.trim().length < 2 || !stored || (kind === "percent" && stored > 90) || !startsOn || !endsOn || datesWrong || (scope === "category" && !category) || ((scope === "product" || scope === "box") && !target);
  const appliesTo = scope === "all" ? "everything" : scope === "category" ? (category ? CATEGORY_LABELS[category] : "…") : (target?.label ?? "…");

  const submit = () => {
    const body = {
      name: name.trim(),
      code,
      kind,
      value: stored,
      scope,
      category: scope === "category" ? category : null,
      targetId: scope === "product" || scope === "box" ? targetId : null,
      startsOn,
      endsOn,
      isActive,
    };
    void save(
      async () => {
        if (offer) await client.patch<OfferRow>(`/api/offers/${offer.id}`, body);
        else await client.post<OfferRow>("/api/offers", body);
        onSaved();
        onClose();
      },
      offer ? "Offer saved" : "Offer added",
    );
  };

  return (
    <FormDialog title={offer ? `Edit: ${offer.name}` : "Add offer"} submit={offer ? "Save offer" : "Add offer"} size="lg" busy={busy} error={error ?? catalogue.error} disabled={incomplete} onClose={onClose} onSubmit={submit}>
      <Field label="Name" htmlFor="offer-name" error={fields.name}>
        <Input id="offer-name" autoFocus={hasMouse()} maxLength={80} placeholder="Diwali week" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Coupon code" htmlFor="offer-code" optional error={fields.code} hint={code ? "Applies only to a bill or order where this code is typed" : "Blank: the offer applies by itself"}>
        <Input id="offer-code" maxLength={16} autoComplete="off" spellCheck={false} className="uppercase" placeholder="DIWALI10" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""))} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind of discount">
          <SegmentedControl
            label="Kind of discount"
            fullWidth
            value={kind}
            onChange={(next) => {
              setKind(next);
              setValue("");
            }}
            options={[
              { value: "percent", label: "Percent" },
              { value: "amount", label: "Rupees a box" },
            ]}
          />
        </Field>
        <Field label={kind === "percent" ? "Percent off" : "Rupees off each box"} htmlFor="offer-value" error={valueError}>
          <Input id="offer-value" inputMode="decimal" value={value} onChange={(e) => setValue(moneyText(e.target.value))} />
        </Field>
      </div>
      <Field label="Applies to">
        <SegmentedControl
          label="Applies to"
          fullWidth
          value={scope}
          onChange={(next) => {
            setScope(next);
            setTargetId(null);
          }}
          options={[
            { value: "all", label: "All" },
            { value: "category", label: "Category" },
            { value: "product", label: "Sweet" },
            { value: "box", label: "Box" },
          ]}
        />
      </Field>
      {scope === "category" ? (
        <Field label="Category" htmlFor="offer-category" error={fields.category}>
          <Combobox mode="type" id="offer-category" aria-label="Category" placeholder="Type to choose" value={category} options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))} onChange={(v) => setCategory(v as Category)} />
        </Field>
      ) : null}
      {scope === "product" || scope === "box" ? (
        <Field label={scope === "box" ? "Box" : "Sweet"} htmlFor="offer-target" error={fields.targetId}>
          <Combobox mode="type" key={scope} id="offer-target" aria-label={scope === "box" ? "Box" : "Sweet"} placeholder={catalogue.loading ? "Loading…" : "Type to choose"} value={targetId} options={options} onChange={setTargetId} />
        </Field>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From" htmlFor="offer-from" error={fields.startsOn}>
          <Picker id="offer-from" aria-label="From" clearable={false} value={startsOn} onChange={setStartsOn} />
        </Field>
        <Field label="To (that day included)" htmlFor="offer-to" error={datesWrong ? "Before the start date" : fields.endsOn}>
          <Picker id="offer-to" aria-label="To" clearable={false} value={endsOn} onChange={setEndsOn} />
        </Field>
      </div>
      <Switch checked={isActive} onChange={setActive} label="Switched on" />
      {!incomplete ? (
        <Notice tone={isActive ? "info" : "neutral"}>
          {discountText({ kind, value: stored })} {appliesTo}, on orders booked {startsOn === endsOn ? `on ${formatDay(startsOn)}` : `from ${formatDay(startsOn)} to ${formatDay(endsOn)}`}
          {code ? `, where the coupon ${code} is typed` : ""}.
          {isActive ? "" : " It is switched off, so it applies to nothing."}
        </Notice>
      ) : null}
    </FormDialog>
  );
}

function ManualDiscounts({ period }: { period: ListPeriod }) {
  const { client } = useApp();
  const query = useQuery(() => (period.problem ? Promise.resolve(null) : client.get<ManualDiscountRow[]>("/api/offers/manual", { from: period.from, to: period.to })), [period.from, period.to]);
  const rows = period.problem ? [] : (query.data ?? []);
  const total = rows.reduce((sum, r) => sum + r.discountPaise, 0);
  const people = new Map<string, { paise: number; orders: number }>();
  for (const r of rows) {
    const held = people.get(r.by) ?? { paise: 0, orders: 0 };
    people.set(r.by, { paise: held.paise + r.discountPaise, orders: held.orders + 1 });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <PeriodBar period={period} group="Offers" />
        {query.loading ? <Spinner size="sm" /> : null}
      </div>
      <p className="text-xs text-slate-500">Discounts given by hand on a single order, by the date the order is needed.</p>
      {period.problem ? <Notice tone="warning">{period.problem}</Notice> : null}
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {query.loading ? (
        <Loading />
      ) : rows.length ? (
        <>
          <div className="grid gap-3 lg:grid-cols-3">
            <div className="grid gap-3 min-[360px]:grid-cols-2 lg:grid-cols-1 max-sm:[&_.text-stat]:text-xl">
              <StatCard label="Given by hand" value={formatMoney(total)} hint={period.label} icon={<IndianRupee />} />
              <StatCard label="Orders discounted" value={rows.length} hint={`${formatMoney(Math.round(total / rows.length))} on average`} icon={<ReceiptText />} />
            </div>
            <Card className="lg:col-span-2">
              <CardHeader title="Who gave them" />
              <BarList
                ariaLabel="One-off discounts by the person who gave them, most first"
                valueLabel="given"
                maxRows={5}
                formatValue={formatMoney}
                items={[...people].sort((a, b) => b[1].paise - a[1].paise).map(([by, p]) => ({ key: by, label: by, value: p.paise, detail: plural(p.orders, "order") }))}
              />
            </Card>
          </div>
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Needed</th>
                  <th>Customer</th>
                  <th className="text-right">Discount</th>
                  <th>Reason</th>
                  <th>Given by</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.orderRef} {...enter(i)}>
                    <td className="whitespace-nowrap">
                      <Link href={`/orders/${r.orderRef}`} className="font-semibold text-brand-700 hover:underline">
                        {r.orderNo}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap">{formatDay(r.date)}</td>
                    <td className="min-w-36">{r.customerName}</td>
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(r.discountPaise)}</td>
                    <td className="min-w-40 text-slate-600">{r.reason || "—"}</td>
                    <td className="whitespace-nowrap">{r.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : query.error || period.problem ? null : (
        <EmptyState className="panel" icon={Tag} title="No one-off discounts in this period" description="They are given on an order, with a reason." />
      )}
    </div>
  );
}
