/** Who delivers, and what happened at the door. Each posts one order action and hands back the updated order. */
import { useState } from "react";
import { DOOR_PAYMENT_METHODS, PAYMENT_METHOD_LABELS, ROLE_LABELS, formatMoney, type DeliveryInfo, type OrderAction, type OrderDetail, type Person, type ShopPaymentMethod } from "@hetal/core";
import { Button, Checkbox, Combobox, Field, Input, Notice, PhoneInput, SegmentedControl, Textarea } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { FormDialog, hasMouse, moneyText, toPaise, useSave } from "./FormDialog";

interface Order {
  id: string;
  orderNo: string;
}

interface Props<O extends Order> {
  order: O;
  onClose: () => void;
  onDone: (order: OrderDetail) => void;
}

function useAct({ order, onDone, onClose }: Props<Order>) {
  const { client } = useApp();
  const { save, ...state } = useSave();
  const act = (action: OrderAction, success: string) =>
    save(async () => {
      onDone(await client.post<OrderDetail>(`/api/orders/${order.id}/actions`, action));
      onClose();
    }, success);
  return { act, ...state };
}

export function AssignDialog({ order, current, onClose, onDone }: Props<Order> & { current: DeliveryInfo | null }) {
  const { client } = useApp();
  const { act, busy, error, fields } = useAct({ order, onClose, onDone });
  const people = useQuery(() => client.get<Person[]>("/api/people"), [], ["users"]);
  const outside = Boolean(current && !current.userId && current.person);
  const [who, setWho] = useState<"staff" | "agent">(outside ? "agent" : "staff");
  const [userId, setUserId] = useState<string | null>(current?.userId ?? null);
  const [agentName, setAgentName] = useState(outside ? current!.person : "");
  const [agentPhone, setAgentPhone] = useState(outside ? current!.phone : "");
  const [collect, setCollect] = useState(current?.collectOnDelivery ?? false);
  const [note, setNote] = useState(current?.note ?? "");

  /** Delivery staff first: they are the usual choice. */
  const options = [...(people.data ?? [])]
    .sort((a, b) => Number(b.roles.includes("delivery")) - Number(a.roles.includes("delivery")) || a.name.localeCompare(b.name))
    .map((p) => ({ value: p.id, label: p.name, hint: p.roles.map((r) => ROLE_LABELS[r]).join(", ") }));

  const name = agentName.trim();
  const phoneWrong = who === "agent" && agentPhone !== "" && !/^[6-9]\d{9}$/.test(agentPhone);
  const chosen = who === "staff" ? Boolean(userId) : name !== "";
  const phoneAlone = who === "agent" && agentPhone !== "" && name === "";

  return (
    <FormDialog
      title={`Delivery: ${order.orderNo}`}
      submit={chosen ? "Assign" : current?.person ? "Save without a person" : "Save"}
      busy={busy}
      error={error ?? people.error}
      disabled={phoneWrong || phoneAlone}
      onClose={onClose}
      onSubmit={() =>
        void act(
          {
            action: "assign",
            deliveryUserId: who === "staff" ? userId : null,
            agentName: who === "agent" ? name : "",
            agentPhone: who === "agent" ? agentPhone : "",
            collectOnDelivery: collect,
            note: note.trim(),
          },
          chosen ? "Delivery assigned" : "Delivery saved",
        )
      }
    >
      <SegmentedControl
        label="Who delivers"
        fullWidth
        value={who}
        onChange={setWho}
        options={[
          { value: "staff", label: "Our staff" },
          { value: "agent", label: "Outside agent" },
        ]}
      />
      {who === "staff" ? (
        <Field label="Delivery person" htmlFor="assign-person">
          <Combobox mode="type" id="assign-person" aria-label="Delivery person" autoFocus={hasMouse()} placeholder={people.loading ? "Loading…" : "Type a name"} value={userId} options={options} onChange={setUserId} />
        </Field>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Agent name" htmlFor="assign-agent" error={fields.agentName ?? (phoneAlone ? "Enter the name too" : undefined)}>
            <Input id="assign-agent" autoFocus={hasMouse()} maxLength={80} placeholder="Rider or courier" value={agentName} onChange={(e) => setAgentName(e.target.value)} />
          </Field>
          <Field label="Agent mobile" htmlFor="assign-phone" optional error={fields.agentPhone ?? (phoneWrong && agentPhone.length === 10 ? "A mobile number starts with 6, 7, 8 or 9" : undefined)} hint={phoneWrong && agentPhone.length < 10 ? `${agentPhone.length} of 10 digits` : undefined}>
            <PhoneInput id="assign-phone" value={agentPhone} onChange={setAgentPhone} />
          </Field>
        </div>
      )}
      <div>
        <Checkbox label="Collect the balance on delivery (cash allowed)" checked={collect} onChange={(e) => setCollect(e.target.checked)} />
        <p className="pl-6 text-xs text-slate-500">
          {collect ? "The order can leave with money still due. The person hands it in at the office." : "The order is paid in full before it leaves, and not in cash."}
        </p>
      </div>
      <Field label="Note for the delivery" htmlFor="assign-note" optional>
        <Input id="assign-note" maxLength={300} placeholder="Landmark, gate number, call first" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export function DeliveredDialog({ order, onClose, onDone }: Props<Order & { totalPaise: number; paidPaise: number }>) {
  const { act, busy, error, fields } = useAct({ order, onClose, onDone });
  const due = Math.max(0, order.totalPaise - order.paidPaise);
  const [taken, setTaken] = useState<"yes" | "no">("yes");
  const [method, setMethod] = useState<ShopPaymentMethod>("cash");
  const [amount, setAmount] = useState(String(due / 100));
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const collecting = due > 0 && taken === "yes";
  const paise = toPaise(amount);
  const tooMuch = collecting && paise > due;

  return (
    <FormDialog
      title={`Delivered: ${order.orderNo}`}
      submit={collecting && paise ? `Delivered, ${formatMoney(paise)} collected` : "Mark delivered"}
      busy={busy}
      error={error}
      disabled={collecting && (!paise || tooMuch)}
      onClose={onClose}
      onSubmit={() =>
        void act(
          { action: "delivered", collected: collecting ? { method, amountPaise: paise, reference: method === "cash" ? "" : reference.trim() } : null, note: note.trim() },
          collecting ? `Delivered. ${formatMoney(paise)} collected` : "Delivered",
        )
      }
    >
      {due ? (
        <div className="rounded-card bg-status-warning-bg px-4 py-3 text-center text-status-warning-fg">
          <p className="text-xs font-medium">To collect</p>
          <p className="text-3xl font-semibold tabular-nums">{formatMoney(due)}</p>
        </div>
      ) : (
        <Notice tone="success">Paid in full. Nothing to collect.</Notice>
      )}
      {due ? (
        <SegmentedControl
          label="Money at the door"
          fullWidth
          value={taken}
          onChange={setTaken}
          options={[
            { value: "yes", label: "Money collected" },
            { value: "no", label: "Nothing collected" },
          ]}
        />
      ) : null}
      {collecting ? (
        <>
          <SegmentedControl label="How it was paid" fullWidth wrap value={method} onChange={setMethod} options={DOOR_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount (₹)" htmlFor="delivered-amount" error={tooMuch ? `Only ${formatMoney(due)} is due` : fields["collected.amountPaise"]}>
              <Input id="delivered-amount" autoFocus={hasMouse()} inputMode="decimal" value={amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(moneyText(e.target.value))} />
            </Field>
            {method === "cash" ? null : (
              <Field label="Reference (UPI / card slip)" htmlFor="delivered-reference" optional>
                <Input id="delivered-reference" maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
            )}
          </div>
          {paise && paise < due ? <Notice tone="warning">{formatMoney(due - paise)} will still be due on this order.</Notice> : null}
        </>
      ) : due ? (
        <Notice tone="warning">{formatMoney(due)} stays due. Say why below, and tell the office so a payment date can be agreed.</Notice>
      ) : null}
      <Field label="Note" htmlFor="delivered-note" optional>
        <Input id="delivered-note" maxLength={300} placeholder="Handed to whom, where it was left" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

const REASONS = ["Customer not at home", "Phone not answered", "Wrong or incomplete address", "Customer refused it", "Asked to come later"];

export function NotDeliveredDialog({ order, onClose, onDone }: Props<Order>) {
  const { act, busy, error } = useAct({ order, onClose, onDone });
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={`Not delivered: ${order.orderNo}`}
      submit="Mark not delivered"
      danger
      busy={busy}
      error={error}
      disabled={reason.trim().length < 3}
      onClose={onClose}
      onSubmit={() => void act({ action: "delivery_failed", reason: reason.trim() }, "Recorded as not delivered")}
    >
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common reasons">
        {REASONS.map((r) => (
          <Button key={r} type="button" size="sm" variant={reason === r ? "primary" : "secondary"} aria-pressed={reason === r} onClick={() => setReason(r)}>
            {r}
          </Button>
        ))}
      </div>
      <Field label="What happened?" htmlFor="failed-reason">
        <Textarea id="failed-reason" autoFocus={hasMouse()} rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p className="text-xs text-slate-500">The order goes back and can be sent out again.</p>
    </FormDialog>
  );
}
