/** The register, replaced: every order under the date it is needed, with what is still outstanding. */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CalendarDays, Plus, SearchX } from "lucide-react";
import { addDays, formatDay, formatMoney, relativeDay, todayIso, type OrderSummary, timeLabel } from "@hetal/core";
import { Button, EmptyState, SearchInput, SegmentedControl, cn, keyLabel, useContextMenu, useShortcuts } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { ExportMenu } from "../parts/ExportControls";
import { plural, shortDate } from "../parts/period";
import { DayPicker, DeliveryNote, Flags, LoadError, Loading, OrderBadge, Page, StageStrip } from "../parts/shared";

export function OrderTable({ orders, showDate }: { orders: OrderSummary[]; showDate?: boolean }) {
  const { nav, platform } = useApp();
  const can = useCan();
  const [selected, setSelected] = useState(0);
  const body = useRef<HTMLTableSectionElement>(null);
  const { openMenu, menu } = useContextMenu();
  const at = Math.min(selected, Math.max(0, orders.length - 1));
  const current = orders[at];

  const open = (o: OrderSummary, action = "") => nav.push(`/orders/${o.ref}${action}`);
  const move = (step: number) => setSelected(Math.max(0, Math.min(orders.length - 1, at + step)));

  // Follow the selection only when it moves: on arrival the page stays at the top (on Today this table sits below the fold).
  const followed = useRef(at);
  useEffect(() => {
    if (followed.current === at) return;
    followed.current = at;
    body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at]);

  useShortcuts([
    { keys: "arrowdown", label: "Next order", group: "Order list", run: () => move(1) },
    { keys: "arrowup", label: "Previous order", group: "Order list", run: () => move(-1) },
    { keys: "enter", label: "Open", group: "Order list", bar: true, disabled: !current, run: () => current && open(current) },
    { keys: "e", label: "Edit", group: "Order list", bar: true, disabled: !current || !can("orders.write"), run: () => current && open(current, "/edit") },
    { keys: "p", label: "Print order", group: "Order list", bar: true, disabled: !current, run: () => current && open(current, "?do=print") },
  ]);

  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Order</th>
            {showDate ? <th className="max-sm:hidden">Needed</th> : null}
            <th>Customer</th>
            <th className="max-lg:hidden">Items</th>
            <th className="text-right max-md:hidden">Boxes</th>
            <th className="text-right">Amount</th>
            <th>Status</th>
            <th className="hidden 2xl:table-cell">Delivery</th>
            <th className="max-md:hidden">Outstanding</th>
          </tr>
        </thead>
        <tbody ref={body}>
          {orders.map((o, i) => (
            <tr
              key={o.id}
              aria-selected={i === at}
              onClick={() => open(o)}
              onMouseDown={() => setSelected(i)}
              onContextMenu={(e) => {
                setSelected(i);
                openMenu(e, [
                  { label: "Open", keys: "Enter", run: () => open(o) },
                  { label: "Open in new window", run: () => platform.openWindow(`/orders/${o.ref}`) },
                  { label: "Edit", keys: "E", disabled: !can("orders.write") || o.status === "cancelled" || o.stages.handover !== "pending", run: () => open(o, "/edit") },
                  { label: "Print Sales Order", keys: "P", run: () => open(o, "?do=print") },
                  { label: "Copy mobile number", run: () => void navigator.clipboard.writeText(o.phone) },
                  { label: "Copy order number", run: () => void navigator.clipboard.writeText(o.orderNo) },
                ]);
              }}
              className={cn("cursor-pointer", i < 12 && "row-enter")}
              style={i < 12 ? ({ "--i": Math.min(i, 6) } as CSSProperties) : undefined}
            >
              <td className="font-semibold whitespace-nowrap">
                {o.orderNo}
                <span className="block text-xs font-normal text-slate-500">{timeLabel(o.requiredTime) || (o.fulfilment === "pickup" ? "Pickup" : "Delivery")}</span>
                {showDate ? <span className="block text-xs font-normal text-slate-500 sm:hidden">{shortDate(o.requiredDate)}</span> : null}
                <span className="block text-xs font-normal text-slate-500 md:hidden">{plural(o.boxes, "box", "boxes")}</span>
              </td>
              {showDate ? (
                <td className="whitespace-nowrap max-sm:hidden">
                  <span className="2xl:hidden">{shortDate(o.requiredDate)}</span>
                  <span className="max-2xl:hidden">{formatDay(o.requiredDate)}</span>
                </td>
              ) : null}
              <td>
                <span className="block font-medium sm:min-w-36">{o.customerName}</span>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                  <span>
                    {o.phone}
                    {o.fulfilment === "pickup" ? " · Pickup" : <span className="max-2xl:hidden"> · Delivery</span>}
                  </span>
                  {o.fulfilment === "delivery" ? (
                    <span className="2xl:hidden">
                      <DeliveryNote order={o} />
                    </span>
                  ) : null}
                </span>
                {o.extras?.contactName || o.extras?.contactPhone ? (
                  <span className="block text-xs text-slate-600">Contact: {[o.extras.contactName, o.extras.contactPhone].filter(Boolean).join(" · ")}</span>
                ) : null}
              </td>
              <td className="max-w-48 text-slate-600 max-lg:hidden 2xl:max-w-64">
                <span className="line-clamp-2" title={o.summary}>
                  {o.summary}
                </span>
              </td>
              <td className="text-right font-semibold tabular-nums max-md:hidden">{o.boxes}</td>
              <td className="text-right whitespace-nowrap tabular-nums">
                {formatMoney(o.totalPaise)}
                {o.discountPaise ? <span className="block text-xs text-slate-500">after {formatMoney(o.discountPaise)} off</span> : null}
                {o.status !== "cancelled" && o.totalPaise ? (
                  <span className={cn("block text-xs", o.paidPaise >= o.totalPaise ? "text-status-success-fg" : "text-slate-500")}>
                    {o.paidPaise >= o.totalPaise ? "Paid" : o.paidPaise ? `${formatMoney(o.totalPaise - o.paidPaise)} due` : "Not paid"}
                  </span>
                ) : null}
                {o.extras?.paymentDueDate && o.status !== "cancelled" && o.paidPaise < o.totalPaise ? (
                  <span className={cn("block text-xs", o.extras.paymentDueDate < todayIso() ? "font-semibold text-status-error-fg" : "text-slate-500")}>pay by {shortDate(o.extras.paymentDueDate)}</span>
                ) : null}
              </td>
              <td>
                <span className="flex flex-wrap gap-1">
                  <OrderBadge order={o} />
                  <Flags order={o} />
                </span>
              </td>
              <td className="hidden 2xl:table-cell">{o.fulfilment === "delivery" ? <DeliveryNote order={o} /> : <span className="text-slate-400">—</span>}</td>
              <td className="max-md:hidden">
                <StageStrip order={o} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {menu}
    </div>
  );
}

export function OrderBookScreen() {
  const { client, nav } = useApp();
  const can = useCan();
  const today = todayIso();
  const params = new URLSearchParams(nav.search);
  const fromUrl = params.get("date");
  const searchFromUrl = params.get("search") ?? "";
  const [date, setDate] = useRemembered("book-date", today);
  const [fulfilment, setFulfilment] = useRemembered<"all" | "pickup" | "delivery">("book-kind", "all");
  const [search, setSearch] = useState(searchFromUrl);

  useEffect(() => {
    if (fromUrl) setDate(fromUrl);
  }, [fromUrl, setDate]);
  useEffect(() => {
    if (searchFromUrl) setSearch(searchFromUrl);
  }, [searchFromUrl]);

  const query = useQuery(
    () => client.get<OrderSummary[]>("/api/orders", search ? { search } : { date, fulfilment: fulfilment === "all" ? undefined : fulfilment }),
    [date, fulfilment, search],
  );
  const orders = query.data ?? [];

  useShortcuts([
    { keys: "arrowleft", label: "Previous day", group: "Order book", bar: true, run: () => setDate(addDays(date, -1)) },
    { keys: "arrowright", label: "Next day", group: "Order book", bar: true, run: () => setDate(addDays(date, 1)) },
    { keys: "t", label: "Today", group: "Order book", bar: true, run: () => setDate(today) },
    { keys: "/", label: "Search orders", group: "Order book", run: () => document.querySelector<HTMLInputElement>('input[type="search"], input[aria-label="Search orders"]')?.focus() },
  ]);

  const boxes = orders.reduce((s, o) => s + o.boxes, 0);
  return (
    <Page
      wide
      title="Order book"
      description={search ? `${orders.length} orders match "${search}" on any date` : `${relativeDay(date)}: ${orders.length} orders, ${boxes} boxes`}
      actions={
        <>
          <ExportMenu
            group="Order book"
            choices={[
              { kind: "orders", label: `Orders for ${shortDate(date)}`, description: "One row for each order needed that day", params: { from: date, to: date } },
              { kind: "items", label: `Items for ${shortDate(date)}`, description: "What was ordered, line by line", params: { from: date, to: date } },
              { kind: "orders", label: "Orders for 7 days", description: `${shortDate(date)} to ${shortDate(addDays(date, 6))}`, params: { from: date, to: addDays(date, 6) } },
            ]}
          />
          {can("orders.write") ? (
            <Button onClick={() => nav.push("/orders/new")}>
              <Plus size={16} /> New order ({keyLabel("f2")})
            </Button>
          ) : null}
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <DayPicker date={date} onChange={setDate} />
        <SegmentedControl
          label="Fulfilment"
          value={fulfilment}
          onChange={setFulfilment}
          options={[
            { value: "all", label: "All" },
            { value: "pickup", label: "Pickup" },
            { value: "delivery", label: "Delivery" },
          ]}
        />
        <SearchInput className="w-full sm:ml-auto sm:w-72" label="Search orders" placeholder="Name, order no, mobile or last 4" value={search} onChange={setSearch} />
      </div>
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {query.loading ? (
        <Loading />
      ) : orders.length ? (
        <OrderTable orders={orders} showDate={Boolean(search)} />
      ) : query.error ? null : (
        <EmptyState className="panel" icon={search ? SearchX : CalendarDays} title={search ? "No order matches" : "No orders for this day"} description={search ? "Try the full mobile number or the order number." : `Press ${keyLabel("f2")} to book one.`} />
      )}
    </Page>
  );
}
