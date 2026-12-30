/** One customer: their details, what they buy, what they have paid and still owe, and every change to the record. */
import { useState } from "react";
import { Pencil } from "lucide-react";
import { GST_STATES, PAYMENT_CHANNEL_LABELS, PAYMENT_METHOD_LABELS, formatDateTime, formatDay, formatMoney, timeLabel, todayIso, type CollectionRow, type CustomerDetail, type PaymentPromise } from "@hetal/core";
import { BarList, Button, ChartCard, StatTile, StatusBadge, cn, useShortcuts } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { CustomerForm, customerValues } from "../parts/CustomerForm";
import { AuditList } from "../parts/History";
import { BackButton, Facts, MonthlyChart, OrdersTable, Panel, Section, Tiles, useGoBack } from "../parts/Insights";
import { longDate, plural, rupees } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";

export function CustomerDetailScreen({ customerRef }: { customerRef: string }) {
  const { client } = useApp();
  const goBack = useGoBack("/customers");
  const query = useQuery(() => client.get<CustomerDetail>(`/api/customers/${customerRef}`), [customerRef], ["orders"]);
  useShortcuts([{ keys: "esc", label: "Back", group: "This customer", bar: true, run: goBack }]);

  if (!query.data) {
    return (
      <Page
        wide
        title={
          <span className="flex items-center gap-2">
            <BackButton onClick={goBack} />
            Customer
          </span>
        }
      >
        {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : <Loading />}
      </Page>
    );
  }
  return <Detail data={query.data} error={query.error} onReload={query.reload} onBack={goBack} />;
}

function Detail({ data, error, onReload, onBack }: { data: CustomerDetail; error: string | null; onReload: () => void; onBack: () => void }) {
  const [editing, setEditing] = useState(false);
  const { customer, totals, favourites } = data;
  useShortcuts([{ keys: "e", label: "Edit customer", group: "This customer", bar: true, run: () => setEditing(true) }]);
  const day = (iso: string | null) => (iso ? longDate(iso) : "");
  const business = customer.kind === "business";

  return (
    <Page
      wide
      title={
        <span className="flex flex-wrap items-center gap-2">
          <BackButton onClick={onBack} />
          <span className="min-w-0 break-words">{business && customer.companyName ? customer.companyName : customer.name}</span>
          {business ? <StatusBadge tone="info">Business</StatusBadge> : null}
          {totals.duePaise > 0 ? <StatusBadge tone="warning">Due {formatMoney(totals.duePaise)}</StatusBadge> : null}
        </span>
      }
      description={`${business && customer.companyName ? `${customer.name} · ` : ""}${customer.phone} · customer since ${longDate(customer.createdAt.slice(0, 10))}`}
      actions={
        <Button onClick={() => setEditing(true)}>
          <Pencil size={16} /> Edit details (E)
        </Button>
      }
    >
      {error ? (
        <div className="mb-4">
          <LoadError message={error} onRetry={onReload} />
        </div>
      ) : null}

      <Tiles>
        <StatTile label="Total spent" value={rupees(totals.valuePaise)} hint="Confirmed orders" />
        <StatTile label="Orders" value={totals.orders.toLocaleString("en-IN")} hint={plural(totals.boxes, "box", "boxes")} />
        <StatTile label="Average order" value={rupees(totals.averagePaise)} />
        <StatTile label="Paid" value={rupees(totals.paidPaise)} />
        <StatTile label="Due" value={formatMoney(totals.duePaise)} hint={totals.duePaise > 0 ? "Unpaid on confirmed orders" : "Nothing outstanding"} />
        <StatTile label="Discounts given" value={rupees(totals.discountPaise)} />
      </Tiles>

      <div className="mt-4 grid items-start gap-3 lg:grid-cols-3">
        <Panel title="Details" className="lg:col-span-2">
          <Facts
            facts={[
              ...(business
                ? [
                    { label: "Company", value: customer.companyName ?? "" },
                    { label: "Contact person", value: customer.name },
                  ]
                : []),
              { label: "Mobile", value: customer.phone },
              { label: "Other mobile", value: customer.altPhone },
              { label: "E-mail", value: customer.email },
              { label: "Birthday", value: day(customer.birthday) },
              { label: "Anniversary", value: day(customer.anniversary) },
              { label: "GSTIN", value: customer.gstin },
              { label: "State", value: customer.stateCode ? (GST_STATES[customer.stateCode] ?? customer.stateCode) : "" },
              { label: "First order", value: day(totals.firstDate) },
              { label: "Last order", value: day(totals.lastDate) },
              { label: "Added", value: longDate(customer.createdAt.slice(0, 10)) },
              { label: "Address", value: customer.address, wide: true },
              { label: "Notes", value: customer.notes, wide: true },
            ]}
          />
        </Panel>
        <ChartCard
          title="Favourites"
          description="By boxes bought"
          table={{
            columns: [
              { key: "name", header: "Item" },
              { key: "boxes", header: "Boxes", numeric: true },
              { key: "orders", header: "Orders", numeric: true },
            ],
            rows: favourites.map((f) => ({ key: f.name, cells: { name: f.name, boxes: f.boxes, orders: f.orders } })),
          }}
        >
          <BarList
            ariaLabel="What this customer buys most"
            valueLabel=""
            ranked
            formatValue={(n) => plural(n, "box", "boxes")}
            items={favourites.map((f) => ({ key: f.name, label: f.name, value: f.boxes }))}
            emptyText="Nothing bought yet."
          />
        </ChartCard>
      </div>

      <div className="mt-4">
        <MonthlyChart months={data.months} title="Spending by month" emptyText="No confirmed orders in the last 12 months." />
      </div>

      <Section title="Payment commitments" description="What they have promised to pay, and by when" className="mt-3">
        <Commitments promises={data.promises} />
      </Section>

      <Section title="Orders" description={data.orders.length >= 50 ? "Latest 50" : undefined} className="mt-3">
        <OrdersTable orders={data.orders} noteLabel="Items" amountLabel="Total" empty="No orders yet." />
      </Section>

      <Section title="Payments" className="mt-3">
        <Payments payments={data.payments} />
      </Section>

      <Panel title="Change history" className="mt-3">
        <div className="max-h-96 overflow-y-auto">
          <AuditList entries={data.history} />
        </div>
      </Panel>

      {editing ? <CustomerForm customer={customerValues(customer)} onClose={() => setEditing(false)} onSaved={onReload} /> : null}
    </Page>
  );
}

function PromiseBadge({ promise }: { promise: PaymentPromise }) {
  if (promise.status === "kept") return <StatusBadge tone="success">Kept</StatusBadge>;
  if (promise.status === "cancelled") return <StatusBadge tone="neutral">Cancelled</StatusBadge>;
  const today = todayIso();
  if (promise.dueDate < today) return <StatusBadge tone="error">Overdue</StatusBadge>;
  return promise.dueDate === today ? <StatusBadge tone="warning">Due today</StatusBadge> : <StatusBadge tone="info">Open</StatusBadge>;
}

/** Open commitments first, the soonest at the top; then the closed ones, latest first. */
const byUrgency = (a: PaymentPromise, b: PaymentPromise) => {
  if ((a.status === "open") !== (b.status === "open")) return a.status === "open" ? -1 : 1;
  const when = `${a.dueDate} ${a.dueTime}`.localeCompare(`${b.dueDate} ${b.dueTime}`);
  return a.status === "open" ? when : -when;
};

function Commitments({ promises }: { promises: PaymentPromise[] }) {
  const { nav } = useApp();
  if (!promises.length) return <p className="panel p-4 text-sm text-slate-500">No payment commitments recorded.</p>;
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Due on</th>
            <th className="text-right">Amount</th>
            <th>Order</th>
            <th>Status</th>
            <th>To be followed up by</th>
            <th>Note</th>
            <th className="max-lg:hidden">Recorded</th>
            <th className="max-lg:hidden">Closed</th>
          </tr>
        </thead>
        <tbody>
          {[...promises].sort(byUrgency).map((p) => (
            <tr key={p.id} className="cursor-pointer" onClick={() => nav.push(`/orders/${p.orderRef}`)}>
              <td className="whitespace-nowrap">
                {formatDay(p.dueDate)}
                {p.dueTime ? <span className="block text-xs text-slate-500">{timeLabel(p.dueTime)}</span> : null}
              </td>
              <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(p.amountPaise)}</td>
              <td className="whitespace-nowrap">
                <button type="button" className="font-semibold">
                  {p.orderNo}
                </button>
              </td>
              <td>
                <PromiseBadge promise={p} />
              </td>
              <td className="whitespace-nowrap">{p.assignedName || "Billing desk"}</td>
              <td className="min-w-40 text-slate-600">{p.note || "—"}</td>
              <td className="whitespace-nowrap text-slate-600 max-lg:hidden">
                {formatDateTime(p.createdAt)}
                <span className="block text-xs">{p.createdBy}</span>
              </td>
              <td className="whitespace-nowrap text-slate-600 max-lg:hidden">
                {p.closedAt ? formatDateTime(p.closedAt) : "—"}
                {p.closedBy ? <span className="block text-xs">{p.closedBy}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Payments({ payments }: { payments: CollectionRow[] }) {
  const { nav } = useApp();
  if (!payments.length) return <p className="panel p-4 text-sm text-slate-500">No payments received yet.</p>;
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Received</th>
            <th>Order</th>
            <th>Method</th>
            <th className="text-right">Amount</th>
            <th>Where</th>
            <th className="max-md:hidden">Reference</th>
            <th>Collected by</th>
            <th className="max-lg:hidden">Recorded by</th>
            <th className="max-md:hidden">Handed in</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => {
            const outside = p.channel === "delivery" && !p.handedInAt;
            return (
              <tr key={p.id} className="cursor-pointer" onClick={() => nav.push(`/orders/${p.orderRef}`)}>
                <td className="whitespace-nowrap">{formatDateTime(p.at)}</td>
                <td className="whitespace-nowrap">
                  <button type="button" className="font-semibold">
                    {p.orderNo}
                  </button>
                </td>
                <td>{PAYMENT_METHOD_LABELS[p.method]}</td>
                <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(p.amountPaise)}</td>
                <td className="whitespace-nowrap">{PAYMENT_CHANNEL_LABELS[p.channel]}</td>
                <td className="text-slate-600 max-md:hidden">{p.reference || "—"}</td>
                <td className="whitespace-nowrap">{p.collectedBy || "—"}</td>
                <td className="whitespace-nowrap text-slate-600 max-lg:hidden">{p.recordedBy}</td>
                <td className={cn("whitespace-nowrap max-md:hidden", outside ? "font-semibold text-status-warning-fg" : "text-slate-600")}>{p.handedInAt ? formatDateTime(p.handedInAt) : outside ? "Not yet" : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
