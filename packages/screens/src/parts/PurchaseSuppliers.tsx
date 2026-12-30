/** Who is bought from: the list with what each is owed, and one supplier's own page. */
import { useState } from "react";
import { IndianRupee, Pencil, Plus, Truck } from "lucide-react";
import { GST_STATES, SUPPLIER_PAYMENT_METHOD_LABELS, formatDay, formatMoney, type SupplierDetail, type SupplierRow } from "@hetal/core";
import { Button, EmptyState, Link, SearchInput, StatusBadge, cn, useShortcuts } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { AuditList } from "./History";
import { BackButton, Facts, Panel, Section, useGoBack } from "./Insights";
import { PayDialog, SupplierDialog, supplierValues, type SupplierValues } from "./PurchaseDialogs";
import { KeyHint, PurchaseTable } from "./purchaseShared";
import { shortDate } from "./period";
import { LoadError, Loading, Page } from "./shared";

const money = (paise: number) => (paise > 0 ? formatMoney(paise) : "—");

/** Money paid beyond the goods: what of it is still with them, or that the figure owed already has it taken off. */
function CreditNote({ supplier: s }: { supplier: SupplierRow }) {
  if (!s.creditPaise) return null;
  return (
    <span className="block text-xs font-normal whitespace-nowrap text-status-success-fg">
      {s.creditLeftPaise ? `${formatMoney(s.creditLeftPaise)} in credit` : `after ${formatMoney(s.creditPaise)} credit`}
    </span>
  );
}

export function SuppliersTab({ rows, onEdit, onPay, onAdd }: { rows: SupplierRow[]; onEdit: (s: SupplierValues) => void; onPay: (s: SupplierRow) => void; onAdd: () => void }) {
  const { nav } = useApp();
  const [search, setSearch] = useRemembered<string>("supplier-search", "");
  const needle = search.trim().toLowerCase();
  const shown = rows.filter((s) => !needle || [s.name, s.contactName, s.phone, s.gstin].some((v) => v.toLowerCase().includes(needle)));
  const sum = (of: (s: SupplierRow) => number) => shown.reduce((total, s) => total + of(s), 0);

  if (!rows.length) {
    return (
      <EmptyState
        className="panel"
        icon={Truck}
        title="No suppliers yet"
        action={
          <Button onClick={onAdd}>
            <Plus size={16} /> Add supplier
          </Button>
        }
      />
    );
  }
  return (
    <div className="space-y-3">
      <SearchInput className="w-full sm:w-72" delay={100} label="Search suppliers" placeholder="Name, phone or GSTIN" value={search} onChange={setSearch} />
      <div className="table-card">
        <table className="table-quiet">
          <thead>
            <tr>
              <th>Supplier</th>
              <th className="max-sm:hidden">Phone</th>
              <th className="max-lg:hidden">GSTIN and state</th>
              <th className="text-right max-md:hidden">Purchases</th>
              <th className="text-right max-md:hidden">Bought</th>
              <th className="text-right">Owed</th>
              <th className="text-right max-xl:hidden">On order</th>
              <th className="max-lg:hidden">Last bought</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id} className="cursor-pointer" onClick={() => nav.push(`/purchases/supplier/${s.ref}`)}>
                <td className="min-w-36">
                  <button type="button" className="text-left font-semibold">
                    {s.name}
                  </button>
                  {s.contactName ? <span className="block text-xs text-slate-500">{s.contactName}</span> : null}
                  {s.phone ? <span className="block text-xs text-slate-500 tabular-nums sm:hidden">{s.phone}</span> : null}
                  {s.isActive ? null : <StatusBadge tone="neutral">Switched off</StatusBadge>}
                </td>
                <td className="whitespace-nowrap tabular-nums max-sm:hidden">{s.phone || "—"}</td>
                <td className="whitespace-nowrap max-lg:hidden">
                  {s.gstin || <span className="text-slate-500">Not registered</span>}
                  <span className="block text-xs text-slate-500">{GST_STATES[s.stateCode] ?? ""}</span>
                </td>
                <td className="text-right tabular-nums max-md:hidden">{s.purchases}</td>
                <td className="text-right whitespace-nowrap tabular-nums max-md:hidden">{money(s.boughtPaise)}</td>
                <td className={cn("text-right whitespace-nowrap tabular-nums", s.owedPaise ? "font-semibold text-status-warning-fg" : "text-slate-400")}>
                  {money(s.owedPaise)}
                  <CreditNote supplier={s} />
                </td>
                <td className="text-right whitespace-nowrap text-slate-600 tabular-nums max-xl:hidden">{money(s.onOrderPaise)}</td>
                <td className="whitespace-nowrap text-slate-600 max-lg:hidden">{s.lastBoughtOn ? shortDate(s.lastBoughtOn) : "—"}</td>
                <td className="text-right whitespace-nowrap">
                  <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
                    {s.owedPaise ? (
                      <Button size="sm" variant="secondary" onClick={() => onPay(s)}>
                        Pay
                      </Button>
                    ) : null}
                    {/* On a phone the row opens the supplier, which has Edit. */}
                    <Button size="sm" variant="ghost" className="max-sm:hidden" onClick={() => onEdit(supplierValues(s))}>
                      Edit
                    </Button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold">
              <td colSpan={2} className="px-3 py-2 max-sm:hidden">
                {shown.length} {shown.length === 1 ? "supplier" : "suppliers"}
              </td>
              <td className="px-3 py-2 sm:hidden">
                {shown.length} {shown.length === 1 ? "supplier" : "suppliers"}
              </td>
              <td className="max-lg:hidden" />
              <td className="max-md:hidden" />
              <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums max-md:hidden">{money(sum((s) => s.boughtPaise))}</td>
              <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums">{money(sum((s) => s.owedPaise))}</td>
              <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums max-xl:hidden">{money(sum((s) => s.onOrderPaise))}</td>
              <td className="max-lg:hidden" />
              <td />
            </tr>
          </tfoot>
        </table>
        {!shown.length ? <EmptyState variant="line" tone="neutral" title="Nothing matches the search." /> : null}
      </div>
    </div>
  );
}

/** One payment to a supplier, shared over what is owed to them, oldest first. */
export function SupplierPayDialog({ supplier, onClose, onPaid }: { supplier: SupplierRow; onClose: () => void; onPaid: () => void }) {
  const { client } = useApp();
  return (
    <PayDialog
      title={`Pay ${supplier.name}`}
      owedPaise={supplier.owedPaise}
      note={`${formatMoney(supplier.owedPaise)} is owed${supplier.creditPaise ? `, after ${formatMoney(supplier.creditPaise)} of credit` : ""}. The oldest purchase is paid first.`}
      onClose={onClose}
      onPay={async (payment) => {
        await client.post(`/api/suppliers/${supplier.ref}/payments`, payment);
        onPaid();
      }}
    />
  );
}

export function SupplierPage({ supplierRef }: { supplierRef: string }) {
  const { client, nav } = useApp();
  const goBack = useGoBack("/purchases");
  const query = useQuery(() => client.get<SupplierDetail>(`/api/suppliers/${supplierRef}`), [supplierRef], ["purchases"]);
  const [editing, setEditing] = useState<SupplierValues | null>(null);
  const [paying, setPaying] = useState(false);
  const s = query.data;
  const buy = () => s && nav.push(`/purchases?new=1&supplier=${s.id}`);

  useShortcuts([
    { keys: "esc", label: "Back", group: "This supplier", bar: true, run: goBack },
    { keys: "e", label: "Edit supplier", group: "This supplier", bar: true, disabled: !s, run: () => s && setEditing(supplierValues(s)) },
    { keys: "p", label: "Pay", group: "This supplier", bar: true, disabled: !s?.owedPaise, run: () => setPaying(true) },
    { keys: "alt+a", label: "New purchase", group: "This supplier", bar: true, disabled: !s?.isActive, run: buy },
  ]);

  return (
    <Page
      wide
      title={
        <span className="flex flex-wrap items-center gap-2">
          <BackButton onClick={goBack} />
          <span className="min-w-0 break-words">{s?.name ?? "Supplier"}</span>
          {s && !s.isActive ? <StatusBadge tone="neutral">Switched off</StatusBadge> : null}
          {s?.owedPaise ? <StatusBadge tone="warning">Owed {formatMoney(s.owedPaise)}</StatusBadge> : null}
          {s?.creditLeftPaise ? <StatusBadge tone="success">Credit {formatMoney(s.creditLeftPaise)}</StatusBadge> : null}
        </span>
      }
      actions={
        s ? (
          <>
            {s.isActive ? (
              <Button onClick={buy}>
                <Plus size={16} /> New purchase <KeyHint keys="alt+a" />
              </Button>
            ) : null}
            {s.owedPaise ? (
              <Button variant="secondary" onClick={() => setPaying(true)}>
                <IndianRupee size={16} /> Pay <KeyHint keys="p" />
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setEditing(supplierValues(s))}>
              <Pencil size={16} /> Edit <KeyHint keys="e" />
            </Button>
          </>
        ) : null
      }
    >
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {!s ? (
        query.error ? null : <Loading />
      ) : (
        <>
          <Panel title="Details">
            <Facts
              facts={[
                { label: "Contact person", value: s.contactName },
                { label: "Phone", value: s.phone ? <a href={`tel:${s.phone}`}>{s.phone}</a> : "" },
                { label: "E-mail", value: s.email },
                { label: "GSTIN", value: s.gstin || "Not registered" },
                { label: "State", value: GST_STATES[s.stateCode] ?? "" },
                { label: "Bought so far", value: money(s.boughtPaise) },
                { label: "Owed", value: money(s.owedPaise) },
                ...(s.creditPaise
                  ? [{ label: "Credit with them", value: `${formatMoney(s.creditLeftPaise)} left of ${formatMoney(s.creditPaise)} paid beyond goods received` }]
                  : []),
                { label: "On order", value: money(s.onOrderPaise) },
                { label: "Last bought", value: s.lastBoughtOn ? formatDay(s.lastBoughtOn) : "" },
                ...(s.address ? [{ label: "Address", value: s.address, wide: true }] : []),
                ...(s.notes ? [{ label: "Notes", value: s.notes, wide: true }] : []),
              ]}
            />
          </Panel>
          <Section title="Purchases" className="mt-3">
            {s.list.length ? <PurchaseTable rows={s.list} withSupplier={false} /> : <p className="panel p-3 text-sm text-slate-500">Nothing bought from them yet.</p>}
          </Section>
          <Section title="Payments" className="mt-3">
            {s.payments.length ? (
              <div className="table-card">
                <table className="table-quiet">
                  <thead>
                    <tr>
                      <th>Paid on</th>
                      <th>Purchase</th>
                      <th>How</th>
                      <th>Reference</th>
                      <th className="text-right">Amount</th>
                      <th>Recorded by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="whitespace-nowrap">{formatDay(p.paidOn)}</td>
                        <td className="whitespace-nowrap">
                          <Link href={`/purchases/${p.purchaseRef}`} className="font-semibold text-brand-700 hover:underline">
                            {p.purchaseNo}
                          </Link>
                        </td>
                        <td>{SUPPLIER_PAYMENT_METHOD_LABELS[p.method]}</td>
                        <td className="text-slate-600">{p.reference || "—"}</td>
                        <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(p.amountPaise)}</td>
                        <td>{p.by}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="panel p-3 text-sm text-slate-500">Nothing paid yet.</p>
            )}
          </Section>
          <Section title="History" className="mt-3">
            <div className="panel p-3">
              <AuditList entries={s.history} />
            </div>
          </Section>
        </>
      )}
      {editing ? <SupplierDialog supplier={editing} onClose={() => setEditing(null)} onSaved={() => query.reload()} /> : null}
      {paying && s ? <SupplierPayDialog supplier={s} onClose={() => setPaying(false)} onPaid={query.reload} /> : null}
    </Page>
  );
}
