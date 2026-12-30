/** What the customer opens from WhatsApp: the same items form, on a phone. It becomes a draft for staff. */
import { useState, type FormEvent } from "react";
import { CircleCheck } from "lucide-react";
import { ApiError, errorMessage } from "@hetal/core/client";
import { formatMoney, itemsTotal, offerSavings, priceLines, todayIso, validateLines, type Catalogue, type Fulfilment, type OrderLine } from "@hetal/core";
import { Button, Card, EmptyState, Field, Input, Picker, Notice, SegmentedControl, Textarea } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { LineEditor, emptyLine } from "../parts/LineEditor";
import { Logo } from "../parts/Logo";
import { Loading } from "../parts/shared";

interface Info {
  phone: string;
  name: string;
  used: boolean;
  catalogue: Catalogue;
  business: { businessName: string; phone: string; deliveryFeePaise: number; mixed250MoreThanBoxes: number };
}

export function PublicOrderScreen({ token }: { token: string }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<Info>(`/api/public/order/${token}`), [token], []);
  const [sent, setSent] = useState<string | null>(null);

  return (
    <main className="mx-auto h-full w-full max-w-2xl overflow-y-auto px-3 py-6 sm:px-4">
      <Logo className="rise-in mb-6 justify-center" large subtitle="We serve joy" />
      {query.error ? (
        <Notice tone="error">{query.error}</Notice>
      ) : !query.data ? (
        <Loading />
      ) : sent || query.data.used ? (
        <EmptyState className="panel rise-in" icon={CircleCheck} title="Thank you, we have your order" description={`${sent ? `Reference ${sent}. ` : ""}Our team will check availability and confirm it with you. Questions: ${query.data.business.phone}`} />
      ) : (
        <PublicForm token={token} info={query.data} onSent={setSent} />
      )}
    </main>
  );
}

function PublicForm({ token, info, onSent }: { token: string; info: Info; onSent: (orderNo: string) => void }) {
  const { client } = useApp();
  const [name, setName] = useState(info.name);
  const [date, setDate] = useState("");
  const [fulfilment, setFulfilment] = useState<Fulfilment>("pickup");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<OrderLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const issues = validateLines(lines, info.catalogue, info.business);
  const priced = priceLines(lines, info.catalogue);
  const saved = offerSavings(priced);
  const total = itemsTotal(priced) + (fulfilment === "delivery" ? info.business.deliveryFeePaise : 0);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (issues.length) return setError(issues[0]!.message);
    setBusy(true);
    try {
      const out = await client.post<{ orderNo: string }>(`/api/public/order/${token}`, {
        customerName: name,
        phone: info.phone,
        requiredDate: date,
        requiredTime: "",
        fulfilment,
        address,
        notes,
        lines,
      });
      onSent(out.orderNo);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <form className="stagger space-y-5 pb-2" onSubmit={send}>
      <Card>
        <h2 className="mb-3 text-base font-semibold">Your details</h2>
        <div className="space-y-4">
          <Field label="Your name" htmlFor="name" required>
            <Input id="name" required value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <p className="text-sm text-slate-600">Mobile: {info.phone}</p>
          <Field label="When do you need it?" required>
            <Picker aria-label="When do you need it?" required min={todayIso()} value={date} onChange={setDate} />
          </Field>
          <SegmentedControl
            label="Pickup or delivery"
            fullWidth
            value={fulfilment}
            onChange={setFulfilment}
            options={[
              { value: "pickup", label: "I will pick up" },
              { value: "delivery", label: "Deliver to me" },
            ]}
          />
          {fulfilment === "delivery" ? (
            <Field label="Complete address" htmlFor="address" required>
              <Textarea id="address" rows={3} required value={address} onChange={(e) => setAddress(e.target.value)} />
            </Field>
          ) : null}
        </div>
      </Card>
      <section>
        <h2 className="mb-2 text-base font-semibold">Your items</h2>
        <LineEditor lines={lines} onChange={setLines} catalogue={info.catalogue} issues={tried ? issues : []} />
      </section>
      <Card>
        <Field label="Anything else?" htmlFor="notes" optional>
          <Textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </Card>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <p className="panel p-4 text-center text-sm text-slate-600">
        Estimated total {saved > 0 ? <s className="tabular-nums">{formatMoney(total + saved)}</s> : null} <b className="text-xl text-ink tabular-nums">{formatMoney(total)}</b>. We confirm availability before this is a booking.
        {saved > 0 ? <span className="mt-1 block font-semibold text-status-success-fg">Our offer saves you {formatMoney(saved)}.</span> : null}
      </p>
      <Button type="submit" fullWidth size="lg" disabled={busy}>
        {busy ? "Sending…" : "Send my order"}
      </Button>
    </form>
  );
}
