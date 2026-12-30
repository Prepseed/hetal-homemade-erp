/**
 * Billing at the counter: find the items, check the bill, take the money. All of it works from the keyboard: type the
 * first letters of an item, Enter through how it is wanted and how many, then Ctrl+Enter to take payment.
 */
import { useMemo, useRef, useState } from "react";
import { ApiError, errorMessage } from "@hetal/core/client";
import {
  billShortages,
  formatMoney,
  itemsTotal,
  offerSavings,
  orderNeeds,
  priceLines,
  shortageText,
  validateLines,
  type AvailabilityRow,
  type Catalogue,
  type InvoiceDoc,
  type OrderLine,
  type PosDraft,
  type PosSale,
  type Settings,
} from "@hetal/core";
import { Button, Kbd, Notice, PrintSheet, keyLabel, useConfirm, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { BillPanel } from "../parts/counterBill";
import { BoxDialog } from "../parts/counterBox";
import { CustomerDialog } from "../parts/counterCustomer";
import { ItemFinder } from "../parts/counterItems";
import { TodayBills, WaitingBills } from "../parts/counterLists";
import { PayDialog, type Payment } from "../parts/counterPay";
import { addLine, blankBill, useCounterBill } from "../parts/counterState";
import { hasMouse } from "../parts/FormDialog";
import { InvoiceDocument, type InvoiceFormat } from "../parts/InvoiceDocument";
import { LoadError, Loading, Page } from "../parts/shared";

type Dialog = "customer" | "pay" | "waiting" | "today" | { box: "special" | "mixed"; boxTypeId: string | null; line?: OrderLine };

/** The bill just made, kept for the change to be counted out and the receipt to be printed again. */
interface Sale {
  billNo: string;
  invoice: InvoiceDoc;
  change: number;
  already: boolean;
}

const hint = (keys: string) => <Kbd className="pointer-coarse:hidden">{keyLabel(keys)}</Kbd>;
const qtyOf = (lineId: string) => document.querySelector<HTMLInputElement>(`[data-bill-line="${lineId}"] input[data-qty]`);
/** The bill line the cursor is in, if it is in one. */
const lineInFocus = () => document.activeElement?.closest<HTMLElement>("[data-bill-line]")?.dataset.billLine;

export function CounterScreen() {
  const { client, user } = useApp();
  const can = useCan();
  const toast = useToast();
  const confirm = useConfirm();
  const [bill, setBill] = useCounterBill(user?.id ?? "");
  const catalogueQuery = useQuery(() => client.get<Catalogue>("/api/catalogue"), [], ["catalogue"]);
  const settings = useQuery(() => client.get<Settings>("/api/settings"), [], ["settings"]);
  const stockQuery = useQuery(() => client.get<AvailabilityRow[]>("/api/stock/availability"), [], ["stock", "orders"]);
  const drafts = useQuery(() => client.get<PosDraft[]>("/api/pos/drafts"), [], ["orders"]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [sale, setSale] = useState<Sale | null>(null);
  const [printing, setPrinting] = useState<{ n: number; doc: InvoiceDoc; format: InvoiceFormat } | null>(null);
  const [busy, setBusy] = useState(false);
  const holding = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // What can be sold. The server prices and checks against the same list, whatever this screen says.
  const catalogue = useMemo(() => {
    const all = catalogueQuery.data;
    return all && { ...all, products: all.products.filter((p) => p.isActive), boxTypes: all.boxTypes.filter((b) => b.isActive) };
  }, [catalogueQuery.data]);
  const lines = useMemo(() => (catalogue ? priceLines(bill.lines, catalogue) : []), [bill.lines, catalogue]);
  const total = itemsTotal(lines);
  const saved = offerSavings(lines);
  const issues = catalogue && settings.data && bill.lines.length ? validateLines(bill.lines, catalogue, settings.data) : [];
  const stock = useMemo(() => new Map((stockQuery.data ?? []).map((r) => [r.productId, r])), [stockQuery.data]);
  const needs = catalogue ? orderNeeds(bill.lines, catalogue).qty : new Map<string, number>();
  const short = billShortages(needs, stockQuery.data ?? []);
  const warnings = new Map(
    bill.lines.map((line) => {
      const takes = catalogue ? orderNeeds([line], catalogue).qty : needs;
      return [line.id, short.filter((s) => takes.has(s.productId)).map(shortageText)];
    }),
  );

  /** Not on a touch screen, where it would bring the keyboard up over the bill. */
  const focusSearch = () => void setTimeout(() => hasMouse() && searchRef.current?.focus(), 30);
  const print = (doc: InvoiceDoc, format: InvoiceFormat) => setPrinting({ n: Date.now(), doc, format });
  const setLines = (change: (was: OrderLine[]) => OrderLine[]) => setBill((was) => ({ ...was, lines: change(was.lines) }));
  const add = (line: OrderLine) => setLines((was) => addLine(was, line).lines);
  /** The copy waiting on the server is not this one any more: keep what is on screen as a bill of its own. */
  const asNew = () => setBill((was) => ({ ...was, billId: crypto.randomUUID(), revision: null }));

  const remove = (id: string) => {
    const at = lines.findIndex((l) => l.id === id);
    if (at < 0) return;
    const next = lines[at + 1] ?? lines[at - 1];
    const inLine = lineInFocus() === id;
    setLines((was) => was.filter((l) => l.id !== id));
    if (!inLine) return void toast.info(`Removed ${lines[at]!.title}`);
    // The cursor goes to the line that takes its place.
    setTimeout(() => (next ? qtyOf(next.id)?.focus() : searchRef.current?.focus()), 0);
  };

  const move = (step: 1 | -1) => {
    const here = lineInFocus();
    const from = here ? lines.findIndex((l) => l.id === here) : step < 0 ? lines.length : -1;
    const next = lines[from + step];
    if (next) qtyOf(next.id)?.focus();
    else if (step > 0) searchRef.current?.focus();
  };

  /** Puts the bill on screen among the waiting ones. False when it could not be done (and the cashier has been told). */
  const keep = async (): Promise<boolean> => {
    if (holding.current) return false;
    holding.current = true;
    setBusy(true);
    try {
      await client.post("/api/pos/drafts", { billId: bill.billId, revision: bill.revision, customerId: bill.customer?.id ?? null, lines: bill.lines, notes: bill.notes });
      drafts.reload();
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === "NOT_FOUND") {
        asNew();
        toast.error(`${err.message}. Hold it again to keep this one.`);
      } else toast.error(errorMessage(err));
      return false;
    } finally {
      holding.current = false;
      setBusy(false);
    }
  };

  const hold = async () => {
    if (!bill.lines.length) return void toast.info("Nothing on the bill to hold");
    if (!(await keep())) return;
    setBill(blankBill());
    setSale(null);
    toast.success(`Bill held. ${keyLabel("alt+q")} brings it back.`);
    focusSearch();
  };

  const resume = async (draft: PosDraft) => {
    setDialog(null);
    const onScreen = draft.id === bill.billId;
    // The same copy: what is on screen is it, perhaps with more on it.
    if (onScreen && draft.revision === bill.revision) return focusSearch();
    if (!onScreen && bill.lines.length) {
      const held = drafts.data?.find((d) => d.id === bill.billId && d.revision === bill.revision);
      const unchanged =
        held && JSON.stringify(held.lines) === JSON.stringify(bill.lines) && (held.customer?.id ?? null) === (bill.customer?.id ?? null) && held.notes === bill.notes;
      if (!unchanged) {
        if (!(await keep())) return;
        toast.info("The bill that was on screen is held");
      }
    }
    setBill({ billId: draft.id, revision: draft.revision, customer: draft.customer, lines: draft.lines, notes: draft.notes });
    setSale(null);
    focusSearch();
  };

  const discard = async (draft: PosDraft) => {
    const agreed = await confirm({
      title: "Discard this waiting bill?",
      message: `${draft.customer?.name ?? "Walk-in customer"}: ${draft.lines.map((l) => `${l.boxes} × ${l.title}`).join(", ")}`,
      confirmLabel: "Discard",
      cancelLabel: "Keep it",
      tone: "danger",
    });
    if (!agreed) return;
    try {
      await client.delete(`/api/pos/drafts/${draft.id}`);
      if (draft.id === bill.billId) setBill(blankBill());
      drafts.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const startNew = async () => {
    if (bill.lines.length) {
      const agreed = await confirm({
        title: "Clear this bill?",
        message: bill.revision === null ? "It is not held, so it will be gone." : "The waiting copy stays as it was held; changes made since are lost.",
        confirmLabel: "Clear it",
        cancelLabel: "Go back",
        tone: "danger",
      });
      if (!agreed) return;
    }
    setBill(blankBill());
    setSale(null);
    focusSearch();
  };

  const openPay = () => {
    if (!bill.lines.length) return void toast.info("Nothing on the bill yet");
    if (!catalogue || !settings.data) return void toast.info("Still loading. Try again in a moment.");
    if (issues.length) return void toast.error(issues[0]!.message);
    setDialog("pay");
  };

  /** Throws what went wrong, for the payment dialog to show. */
  const pay = async (payment: Payment, change: number, printIt: boolean) => {
    let made: PosSale;
    try {
      made = await client.post<PosSale>("/api/pos/bills", { billId: bill.billId, revision: bill.revision, customerId: bill.customer?.id ?? null, lines: bill.lines, ...payment });
    } catch (err) {
      if (err instanceof ApiError && err.code === "NOT_FOUND") {
        asNew();
        throw new Error(`${err.message}. Press Bill again to charge what is on screen as a new bill.`);
      }
      if (err instanceof ApiError && err.code === "PRICE_CHANGED") catalogueQuery.reload();
      throw err;
    }
    setDialog(null);
    drafts.reload();
    stockQuery.reload();
    if (made.already && made.invoice.bill.totalPaise !== payment.totalPaise) {
      // Another counter billed this waiting bill, and not what is on this screen: that stays, unbilled.
      asNew();
      toast.error(`That waiting bill was already made as ${made.billNo}. What is on screen has not been billed.`, { duration: 0 });
      return;
    }
    setBill(blankBill());
    setSale({ billNo: made.billNo, invoice: made.invoice, change, already: made.already });
    if (printIt) print(made.invoice, "receipt");
    focusSearch();
  };

  const group = "Counter";
  useShortcuts([
    {
      keys: "alt+a",
      label: "Find item",
      group,
      bar: true,
      run: () => {
        searchRef.current?.focus();
        searchRef.current?.select();
      },
    },
    { keys: "alt+arrowup", label: "Change quantity", group, bar: true, run: () => move(-1) },
    { keys: "alt+arrowdown", label: "Next bill line", group, run: () => move(1) },
    {
      keys: "alt+d",
      label: "Remove line",
      group,
      bar: true,
      run: () => {
        const id = lineInFocus() ?? bill.lines.at(-1)?.id;
        if (id) remove(id);
      },
    },
    { keys: "alt+n", label: "Customer", group, bar: true, run: () => setDialog("customer") },
    { keys: "ctrl+enter", label: "Take payment", group, bar: true, run: openPay },
    { keys: "ctrl+s", label: "Hold bill", group, bar: true, run: () => void hold() },
    // Their keys are on the two buttons above; in the bar as well they push the rest off a laptop screen.
    { keys: "alt+q", label: "Waiting bills", group, run: () => setDialog("waiting") },
    { keys: "alt+y", label: "Today's bills", group, run: () => setDialog("today") },
    { keys: "alt+x", label: "New bill", group, bar: true, run: () => void startNew() },
    {
      keys: "ctrl+p",
      label: "Print last receipt",
      group,
      run: () => {
        if (sale) print(sale.invoice, "receipt");
        else toast.info(`No bill made here yet. ${keyLabel("alt+y")} lists today's.`);
      },
    },
  ]);

  const loadError = catalogueQuery.error ?? settings.error;
  const close = () => {
    setDialog(null);
    focusSearch();
  };

  return (
    <>
      <Page
        wide
        title="Counter"
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog("waiting")}>
              Waiting bills{drafts.data?.length ? ` (${drafts.data.length})` : ""} {hint("alt+q")}
            </Button>
            <Button variant="secondary" onClick={() => setDialog("today")}>
              Today’s bills {hint("alt+y")}
            </Button>
          </>
        }
      >
        {loadError ? (
          <LoadError
            message={loadError}
            onRetry={() => {
              catalogueQuery.reload();
              settings.reload();
            }}
          />
        ) : null}
        {!catalogue ? (
          loadError ? null : (
            <Loading />
          )
        ) : (
          // The bill takes its full width only where the items still have room for every column.
          <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,33rem)]">
            <ItemFinder
              catalogue={catalogue}
              stock={stock}
              onBill={needs}
              searchRef={searchRef}
              onAdd={add}
              onBox={(box, boxTypeId) => setDialog({ box, boxTypeId })}
            />
            <div className="min-w-0 space-y-2">
              {stockQuery.error ? <Notice tone="warning">Stock cannot be shown just now: {stockQuery.error}</Notice> : null}
              {sale && !bill.lines.length ? (
                <Notice
                  tone="success"
                  title={`Bill ${sale.billNo} · ${formatMoney(sale.invoice.bill.totalPaise)}`}
                  action={
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => print(sale.invoice, "receipt")}>
                        Receipt {hint("ctrl+p")}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => print(sale.invoice, "a4")}>
                        A4
                      </Button>
                    </div>
                  }
                >
                  {sale.change ? <p className="text-xl font-bold tabular-nums">Change to return {formatMoney(sale.change)}</p> : null}
                  <p>{sale.already ? "This bill had already been made: nothing new was charged." : "Paid. Type an item to start the next bill."}</p>
                </Notice>
              ) : null}
              <BillPanel
                customer={bill.customer}
                waiting={bill.revision !== null}
                lines={lines}
                total={total}
                saved={saved}
                issues={issues}
                warnings={warnings}
                busy={busy}
                onCustomer={() => setDialog("customer")}
                onChange={(id, patch) => setLines((was) => was.map((l) => (l.id === id ? { ...l, ...patch } : l)))}
                onRemove={remove}
                onEdit={(line) => setDialog({ box: line.kind === "mixed" ? "mixed" : "special", boxTypeId: line.boxTypeId, line })}
                onPay={openPay}
                onHold={() => void hold()}
                onNew={() => void startNew()}
                onDone={() => searchRef.current?.focus()}
              />
            </div>
          </div>
        )}
        {/* On a narrow screen the bill is below the items: its total and the way to pay stay in reach. */}
        {bill.lines.length && catalogue ? (
          <div className="sticky bottom-0 z-20 mt-3 flex items-center justify-between gap-3 rounded-card bg-surface px-3 py-2 shadow-md ring-1 ring-border lg:hidden">
            <p className="text-sm text-slate-600">
              <b className="text-lg text-ink tabular-nums">{formatMoney(total)}</b> · {lines.length} {lines.length === 1 ? "line" : "lines"}
            </p>
            <Button onClick={openPay}>Take payment</Button>
          </div>
        ) : null}
      </Page>

      {dialog === "customer" ? (
        <CustomerDialog
          onClose={close}
          onPick={(customer) => {
            setBill((was) => ({ ...was, customer }));
            close();
          }}
        />
      ) : null}
      {dialog === "waiting" ? (
        <WaitingBills drafts={drafts.data ?? []} currentId={bill.billId} onResume={(d) => void resume(d)} onDiscard={(d) => void discard(d)} onClose={close} />
      ) : null}
      {dialog === "today" ? <TodayBills onPrint={print} onClose={close} /> : null}
      {dialog === "pay" && settings.data ? (
        <PayDialog
          itemsPaise={total}
          savedPaise={saved}
          customer={bill.customer}
          notes={bill.notes}
          shortages={short.map(shortageText)}
          canDiscount={can("discounts")}
          shopState={settings.data.stateCode}
          onPay={pay}
          onClose={close}
        />
      ) : null}
      {dialog && typeof dialog === "object" && catalogue ? (
        <BoxDialog
          kind={dialog.box}
          boxTypeId={dialog.boxTypeId}
          initial={dialog.line}
          catalogue={catalogue}
          onClose={close}
          onDone={(line) => {
            if (dialog.line) setLines((was) => was.map((l) => (l.id === line.id ? line : l)));
            else add(line);
            close();
          }}
        />
      ) : null}
      {printing ? (
        <PrintSheet key={printing.n} name={`Invoice ${printing.doc.invoiceNo}`} onDone={() => setPrinting(null)}>
          <InvoiceDocument doc={printing.doc} format={printing.format} />
        </PrintSheet>
      ) : null}
    </>
  );
}
