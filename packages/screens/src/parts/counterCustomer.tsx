/**
 * Whose bill it is. Type a name, mobile or its last four digits, ↑ ↓, Enter. Nobody found: a name and a mobile number
 * add them without leaving the bill.
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { UserPlus } from "lucide-react";
import { ApiError, errorMessage } from "@hetal/core/client";
import { posCustomerSchema, type PosCustomer, type PosCustomerAdded } from "@hetal/core";
import { Button, Field, Input, Modal, Notice, enterAdvance, keyLabel, useToast } from "@hetal/ui";
import { useApp } from "../context";

type Row = { key: string; customer: PosCustomer | null } | { key: "add" };

export function CustomerDialog({ onPick, onClose }: { onPick: (customer: PosCustomer | null) => void; onClose: () => void }) {
  const { client } = useApp();
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<PosCustomer[]>([]);
  const [searched, setSearched] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState<{ name: string; phone: string } | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(
      () => {
        client
          .get<PosCustomer[]>("/api/pos/customers", { search: term.trim() })
          .then((rows) => {
            if (stale) return;
            setFound(rows);
            setSearched(term);
            setActive(0);
            setError("");
          })
          .catch((err) => !stale && setError(errorMessage(err)));
      },
      term ? 150 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [term]);

  const typed = term.trim();
  const rows: Row[] = [...(typed ? [] : [{ key: "walkin", customer: null }]), ...found.map((c) => ({ key: c.id, customer: c })), { key: "add" as const }];
  const at = Math.min(active, rows.length - 1);

  const startAdding = () => {
    const digits = typed.replace(/\D/g, "");
    const isNumber = typed !== "" && /^[\d\s+-]+$/.test(typed);
    setAdding({ name: isNumber ? "" : typed, phone: isNumber && digits.length >= 10 ? digits.slice(-10) : isNumber && digits.length > 4 ? digits : "" });
  };
  const pick = (row: Row | undefined) => {
    if (!row) return;
    if ("customer" in row) onPick(row.customer);
    else startAdding();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      return startAdding();
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Not the rows of an older search.
      if (searched === term) pick(rows[at]);
    }
  };

  useEffect(() => {
    body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at]);

  return (
    <Modal open onClose={onClose} title={adding ? "New customer" : "Customer for this bill"} size="lg" phone="top">
      {adding ? (
        <AddCustomer start={adding} onBack={() => setAdding(null)} onAdded={onPick} />
      ) : (
        <div className="space-y-2">
          <input
            autoFocus
            className="input"
            aria-label="Find a customer"
            placeholder="Name, mobile or last 4 digits"
            autoComplete="off"
            enterKeyHint="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {error ? <Notice tone="error">{error}</Notice> : null}
          <div className="table-card max-h-[55dvh] overflow-y-auto">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Mobile</th>
                  <th className="max-sm:hidden">Business</th>
                  <th className="max-md:hidden">Address</th>
                </tr>
              </thead>
              <tbody ref={body}>
                {rows.map((row, i) => (
                  <tr key={row.key} aria-selected={i === at} className="cursor-pointer" onClick={() => pick(row)}>
                    {"customer" in row ? (
                      <>
                        <td className="font-medium">{row.customer?.name ?? "Walk-in customer"}</td>
                        <td className="whitespace-nowrap tabular-nums">{row.customer?.phone ?? <span className="text-slate-500">No name or number</span>}</td>
                        <td className="max-sm:hidden">
                          {row.customer?.companyName}
                          {row.customer?.gstin ? <span className="block text-xs text-slate-500">{row.customer.gstin}</span> : null}
                        </td>
                        <td className="max-w-56 truncate text-slate-600 max-md:hidden">{row.customer?.address}</td>
                      </>
                    ) : (
                      <td colSpan={4} className="font-semibold text-brand-700">
                        <span className="flex items-center gap-1.5">
                          <UserPlus size={15} /> Add {typed ? `“${typed}”` : "a new customer"} ({keyLabel("alt+a")})
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

function AddCustomer({ start, onAdded, onBack }: { start: { name: string; phone: string }; onAdded: (customer: PosCustomer) => void; onBack: () => void }) {
  const { client } = useApp();
  const toast = useToast();
  const [name, setName] = useState(start.name);
  const [phone, setPhone] = useState(start.phone);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const busy = useRef(false);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy.current) return;
    const parsed = posCustomerSchema.safeParse({ name, phone });
    if (!parsed.success) return setFields(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    busy.current = true;
    setError("");
    try {
      const { customer, existing } = await client.post<PosCustomerAdded>("/api/pos/customers", { name, phone });
      if (existing) toast.info(`That number is already saved as ${customer.name}`);
      onAdded(customer);
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError) setFields(err.fields);
    } finally {
      busy.current = false;
    }
  };

  return (
    <form
      className="space-y-3"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey || (e.target as HTMLElement).dataset.last !== undefined)) {
          e.preventDefault();
          return void submit();
        }
        enterAdvance(e);
      }}
    >
      <Field label="Name" htmlFor="new-name" error={fields.name}>
        <Input id="new-name" autoFocus={!start.name} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Mobile" htmlFor="new-phone" error={fields.phone}>
        <Input id="new-phone" data-last autoFocus={Boolean(start.name)} inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onBack}>
          Back to search
        </Button>
        <Button type="submit">Add and use</Button>
      </div>
    </form>
  );
}
