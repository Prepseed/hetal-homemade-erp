/** A customer's commitment to pay: how much, by when, and who is reminded. With `promise`, the same commitment on a new date. */
import { useState } from "react";
import { ROLE_LABELS, addDays, formatDay, formatMoney, todayIso, type OrderDetail, type PaymentPromise, type Person } from "@hetal/core";
import { Button, Combobox, Field, Input, Notice, Picker, Textarea } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { FormDialog, hasMouse, moneyText, toPaise, useSave } from "./FormDialog";

/** The choice for "nobody in particular": the billing desk is reminded. */
const DESK = "desk";

export function PromiseDialog({
  order,
  promise,
  onClose,
  onDone,
}: {
  /** The order's payment date, from the order itself or a dues row, is offered as the new commitment's date. */
  order: { id: string; orderNo: string; totalPaise: number; paidPaise: number; paymentDueDate?: string; extras?: { paymentDueDate: string } };
  promise?: PaymentPromise;
  onClose: () => void;
  onDone: () => void;
}) {
  const { client, user } = useApp();
  const { save, busy, error, fields } = useSave();
  const people = useQuery(() => client.get<Person[]>("/api/people"), [], ["users"]);
  const today = todayIso();
  const due = Math.max(0, order.totalPaise - order.paidPaise);
  const [amount, setAmount] = useState(String((promise?.amountPaise ?? due) / 100));
  const agreed = order.paymentDueDate || order.extras?.paymentDueDate || "";
  const [dueDate, setDueDate] = useState(promise ? (promise.dueDate >= today ? promise.dueDate : addDays(today, 1)) : agreed >= today ? agreed : addDays(today, 1));
  const [dueTime, setDueTime] = useState(promise?.dueTime ?? "");
  const [assignedTo, setAssignedTo] = useState(promise ? (promise.assignedTo ?? DESK) : (user?.id ?? DESK));
  const [note, setNote] = useState(promise?.note ?? "");

  const paise = toPaise(amount);
  const tooMuch = !promise && paise > due;
  const past = dueDate !== "" && dueDate < today;
  const options = [
    { value: DESK, label: "Billing desk", hint: "everyone in billing" },
    ...(people.data ?? []).map((p) => ({ value: p.id, label: p.name, hint: p.roles.map((r) => ROLE_LABELS[r]).join(", ") })),
  ];
  const quick: [string, number][] = [
    ["Today", 0],
    ["Tomorrow", 1],
    ["In 3 days", 3],
    ["In a week", 7],
  ];

  const submit = () => {
    const when = { dueDate, dueTime, assignedTo: assignedTo === DESK ? null : assignedTo, note: note.trim() };
    void save(
      async () => {
        if (promise) await client.patch<PaymentPromise>(`/api/promises/${promise.id}`, { action: "reschedule", ...when });
        else await client.post<OrderDetail>(`/api/orders/${order.id}/promises`, { amountPaise: paise, ...when });
        onDone();
        onClose();
      },
      promise ? `Moved to ${formatDay(dueDate)}` : `Commitment recorded for ${formatDay(dueDate)}`,
    );
  };

  return (
    <FormDialog
      title={promise ? `New date: ${order.orderNo}` : `Commitment to pay: ${order.orderNo}`}
      submit={promise ? "Move the date" : "Record commitment"}
      busy={busy}
      error={error}
      disabled={!dueDate || past || (!promise && (!paise || tooMuch))}
      onClose={onClose}
      onSubmit={submit}
    >
      <p className="text-sm">
        {promise ? (
          <>
            <b>{promise.customerName}</b> promised <b>{formatMoney(promise.amountPaise)}</b> for {formatDay(promise.dueDate)}. Due now: {formatMoney(due)}.
          </>
        ) : (
          <>
            Due: <b>{formatMoney(due)}</b> of {formatMoney(order.totalPaise)}
          </>
        )}
      </p>
      {!promise && !due ? <Notice tone="success">This order is paid in full.</Notice> : null}
      {promise ? null : (
        <Field label="Promised amount (₹)" htmlFor="promise-amount" error={tooMuch ? `Only ${formatMoney(due)} is due` : fields.amountPaise}>
          <Input id="promise-amount" autoFocus={hasMouse()} inputMode="decimal" value={amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(moneyText(e.target.value))} />
        </Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Pay by" htmlFor="promise-date" error={past ? "That date has passed" : fields.dueDate}>
          <Picker id="promise-date" aria-label="Pay by" clearable={false} min={today} value={dueDate} onChange={setDueDate} />
        </Field>
        <Field label="Time" htmlFor="promise-time" optional error={fields.dueTime}>
          <Picker mode="time" id="promise-time" aria-label="Time" placeholder="Any time" value={dueTime} onChange={setDueTime} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick dates">
        {quick.map(([label, days]) => (
          <Button key={label} type="button" size="sm" variant={dueDate === addDays(today, days) ? "primary" : "secondary"} aria-pressed={dueDate === addDays(today, days)} onClick={() => setDueDate(addDays(today, days))}>
            {label}
          </Button>
        ))}
      </div>
      <Field label="Who is reminded" htmlFor="promise-person" error={fields.assignedTo ?? people.error ?? undefined}>
        <Combobox mode="type" id="promise-person" aria-label="Who is reminded" autoFocus={Boolean(promise) && hasMouse()} value={assignedTo} options={options} onChange={setAssignedTo} />
      </Field>
      <Field label="Note" htmlFor="promise-note" optional>
        <Textarea id="promise-note" rows={2} maxLength={300} placeholder="What the customer said" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
