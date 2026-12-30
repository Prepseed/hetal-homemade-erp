/** Work queues: what each person has left to do, from drafts through to handover. */
import { useEffect, useState } from "react";
import { CircleCheck, Printer } from "lucide-react";
import { addDays, todayIso, type OrderDetail, type OrderSummary, type Settings } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, EmptyState, PrintSheet, SegmentedControl, Tabs, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { SalesOrderPrint } from "../parts/prints";
import { LoadError, Loading, Page } from "../parts/shared";
import { OrderTable } from "./OrderBook";

const TABS = [
  ["drafts", "Drafts", "Nothing is waiting to be confirmed."],
  ["held", "On hold", "No unclear orders."],
  ["approvals", "Approvals", "No late requests waiting."],
  ["toPack", "Packing", "Everything due is packed."],
  ["toCheck", "Final check", "Nothing waits for the checker."],
  ["toBill", "Billing", "Nothing to bill."],
  ["toHandOver", "Handover", "Nothing waits to leave."],
  ["reprint", "Reprint", "Every printout is current."],
] as const;

type Tab = (typeof TABS)[number][0];
const FLOOR: Tab[] = ["toPack", "toCheck", "toBill", "toHandOver"];

/** "Due by today", and just "Today" on a phone. */
function DueLabel({ text }: { text: string }) {
  return (
    <>
      <span className="max-sm:hidden">Due by {text}</span>
      <span className="capitalize sm:hidden">{text}</span>
    </>
  );
}

export function FloorScreen() {
  const { client, nav } = useApp();
  const toast = useToast();
  const [tab, setTab] = useRemembered<Tab>("floor-tab", "toPack");
  const [due, setDue] = useRemembered<"today" | "tomorrow" | "all">("floor-due", "tomorrow");
  const [batch, setBatch] = useState<{ orders: OrderDetail[]; settings: Settings } | null>(null);
  const today = todayIso();

  const wanted = new URLSearchParams(nav.search).get("tab") as Tab | null;
  useEffect(() => {
    if (wanted && TABS.some((t) => t[0] === wanted)) setTab(wanted);
  }, [wanted, setTab]);

  // Billing and handover queues for work done ahead of time come from the same "due by" range.
  const to = FLOOR.includes(tab) && due !== "all" ? (due === "today" ? today : addDays(today, 1)) : undefined;
  const query = useQuery(() => client.get<OrderSummary[]>("/api/orders", { view: tab, from: addDays(today, -7), to }), [tab, to]);
  const orders = query.data ?? [];
  const index = TABS.findIndex((t) => t[0] === tab);

  const printAll = async () => {
    try {
      const settings = await client.get<Settings>("/api/settings");
      const list = await Promise.all(orders.map((o) => client.get<OrderDetail>(`/api/orders/${o.id}`)));
      setBatch({ orders: list, settings });
      for (const o of list) await client.post(`/api/orders/${o.id}/actions`, { action: "printed" });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  useShortcuts([
    { keys: "arrowleft", label: "Previous queue", group: "Queues", bar: true, run: () => setTab(TABS[(index - 1 + TABS.length) % TABS.length]![0]) },
    { keys: "arrowright", label: "Next queue", group: "Queues", bar: true, run: () => setTab(TABS[(index + 1) % TABS.length]![0]) },
    { keys: "ctrl+p", label: "Print all in queue", group: "Queues", bar: true, disabled: !orders.length, run: () => void printAll() },
  ]);

  return (
    <Page
      wide
      title="Packing and dispatch"
      actions={
        <Button variant="secondary" disabled={!orders.length} onClick={() => void printAll()}>
          <Printer size={16} /> Print these orders ({orders.length})
        </Button>
      }
    >
      <Tabs tabs={TABS.map(([key, label]) => ({ key, label }))} value={tab} onChange={(k) => setTab(k as Tab)} label="Queue" />
      {FLOOR.includes(tab) ? (
        <div className="my-4">
          <SegmentedControl
            label="Due"
            value={due}
            onChange={setDue}
            options={[
              { value: "today", label: <DueLabel text="today" /> },
              { value: "tomorrow", label: <DueLabel text="tomorrow" /> },
              {
                value: "all",
                label: (
                  <span>
                    All<span className="max-sm:hidden"> upcoming</span>
                  </span>
                ),
              },
            ]}
          />
        </div>
      ) : (
        <div className="h-4" />
      )}
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {query.loading ? <Loading /> : orders.length ? <OrderTable orders={orders} showDate /> : query.error ? null : <EmptyState className="panel" icon={CircleCheck} title={TABS[index]![2]} />}
      {batch ? (
        <PrintSheet name="Order sheets" onDone={() => setBatch(null)}>
          {batch.orders.map((o) => (
            <SalesOrderPrint key={o.id} order={o} settings={batch.settings} />
          ))}
        </PrintSheet>
      ) : null}
    </Page>
  );
}
