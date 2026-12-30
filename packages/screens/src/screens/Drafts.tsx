/** Everything not yet confirmed into an order: half-typed ones on this PC, and drafts saved for everyone. */
import { FilePenLine, Plus, Trash2 } from "lucide-react";
import { errorMessage } from "@hetal/core/client";
import { formatDateTime, formatDay, formatMoney, hasInk, type OrderSummary, type WaitingPage } from "@hetal/core";
import { Button, Card, EmptyState, IconButton, keyLabel, useConfirm, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { newDraftId, unfinished, useUnfinished, type Unfinished } from "../drafts";
import { InkSheet } from "../parts/Ink";
import { plural } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";
import { OrderTable } from "./OrderBook";
import { fresh } from "./OrderForm";

export function DraftsScreen() {
  const { client, nav, user } = useApp();
  const can = useCan();
  const confirm = useConfirm();
  const mine = useUnfinished(user?.id);
  const saved = useQuery(() => client.get<OrderSummary[]>("/api/orders", { view: "drafts" }), []);
  const open = (id: string) => nav.push(`/orders/new/${id}`);
  const toast = useToast();
  const written = useQuery(() => client.get<WaitingPage[]>("/api/written"), []);
  /** One already being typed up is listed with what has been typed, not twice. */
  const beingTyped = new Set(mine.map((entry) => entry.values.writtenRef));
  const waiting = written.data?.filter((page) => !beingTyped.has(page.ref)) ?? [];

  const typeUp = (page: WaitingPage) => {
    const id = newDraftId();
    unfinished.keep({ id, userId: user!.id, savedAt: Date.now(), values: { ...fresh(), written: page.pages, writtenRef: page.ref } });
    open(id);
  };
  const discardPage = async (page: WaitingPage) => {
    if (!(await confirm({ title: "Discard this written order?", message: `What ${page.writtenBy} wrote will be removed without becoming an order.`, confirmLabel: "Discard", tone: "danger" }))) return;
    try {
      await client.delete(`/api/written/${page.ref}`);
      written.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const discard = async (entry: Unfinished) => {
    const name = entry.values.customerName || entry.values.phone || "this order";
    if (await confirm({ title: "Discard this order?", message: entry.values.writtenRef ? `What was typed for ${name} will be removed. The written page stays.` : `What was typed for ${name} will be removed.`, confirmLabel: "Discard", tone: "danger" })) unfinished.drop(entry.id);
  };

  useShortcuts([{ keys: "enter", label: "Continue newest", group: "Drafts", bar: true, disabled: !mine.length || !can("orders.write"), run: () => open(mine[0]!.id) }]);

  return (
    <Page
      wide
      title="Drafts"
      description="Orders still being taken down or waiting to be confirmed."
      actions={
        can("orders.write") ? (
          <Button onClick={() => open(newDraftId())}>
            <Plus size={16} /> New order
          </Button>
        ) : null
      }
    >
      {mine.length ? (
        <section className="mb-4">
          <h2 className="text-base font-semibold">Not saved yet</h2>
          <p className="mt-0.5 mb-3 text-xs text-slate-500">Only on this PC, until the app is closed. Press {keyLabel("ctrl+s")} in the order to save it for everyone.</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {mine.map((entry, i) => {
              const v = entry.values;
              const items = v.lines.filter((l) => l.productId || l.boxTypeId || l.varieties.some((x) => x.productId)).length;
              return (
                <Card key={entry.id} className="row-enter flex items-start gap-3 transition-shadow hover:ring-brand-300" style={{ "--i": Math.min(i, 6) } as React.CSSProperties}>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => open(entry.id)} disabled={!can("orders.write")}>
                    <span className="block truncate font-semibold">{v.customerName || (hasInk(v.written) ? "Written order" : "No name yet")}</span>
                    <span className="block truncate text-sm text-slate-600">
                      {[v.phone, v.requiredDate ? `for ${formatDay(v.requiredDate)}` : "", plural(items, "item"), v.discountPaise ? `${formatMoney(v.discountPaise)} off` : ""].filter(Boolean).join(" · ")}
                    </span>
                    <span className="mt-1 block text-xs text-slate-400">Last typed {formatDateTime(new Date(entry.savedAt))}</span>
                  </button>
                  <IconButton icon={<Trash2 size={16} />} label="Discard" variant="ghost" onClick={() => void discard(entry)} />
                </Card>
              );
            })}
          </div>
        </section>
      ) : null}

      {written.error ? <LoadError message={written.error} onRetry={written.reload} /> : null}
      {waiting.length ? (
        <section className="mb-4">
          <h2 className="text-base font-semibold">Written by hand</h2>
          <p className="mt-0.5 mb-3 text-xs text-slate-500">Waiting to be typed up.</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {waiting.map((page) => (
              <Card key={page.ref} className="flex flex-col gap-2">
                <div className="max-h-44 overflow-hidden">
                  <InkSheet page={page.pages[0]!} />
                </div>
                <p className="text-xs text-slate-500">
                  {page.writtenBy} · {formatDateTime(new Date(page.writtenAt))}
                  {page.pages.length > 1 ? ` · ${plural(page.pages.length, "page")}` : ""}
                </p>
                <div className="mt-auto flex items-center gap-2">
                  {can("orders.write") ? (
                    <>
                      <Button size="sm" onClick={() => typeUp(page)}>
                        Type it in
                      </Button>
                      <IconButton icon={<Trash2 size={16} />} label="Discard" variant="ghost" className="ml-auto" onClick={() => void discardPage(page)} />
                    </>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="mb-3 text-base font-semibold">Saved drafts</h2>
        {saved.error ? <LoadError message={saved.error} onRetry={saved.reload} /> : null}
        {saved.loading ? (
          <Loading />
        ) : saved.data?.length ? (
          <OrderTable orders={saved.data} showDate />
        ) : saved.error ? null : (
          <EmptyState className="panel" icon={FilePenLine} title="No saved drafts" description={`${keyLabel("ctrl+s")} on an order saves it here without confirming it.`} />
        )}
      </section>
    </Page>
  );
}
