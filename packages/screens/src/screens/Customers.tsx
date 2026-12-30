/** Everyone who has bought, or was added by hand, people and businesses. A row opens the customer's own page (screens/CustomerDetail). */
import { useState, type CSSProperties } from "react";
import { Plus, Users } from "lucide-react";
import { formatDay, formatMoney, type Customer } from "@hetal/core";
import { Button, EmptyState, SearchInput, StatusBadge, cn, useShortcuts, keyLabel } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { CustomerForm, blankCustomer, customerValues, type CustomerValues } from "../parts/CustomerForm";
import { ExportButton } from "../parts/ExportControls";
import { longDate } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";

export function CustomersScreen() {
  const { client, nav } = useApp();
  // Remembered, so coming back from a customer's page finds the same list.
  const [search, setSearch] = useRemembered<string>("customer-search", "");
  /** A saved customer being edited, or a new one (with whatever was being searched for already filled in). */
  const [editing, setEditing] = useState<CustomerValues | null>(null);
  const query = useQuery(() => client.get<Customer[]>("/api/customers", { search }), [search]);
  const rows = query.data ?? [];
  const addNew = () => {
    const typed = search.trim();
    const digits = typed.replace(/\D/g, "");
    const isNumber = typed !== "" && /^[\d\s+-]+$/.test(typed);
    setEditing({ ...blankCustomer, name: isNumber ? "" : typed, phone: isNumber && digits.length >= 10 ? digits.slice(-10) : "" });
  };
  useShortcuts([{ keys: "alt+a", label: "Add customer", group: "Customers", bar: true, run: addNew }]);
  const add = (
    <Button onClick={addNew}>
      <Plus size={16} /> Add customer ({keyLabel("alt+a")})
    </Button>
  );

  return (
    <Page
      wide
      title="Customers"
      description="One per mobile number. Orders add their customers here too."
      actions={
        <>
          <ExportButton kind="customers" group="Customers" />
          {add}
        </>
      }
    >
      <SearchInput className="mb-4 w-full sm:w-80" label="Search customers" placeholder="Name, company, mobile or last 4 digits" value={search} onChange={setSearch} autoFocus />
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {query.loading ? (
        <Loading />
      ) : rows.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Name</th>
                <th>Mobile</th>
                <th className="max-lg:hidden">GSTIN</th>
                <th className="max-md:hidden">Address</th>
                <th className="max-xl:hidden">Notes</th>
                <th className="text-right">Orders</th>
                <th className="text-right">Total spent</th>
                <th className="text-right">Due</th>
                <th>Last order</th>
                <th className="max-lg:hidden">Added</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c, i) => (
                <tr key={c.id} className={cn("cursor-pointer", i < 12 && "row-enter")} style={i < 12 ? ({ "--i": Math.min(i, 6) } as CSSProperties) : undefined} onClick={() => nav.push(`/customers/${c.ref}`)}>
                  <td className="max-w-56 min-w-36">
                    <button type="button" className="text-left font-semibold">
                      {c.kind === "business" && c.companyName ? c.companyName : c.name}
                    </button>
                    {c.kind === "business" ? (
                      <span className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
                        <StatusBadge tone="info">Business</StatusBadge>
                        {c.companyName ? c.name : null}
                      </span>
                    ) : null}
                    {c.email ? (
                      <span className="block truncate text-xs text-slate-500" title={c.email}>
                        {c.email}
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap tabular-nums">
                    {c.phone}
                    {c.altPhone ? <span className="block text-xs text-slate-500">{c.altPhone}</span> : null}
                  </td>
                  <td className="whitespace-nowrap text-slate-600 tabular-nums max-lg:hidden">{c.gstin || "—"}</td>
                  <td className="max-w-64 min-w-40 text-slate-600 max-md:hidden">
                    <span className="line-clamp-1" title={c.address}>
                      {c.address || "—"}
                    </span>
                  </td>
                  <td className="max-w-52 min-w-32 text-slate-600 max-xl:hidden">
                    <span className="line-clamp-1" title={c.notes}>
                      {c.notes || "—"}
                    </span>
                  </td>
                  <td className="text-right font-semibold tabular-nums">{c.orderCount}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{c.valuePaise ? formatMoney(c.valuePaise) : "—"}</td>
                  <td className={cn("text-right whitespace-nowrap tabular-nums", c.duePaise > 0 ? "font-semibold text-status-warning-fg" : "text-slate-500")}>{c.duePaise > 0 ? formatMoney(c.duePaise) : "—"}</td>
                  <td className="whitespace-nowrap">
                    {c.lastOrderDate ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Open that day in the order book"
                        onClick={(e) => {
                          e.stopPropagation();
                          nav.push(`/orders?date=${c.lastOrderDate}`);
                        }}
                      >
                        {formatDay(c.lastOrderDate)}
                      </Button>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-slate-600 max-lg:hidden">{longDate(c.createdAt.slice(0, 10))}</td>
                  <td className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing(customerValues(c));
                      }}
                    >
                      Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState className="panel" icon={Users} title={search ? "No customers found" : "No customers yet"} action={add} />
      )}
      {editing ? <CustomerForm customer={editing} onClose={() => setEditing(null)} onSaved={query.reload} /> : null}
    </Page>
  );
}
