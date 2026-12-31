/** One order: where it stands, the single next step, its money, delivery, price check and history. */
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Pencil, Plus, Printer, Undo2 } from "lucide-react";
import { errorMessage } from "@hetal/core/client";
import { formatDay, formatMoney, relativeDay, type AvailabilityRow, type Catalogue, type InvoiceDoc, type OrderAction, type OrderDetail, type PaymentPromise, type SalesReturnable, type Settings, timeLabel } from "@hetal/core";
import { Button, Card, CardHeader, IconButton, Notice, PrintSheet, StatusBadge, keyLabel, useConfirm, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { BY_HAND_KEYS, PriceDialog } from "../parts/byHand";
import { AssignDialog, DeliveredDialog, NotDeliveredDialog } from "../parts/DeliveryDialogs";
import { OrderFilesCard } from "../parts/OrderFiles";
import { PromiseDialog } from "../parts/PromiseDialog";
import { OrderActionDialog, type ActionKind } from "../parts/actions";
import { PortalCard } from "../parts/Compliance";
import { InkSheet } from "../parts/Ink";
import { InvoiceDocument, OrderPaper, PAPER_TITLES, type InvoiceFormat, type OrderPaperKind } from "../parts/InvoiceDocument";
import { stockCover } from "../parts/LineEditor";
import { Commitments, CustomerCard, DeliveryPanel, HistoryCard, ItemsTable, Payments, PriceCheckSection } from "../parts/orderSections";
import { SalesReturnDialog } from "../parts/ReturnDialog";
import { SalesNotes, useNotePrint } from "../parts/ReturnNotes";
import { SalesOrderPrint } from "../parts/prints";
import { Flags, LoadError, Loading, OrderBadge, Page, StageStrip, dueAtDoor } from "../parts/shared";

interface Step {
  key: string;
  label: string;
  run: () => void;
}

type Open = ActionKind | "assign" | "delivered" | "not-delivered";

export function OrderDetailScreen({ orderRef }: { orderRef: string }) {
  const { client, nav } = useApp();
  const query = useQuery(
    async () => {
      const [order, settings] = await Promise.all([client.get<OrderDetail>(`/api/orders/${orderRef}`), client.get<Settings>("/api/settings")]);
      return { order, settings };
    },
    [orderRef],
  );
  if (query.error && !query.data) {
    return (
      <Page title="Order">
        <LoadError message={query.error} onRetry={query.reload} />
      </Page>
    );
  }
  if (!query.data) {
    return (
      <Page title="Order">
        <Loading />
      </Page>
    );
  }
  return <Detail key={orderRef} {...query.data} wanted={new URLSearchParams(nav.search).get("do")} onChange={(order) => query.set({ ...query.data!, order })} onReload={query.reload} />;
}

function Detail({ order, settings, wanted, onChange, onReload }: { order: OrderDetail; settings: Settings; wanted: string | null; onChange: (order: OrderDetail) => void; onReload: () => void }) {
  const { client, nav, user } = useApp();
  const can = useCan();
  const toast = useToast();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<Open | null>(null);
  /** The commitment dialog: a new one, or one being moved to another date. */
  const [promising, setPromising] = useState<{ promise?: PaymentPromise } | null>(null);
  const [printing, setPrinting] = useState<"order" | { doc: InvoiceDoc; format: InvoiceFormat } | { doc: InvoiceDoc; paper: OrderPaperKind } | null>(null);
  const [repricing, setRepricing] = useState(false);
  /** A counter bill is already paid for and taken: it has no packing or delivery to go through. */
  const counter = order.channel === "pos";

  const act = useCallback(
    async (action: OrderAction, success?: string) => {
      try {
        onChange(await client.post<OrderDetail>(`/api/orders/${order.id}/actions`, action));
        if (success) toast.success(success);
      } catch (err) {
        toast.error(errorMessage(err));
      }
    },
    [client, order.id, onChange, toast],
  );

  const print = () => {
    setPrinting("order");
    void act({ action: "printed" });
  };

  // Fetched at the moment of printing: the paper is the invoice as it was issued.
  const printInvoice = async (format: InvoiceFormat) => {
    try {
      setPrinting({ doc: await client.get<InvoiceDoc>(`/api/orders/${order.id}/invoice`), format });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  // Quotation, proforma or challan: worked out from the order as it stands.
  const printPaper = async (paper: OrderPaperKind) => {
    try {
      setPrinting({ doc: await client.get<InvoiceDoc>(`/api/orders/${order.id}/paper`), paper });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  // Deep links from the order list and the order form: "?do=confirm", "?do=print".
  useEffect(() => {
    if (!wanted) return;
    // Drop only the query: changing the path would remount the screen and close the dialog opened here.
    nav.replace(nav.path);
    if (wanted === "print" && !counter) print();
    if (wanted === "confirm" && order.status === "draft" && !counter) setDialog("confirm");
  }, [wanted]);

  const s = order.stages;
  const cancelled = order.status === "cancelled";
  const open = !cancelled && s.handover === "pending";
  const live = order.status === "confirmed" && open;
  const checked = live && s.check === "passed";
  const balance = order.totalPaise - order.paidPaise;

  const delivery = order.fulfilment === "delivery";
  const deliveryStatus = delivery ? (order.delivery?.status ?? order.deliveryStatus ?? "unassigned") : null;
  /** May leave the shop, and be delivered, with money still due. */
  const collects = delivery && order.collectOnDelivery;
  const canAssign = delivery && !cancelled && can("billing") && deliveryStatus !== "delivered";
  const canDispatch = checked && s.invoice === "done" && (balance <= 0 || collects) && !order.needsApproval && can("billing");
  const onTheWay = order.status === "confirmed" && deliveryStatus === "out" && can("delivery");
  // Payment opens after the final check and stays open once the order has left.
  const canPay = order.status === "confirmed" && s.check === "passed" && balance > 0 && can("billing");
  const canPromise = !cancelled && !counter && balance > 0 && (can("orders.write") || can("billing"));

  // Whether finished stock covers each item, for an order still to be handed over.
  const stock = useQuery(
    async () => {
      if (!open || counter) return null;
      const [catalogue, rows] = await Promise.all([client.get<Catalogue>("/api/catalogue"), client.get<AvailabilityRow[]>("/api/stock/availability")]);
      return { catalogue, rows };
    },
    [open, counter],
    ["stock", "orders", "catalogue"],
  );
  const cover = stock.data ? stockCover(order.lines, stock.data.catalogue, stock.data.rows, order.requiredDate, order.status === "confirmed" ? order : undefined) : undefined;

  // What can come back, once a billed order has left, and the credit notes already given.
  const gone = order.status === "confirmed" && s.handover !== "pending" && Boolean(order.invoice);
  const returns = useQuery(async () => (gone ? client.get<SalesReturnable>(`/api/orders/${order.id}/returns`) : null), [order.id, gone, order.paidPaise]);
  const canReturn = gone && Boolean(returns.data) && !returns.data!.blocked && (can("billing") || (counter && can("pos")));
  const [returning, setReturning] = useState(false);
  const note = useNotePrint();

  let steps: Step[] = [];
  if (open && (order.status === "draft" || (order.status === "awaiting_approval" && !order.needsApproval)) && can("orders.confirm")) steps.push({ key: "c", label: "Confirm order", run: () => setDialog("confirm") });
  if (open && order.status === "on_hold" && can("orders.write")) steps.push({ key: "r", label: "Release hold", run: () => setDialog("release") });
  if (open && order.needsApproval && order.status !== "draft" && order.status !== "on_hold") {
    if (!order.productionApproval && can("approve.production")) steps.push({ key: "a", label: "Approve: production", run: () => void act({ action: "approve", as: "production" }, "Approved for production") });
    if (!order.managementApproval && can("approve.management")) steps.push({ key: "g", label: "Approve: management", run: () => void act({ action: "approve", as: "management" }, "Approved by management") });
  }
  if (live && s.packing === "pending" && can("packing")) steps.push({ key: "k", label: "Mark packed", run: () => void act({ action: "pack", packed: true }, "Marked packed") });
  if (live && s.packing === "done" && s.check !== "passed" && can("check")) steps.push({ key: "v", label: "Final check", run: () => setDialog("check") });
  if (checked && s.invoice === "pending" && can("billing")) steps.push({ key: "i", label: "Generate invoice", run: () => setDialog("invoice") });
  const pay: Step = { key: "m", label: `Take payment ${formatMoney(balance)}`, run: () => setDialog("payment") };
  // Where the money is collected at the door, sending it out comes first and paying here is the exception.
  if (canPay && !collects) steps.push(pay);
  if (live && canAssign && (deliveryStatus === "unassigned" || deliveryStatus === "failed")) steps.push({ key: "d", label: "Assign delivery", run: () => setDialog("assign") });
  if (canDispatch) steps.push({ key: "o", label: delivery ? "Send out for delivery" : "Hand over", run: () => setDialog("handover") });
  if (onTheWay) {
    steps.push({ key: "l", label: "Delivered", run: () => setDialog("delivered") });
    steps.push({ key: "x", label: "Not delivered", run: () => setDialog("not-delivered") });
  }
  if (canPay && collects) steps.push(pay);
  if (cancelled && order.paidPaise > 0 && can("billing")) steps.push({ key: "g", label: `Give back ${formatMoney(order.paidPaise)}`, run: () => setDialog("refund") });
  // A bill still waiting at the counter is finished there; a made one only needs printing.
  if (counter) steps = order.status === "draft" && can("pos") ? [{ key: "o", label: "Open the counter", run: () => nav.push("/counter") }] : [];

  const blocked = counter
    ? null
    : live && s.check !== "passed"
      ? "Billing and release are blocked until the final check passes."
      : checked && ((balance > 0 && !collects) || s.invoice === "pending")
        ? "Handover is blocked while payment or invoice is pending."
        : null;

  const done = () => {
    if (cancelled) return "Cancelled.";
    if (counter) return order.invoice ? "Billed at the counter." : "Waiting at the counter.";
    if (s.handover === "pending") return "Waiting for another role.";
    if (!delivery) return "Complete: handed over.";
    if (deliveryStatus !== "delivered") return "Out for delivery.";
    return balance > 0 ? `Delivered. ${formatMoney(balance)} is still due.` : "Complete: delivered.";
  };

  const settle = async (promise: PaymentPromise, action: "kept" | "cancel") => {
    const kept = action === "kept";
    const yes = await confirm({
      title: kept ? "Mark this commitment as kept?" : "Cancel this commitment?",
      message: kept
        ? "This does not record any money. Use Take payment for that: a payment that covers the amount closes the commitment by itself."
        : `${formatMoney(promise.amountPaise)} by ${formatDay(promise.dueDate)} will no longer be reminded.`,
      confirmLabel: kept ? "Mark kept" : "Cancel commitment",
      tone: kept ? undefined : "danger",
    });
    if (!yes) return;
    try {
      await client.patch<PaymentPromise>(`/api/promises/${promise.id}`, { action });
      toast.success(kept ? "Commitment kept" : "Commitment cancelled");
      onReload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const editable = open && !counter && can("orders.write");
  /** An own price can be typed up to the invoice. */
  const canPrice = open && !counter && !order.invoice && (can("billing") || can("pos"));
  /** A contact or purchase order can turn up late, even after the goods have gone. */
  const canDetails = !counter && !cancelled && can("orders.write");
  /** Before the invoice there is a quotation, and once confirmed a proforma. */
  const offer: OrderPaperKind | null = counter || cancelled || order.invoice ? null : order.status === "confirmed" ? "proforma" : "quotation";
  /** Goes with the goods, so only a confirmed order has one. */
  const challan = !counter && order.status === "confirmed";

  useShortcuts([
    ...steps.map((step) => ({ keys: step.key, label: step.label, group: "This order", bar: true, run: step.run })),
    { keys: "b", label: "Print invoice (A4)", group: "This order", bar: true, disabled: !order.invoice, run: () => void printInvoice("a4") },
    { keys: "shift+b", label: "Print receipt", group: "This order", bar: true, disabled: !order.invoice, run: () => void printInvoice("receipt") },
    { keys: "d", label: "Change delivery person", group: "This order", disabled: !canAssign || steps.some((step) => step.key === "d"), run: () => setDialog("assign") },
    { keys: "n", label: "Add payment commitment", group: "This order", bar: true, disabled: !canPromise, run: () => setPromising({}) },
    { keys: "alt+a", label: "Add item", group: "This order", bar: true, disabled: !editable, run: () => nav.push(`/orders/${order.ref}/edit?add=1`) },
    { keys: "e", label: "Edit", group: "This order", bar: true, disabled: !editable, run: () => nav.push(`/orders/${order.ref}/edit`) },
    { keys: "p", label: "Print order", group: "This order", bar: true, disabled: counter, run: print },
    { keys: "q", label: offer ? PAPER_TITLES[offer] : "Quotation or proforma", group: "This order", bar: true, disabled: !offer, run: () => offer && void printPaper(offer) },
    { keys: "shift+c", label: PAPER_TITLES.challan, group: "This order", bar: true, disabled: !challan, run: () => void printPaper("challan") },
    { keys: "ctrl+p", label: counter ? "Print receipt" : "Print order", group: "This order", disabled: counter && !order.invoice, run: counter ? () => void printInvoice("receipt") : print },
    { keys: "h", label: "Hold", group: "This order", disabled: !editable || order.status === "on_hold", run: () => setDialog("hold") },
    { keys: "s", label: "Substitute a sweet", group: "This order", disabled: !editable, run: () => setDialog("substitute") },
    { keys: BY_HAND_KEYS.price, label: "Change prices", group: "This order", disabled: !canPrice, run: () => setRepricing(true) },
    { keys: "u", label: "Contact, PO and payment date", group: "This order", disabled: !canDetails, run: () => setDialog("details") },
    { keys: "t", label: "Return goods", group: "This order", bar: true, disabled: !canReturn, run: () => setReturning(true) },
    { keys: "esc", label: "Back to order book", group: "This order", bar: true, run: () => nav.push(`/orders?date=${order.requiredDate}`) },
  ]);

  const close = () => setDialog(null);

  return (
    <Page
      wide
      title={
        <span className="flex flex-wrap items-center gap-2">
          <IconButton icon={<ArrowLeft size={18} />} label="Back" variant="ghost" onClick={() => nav.push(`/orders?date=${order.requiredDate}`)} />
          {order.orderNo}
          <OrderBadge order={order} />
          {counter ? <StatusBadge tone="neutral">Counter bill</StatusBadge> : null}
          <Flags order={order} />
        </span>
      }
      description={`${relativeDay(order.requiredDate) === formatDay(order.requiredDate) ? "" : `${relativeDay(order.requiredDate)} · `}${formatDay(order.requiredDate)} ${timeLabel(order.requiredTime)} · ${counter ? "Sold at the counter" : `${order.fulfilment === "pickup" ? "Store pickup" : "Local delivery"} · revision ${order.revision}`}`}
      actions={
        <>
          {counter ? null : <StageStrip order={order} />}
          {counter ? null : (
            <Button variant="secondary" onClick={print}>
              <Printer size={16} /> Sales Order (P)
            </Button>
          )}
          {offer ? (
            <Button variant="secondary" onClick={() => void printPaper(offer)}>
              <Printer size={16} /> {offer === "proforma" ? "Proforma" : "Quotation"} (Q)
            </Button>
          ) : null}
          {challan ? (
            <Button variant="secondary" onClick={() => void printPaper("challan")}>
              <Printer size={16} /> Challan (Shift+C)
            </Button>
          ) : null}
          {order.invoice ? (
            <>
              <Button variant={counter ? "primary" : "secondary"} onClick={() => void printInvoice("a4")}>
                <Printer size={16} /> Invoice (B)
              </Button>
              <Button variant="secondary" onClick={() => void printInvoice("receipt")}>
                <Printer size={16} /> Receipt (Shift+B)
              </Button>
            </>
          ) : null}
          {canReturn ? (
            <Button variant="secondary" onClick={() => setReturning(true)}>
              <Undo2 size={16} /> Return (T)
            </Button>
          ) : null}
          {editable ? (
            <Button variant="secondary" onClick={() => nav.push(`/orders/${order.ref}/edit`)}>
              <Pencil size={16} /> Edit
            </Button>
          ) : null}
        </>
      }
    >
      <div className="mb-4 space-y-2 empty:hidden">
        {order.status === "on_hold" ? <Notice tone="warning">On hold: {order.holdReason}</Notice> : null}
        {order.needsReprint && !counter ? <Notice tone="error">The order changed after it was printed. Print it again and destroy the old copy.</Notice> : null}
        {order.needsApproval && open ? (
          <Notice tone="warning">
            Late request. Production: {order.productionApproval ? `approved by ${order.productionApproval.by}` : "waiting"} · Management: {order.managementApproval ? `approved by ${order.managementApproval.by}` : "waiting"}
          </Notice>
        ) : null}
        {order.check?.result === "failed" ? <Notice tone="error">Final check failed: {order.check.notes}. Correct it, pack again and repeat the check.</Notice> : null}
        {deliveryStatus === "failed" && !cancelled ? <Notice tone="error">Not delivered{order.delivery?.note ? `: ${order.delivery.note}` : ""}. It is back at the shop and can be sent out again.</Notice> : null}
      </div>

      {/* On a narrow window the next step and the delivery come first; on a wide one they stand beside the order. */}
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <ItemsTable order={order} cover={cover} />
          {order.written.length ? (
            <Card>
              <CardHeader title="Written order" />
              <div className="space-y-2">
                {order.written.map((page, i) => (
                  <InkSheet key={i} page={page} />
                ))}
              </div>
            </Card>
          ) : null}
          <OrderFilesCard orderRef={order.ref} canEdit={!cancelled && can("orders.write")} />
          <Payments
            order={order}
            action={
              canPay ? (
                <Button size="sm" variant="secondary" onClick={() => setDialog("payment")}>
                  Take payment (M)
                </Button>
              ) : null
            }
          />
          {returns.data?.notes.length ? (
            <Card>
              <CardHeader title="Returns" />
              <SalesNotes notes={returns.data.notes} onPrint={(n) => void note.print("sales", n.id)} />
            </Card>
          ) : null}
          <Commitments
            promises={order.promises}
            action={
              canPromise ? (
                <Button size="sm" variant="secondary" onClick={() => setPromising({})}>
                  <Plus size={14} /> Add commitment (N)
                </Button>
              ) : null
            }
            canChange={(p) => !cancelled && (can("billing") || p.assignedTo === user?.id)}
            onKept={(p) => void settle(p, "kept")}
            onReschedule={(promise) => setPromising({ promise })}
            onCancel={(p) => void settle(p, "cancel")}
          />
          {counter ? null : <PriceCheckSection order={order} />}
          <HistoryCard events={order.history} />
        </div>

        <aside className="order-first grid min-w-0 content-start items-start gap-3 md:grid-cols-2 xl:order-none xl:grid-cols-1">
          <Card>
            <CardHeader title="Next step" />
            <div className="space-y-2">
              {steps.map((step, i) => (
                <Button key={step.key} fullWidth className="max-sm:whitespace-normal" variant={i === 0 ? "primary" : "secondary"} onClick={step.run}>
                  {step.label} <span className="ml-1 text-xs opacity-60">({step.key.toUpperCase()})</span>
                </Button>
              ))}
              {!steps.length ? <p className="text-sm text-slate-600">{done()}</p> : null}
              {blocked ? <p className="text-xs text-slate-500">{blocked}</p> : null}
              {checked && collects && balance > 0 ? <p className="text-xs font-semibold text-status-warning-fg">Collect {formatMoney(dueAtDoor(order))} on delivery.</p> : null}
            </div>
            {open && !counter ? (
              <div className="mt-4 flex flex-wrap gap-1 border-t border-border pt-3">
                {canPrice ? (
                  <Button size="sm" variant="ghost" title={keyLabel(BY_HAND_KEYS.price)} onClick={() => setRepricing(true)}>
                    Change prices ({keyLabel(BY_HAND_KEYS.price)})
                  </Button>
                ) : null}
                {live && s.packing === "done" && can("packing") ? (
                  <Button size="sm" variant="ghost" onClick={() => void act({ action: "pack", packed: false }, "Marked not packed")}>
                    Unpack
                  </Button>
                ) : null}
                {can("orders.write") ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setDialog("substitute")}>
                      Substitute
                    </Button>
                    {order.status !== "on_hold" ? (
                      <Button size="sm" variant="ghost" onClick={() => setDialog("hold")}>
                        Hold
                      </Button>
                    ) : null}
                  </>
                ) : null}
                {can("orders.cancel") ? (
                  <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}>
                    Cancel order
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Card>

          {delivery ? (
            <DeliveryPanel
              order={order}
              actions={
                <>
                  {canAssign ? (
                    <Button size="sm" variant="secondary" onClick={() => setDialog("assign")}>
                      {order.delivery?.person ? "Change" : "Assign"} (D)
                    </Button>
                  ) : null}
                  {canDispatch ? (
                    <Button size="sm" variant="secondary" onClick={() => setDialog("handover")}>
                      Send out (O)
                    </Button>
                  ) : null}
                  {onTheWay ? (
                    <>
                      <Button size="sm" onClick={() => setDialog("delivered")}>
                        Delivered (L)
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setDialog("not-delivered")}>
                        Not delivered (X)
                      </Button>
                    </>
                  ) : null}
                </>
              }
            />
          ) : null}

          {order.invoice || order.portalCancel?.length ? <PortalCard orderId={order.id} changedKey={`${order.invoice?.invoiceNo ?? ""}|${order.portalCancel?.length ?? 0}`} onRemake={() => setDialog("reinvoice")} /> : null}

          <CustomerCard order={order} link={can("customers")} onDetails={canDetails ? () => setDialog("details") : undefined} />
        </aside>
      </div>

      {dialog === "assign" ? <AssignDialog order={order} current={order.delivery} onClose={close} onDone={onChange} /> : null}
      {dialog === "delivered" ? <DeliveredDialog order={order} onClose={close} onDone={onChange} /> : null}
      {dialog === "not-delivered" ? <NotDeliveredDialog order={order} onClose={close} onDone={onChange} /> : null}
      {dialog && dialog !== "assign" && dialog !== "delivered" && dialog !== "not-delivered" ? <OrderActionDialog kind={dialog} order={order} onClose={close} onDone={onChange} /> : null}
      {returning ? (
        <SalesReturnDialog
          orderRef={order.id}
          orderNo={order.orderNo}
          onClose={() => setReturning(false)}
          onDone={(made) => {
            onReload();
            returns.reload();
            void note.print("sales", made.id);
          }}
        />
      ) : null}
      {note.sheet}
      {promising ? <PromiseDialog order={order} promise={promising.promise} onClose={() => setPromising(null)} onDone={onReload} /> : null}
      {repricing ? <PriceDialog order={order} onClose={() => setRepricing(false)} onSaved={onChange} /> : null}
      {printing ? (
        <PrintSheet name={printing === "order" ? `Sales order ${order.orderNo}` : "paper" in printing ? `${PAPER_TITLES[printing.paper]} ${order.orderNo}` : `Invoice ${printing.doc.invoiceNo}`} onDone={() => setPrinting(null)}>
          {printing === "order" ? (
            <SalesOrderPrint order={order} settings={settings} />
          ) : "paper" in printing ? (
            <OrderPaper kind={printing.paper} doc={printing.doc} order={order} />
          ) : (
            <InvoiceDocument doc={printing.doc} format={printing.format} />
          )}
        </PrintSheet>
      ) : null}
    </Page>
  );
}
