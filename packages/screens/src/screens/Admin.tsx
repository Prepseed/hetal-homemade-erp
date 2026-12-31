import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { FileSpreadsheet, Plus } from "lucide-react";
import { GST_STATES, ROLES, ROLE_LABELS, THRESHOLD_NOTE, formatDateTime, formatWeight, gstinState, type Role, type Settings, type StaffUser } from "@hetal/core";
import { ApiError, errorMessage } from "@hetal/core/client";
import { Button, Card, Checkbox, Combobox, Field, Input, Kbd, Notice, StatusBadge, Textarea, cn, enterAdvance, keyLabel, useShortcuts, useToast, PhoneInput } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { RecordModal, paise, rupees } from "../parts/RecordModal";
import { parseWeight } from "../parts/counterState";
import { LoadError, Loading, Page } from "../parts/shared";

type UserForm = Omit<StaffUser, "id"> & { id?: string; password?: string; currentPassword?: string };

export function StaffScreen() {
  const { client, user } = useApp();
  const [editing, setEditing] = useState<UserForm | null>(null);
  const query = useQuery(() => client.get<StaffUser[]>("/api/users"), [], ["users"]);
  const addPerson = () => setEditing({ name: "", email: "", phone: "", roles: ["sales"], isActive: true });
  useShortcuts([{ keys: "alt+a", label: "Add person", group: "Staff", bar: true, run: addPerson }]);

  return (
    <Page
      wide
      title="Staff"
      description="Each person signs in as themselves, so every change on an order carries a name."
      actions={
        <Button onClick={addPerson}>
          <Plus size={16} /> Add person
        </Button>
      }
    >
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {!query.data ? (
        query.error ? null : <Loading />
      ) : (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Name</th>
                <th>E-mail (sign-in)</th>
                <th>Phone</th>
                <th>Role</th>
                <th>Status</th>
                <th>Last active</th>
                <th>Added</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {query.data.map((u, i) => (
                <tr key={u.id} className={cn(i < 12 && "row-enter")} style={i < 12 ? ({ "--i": Math.min(i, 6) } as CSSProperties) : undefined}>
                  <td className="font-medium">
                    {/* Edit is in the last column, out of sight on a narrow screen: the name opens the same form. */}
                    <button type="button" className="text-left underline-offset-2 hover:underline pointer-coarse:min-h-10" onClick={() => setEditing(u)}>
                      {u.name}
                    </button>
                  </td>
                  <td className="text-slate-600">{u.email}</td>
                  <td className="whitespace-nowrap tabular-nums">{u.phone || "—"}</td>
                  <td className="text-slate-600">{u.roles.map((r) => ROLE_LABELS[r]).join(", ")}</td>
                  <td>
                    <StatusBadge tone={!u.isActive ? "neutral" : u.locked ? "warning" : "success"}>{!u.isActive ? "Switched off" : u.locked ? "Locked" : "Active"}</StatusBadge>
                  </td>
                  <td className="whitespace-nowrap text-slate-600">{u.lastSeenAt ? formatDateTime(u.lastSeenAt) : "—"}</td>
                  <td className="whitespace-nowrap text-slate-600">{u.createdAt ? formatDateTime(u.createdAt) : "—"}</td>
                  <td className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>
                      Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing ? (
        <RecordModal
          title={editing.id ? editing.name : "Add person"}
          initial={editing}
          onClose={() => setEditing(null)}
          save={async ({ id, password, currentPassword, ...body }) => {
            const payload = { ...body, ...(password ? { password } : {}), ...(currentPassword ? { currentPassword } : {}) };
            await (id ? client.patch(`/api/users/${id}`, payload) : client.post("/api/users", payload));
            query.reload();
          }}
        >
          {(v, set, errors) => (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name" htmlFor="u-name" error={errors.name}>
                  <Input id="u-name" autoFocus value={v.name} onChange={(e) => set({ name: e.target.value })} />
                </Field>
                <Field label="E-mail (sign-in)" htmlFor="u-email" error={errors.email}>
                  <Input id="u-email" type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} />
                </Field>
                <Field label="Phone" htmlFor="u-phone" optional>
                  <PhoneInput id="u-phone" value={v.phone} onChange={(phone) => set({ phone })} />
                </Field>
                <Field label={v.id ? "New password" : "Password"} htmlFor="u-pass" error={errors.password} hint={v.id ? "Blank = unchanged" : "At least 10 characters"}>
                  <Input id="u-pass" type="password" autoComplete="new-password" value={v.password ?? ""} onChange={(e) => set({ password: e.target.value })} />
                </Field>
                {v.id && v.id === user?.id && (v.password || v.phone !== editing.phone) ? (
                  <Field label="Your current password" htmlFor="u-current" error={errors.currentPassword} hint="Needed to change your own mobile or password">
                    <Input id="u-current" type="password" autoComplete="current-password" value={v.currentPassword ?? ""} onChange={(e) => set({ currentPassword: e.target.value })} />
                  </Field>
                ) : null}
              </div>
              <fieldset>
                <legend className="mb-1 text-label font-medium">Roles {errors.roles ? <span className="text-red-600">· {errors.roles}</span> : null}</legend>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 pointer-coarse:gap-y-0">
                  {ROLES.map((role: Role) => (
                    <Checkbox key={role} label={ROLE_LABELS[role]} checked={v.roles.includes(role)} onChange={(e) => set({ roles: e.target.checked ? [...v.roles, role] : v.roles.filter((r) => r !== role) })} />
                  ))}
                </div>
              </fieldset>
              <Checkbox label="Can sign in" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
            </>
          )}
        </RecordModal>
      ) : null}
    </Page>
  );
}

export function SettingsScreen() {
  const { client, nav } = useApp();
  const canImport = useCan()("import");
  const query = useQuery(() => client.get<Settings>("/api/settings"), [], []);
  const toImport = () => nav.push("/settings/import");
  useShortcuts(canImport ? [{ keys: "i", label: "Import from Excel", group: "Settings", bar: true, run: toImport }] : []);
  if (query.error && !query.data) {
    return (
      <Page title="Settings">
        <LoadError message={query.error} onRetry={query.reload} />
      </Page>
    );
  }
  const actions = canImport ? (
    <Button variant="secondary" onClick={toImport}>
      <FileSpreadsheet size={16} /> Import from Excel <Kbd className="pointer-coarse:hidden">I</Kbd>
    </Button>
  ) : null;
  return (
    <Page title="Settings" actions={actions}>
      {query.data ? <SettingsForm initial={query.data} /> : <Loading />}
    </Page>
  );
}

const TEXT: [keyof Settings, string][] = [
  ["businessName", "Business name"],
  ["address", "Address"],
  // Both go on an e-invoice and an e-way bill as the seller's place.
  ["city", "City"],
  ["pincode", "PIN code"],
  ["phone", "Phone"],
  ["email", "E-mail"],
  ["gstin", "GSTIN"],
  ["invoicePrefix", "Invoice number prefix"],
  ["businessHours", "Business hours"],
  ["checkerName", "Final checker (printed on orders)"],
];
const NUMBERS: [keyof Settings, string, string][] = [
  ["gstRatePercent", "GST rate (%)", "Prices include GST"],
  ["mixed250MoreThanBoxes", "Mixed 250 g boxes: order must exceed", "boxes"],
  ["lateOrderDays", "Late if needed within (days)", "0 = only today, 1 = today or tomorrow"],
  ["swiggyCommissionPct", "Swiggy commission (%)", "Kept by Swiggy from each order"],
  ["zomatoCommissionPct", "Zomato commission (%)", "Kept by Zomato from each order"],
];

const STATE_OPTIONS = Object.entries(GST_STATES).map(([code, name]) => ({ value: code, label: name, hint: code }));

/** The weights offered as quick choices wherever something is sold by weight. */
function PackSizes({ sizes, error, onChange }: { sizes: number[]; error?: string; onChange: (sizes: number[]) => void }) {
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState("");

  const add = () => {
    const grams = parseWeight(typed);
    if (!grams || grams < 10 || grams > 50_000) return setProblem("A weight from 10 g to 50 kg, such as 125 or 1.5 kg");
    if (sizes.length >= 20 && !sizes.includes(grams)) return setProblem("At most 20 sizes");
    onChange([...new Set([...sizes, grams])].sort((a, b) => a - b));
    setTyped("");
    setProblem("");
  };

  return (
    <Field label="Usual pack sizes" htmlFor="pack-size" hint="Offered when something is sold by weight. Type one and press Enter." error={problem || error}>
      <div className="flex flex-wrap items-center gap-1.5">
        {sizes.map((size) => (
          <button
            key={size}
            type="button"
            aria-label={`Remove ${formatWeight(size)}`}
            title="Remove"
            onClick={() => onChange(sizes.filter((other) => other !== size))}
            className="flex items-center gap-1 rounded-full border border-border-control bg-surface px-2.5 py-1 text-xs tabular-nums hover:bg-brand-50 pointer-coarse:min-h-11"
          >
            {formatWeight(size)}
            <span aria-hidden="true" className="text-slate-400">
              ×
            </span>
          </button>
        ))}
        <Input
          id="pack-size"
          className="w-32"
          placeholder="Add: 125"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setProblem("");
          }}
          onKeyDown={(e) => {
            // Empty: Enter moves on to the next field, as everywhere in the form.
            if (e.key !== "Enter" || e.ctrlKey || e.metaKey || !typed.trim()) return;
            e.preventDefault();
            e.stopPropagation();
            add();
          }}
        />
      </div>
    </Field>
  );
}

function SettingsForm({ initial }: { initial: Settings }) {
  const { client } = useApp();
  const toast = useToast();
  const [values, setValues] = useState(initial);
  const [fee, setFee] = useState(rupees(initial.deliveryFeePaise));
  const [ewayAbove, setEwayAbove] = useState(rupees(initial.ewayThresholdPaise));
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  useEffect(() => setValues(initial), [initial]);

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setFields({});
    try {
      await client.patch("/api/settings", { ...values, deliveryFeePaise: paise(fee) ?? 0, ewayThresholdPaise: paise(ewayAbove) ?? 0 });
      toast.success("Settings saved");
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError) setFields(err.fields);
    }
  };
  useShortcuts([{ keys: "ctrl+s", label: "Save settings", group: "Settings", bar: true, run: () => void save() }]);

  return (
    <Card className="max-w-page">
      {/* The two halves stand side by side where there is room, so the whole form is one screen. */}
      <form className="grid gap-3 xl:grid-cols-2 xl:items-start xl:gap-x-6" onSubmit={save} onKeyDown={enterAdvance}>
        <section className="space-y-3">
          <h2 className="text-base font-semibold">Business details</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {TEXT.map(([key, label]) => (
              <Field key={key} label={label} htmlFor={key} error={fields[key]}>
                <Input
                  id={key}
                  value={String(values[key])}
                  onChange={(e) => {
                    const value = key === "gstin" ? e.target.value.toUpperCase() : e.target.value;
                    // A GSTIN starts with the code of the state it is registered in.
                    setValues({ ...values, [key]: value, ...(key === "gstin" && gstinState(value) ? { stateCode: gstinState(value) } : {}) });
                  }}
                />
              </Field>
            ))}
            <Field label="State" htmlFor="stateCode" hint="Sales to another state carry IGST" error={fields.stateCode}>
              <Combobox mode="type" id="stateCode" aria-label="State" value={values.stateCode} options={STATE_OPTIONS} onChange={(stateCode) => setValues({ ...values, stateCode })} />
            </Field>
          </div>
          <PackSizes sizes={values.packSizes} error={fields.packSizes} onChange={(packSizes) => setValues({ ...values, packSizes })} />
        </section>
        <section className="space-y-3 max-xl:border-t max-xl:border-border max-xl:pt-3">
          <h2 className="text-base font-semibold">Charges, tax and order rules</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Local delivery fee (₹)" htmlFor="fee">
              <Input id="fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
            </Field>
            {NUMBERS.map(([key, label, hint]) => (
              <Field key={key} label={label} htmlFor={key} hint={hint} error={fields[key]}>
                <Input id={key} type="number" min={0} step={key.endsWith("CommissionPct") ? "any" : 1} value={Number(values[key])} onChange={(e) => setValues({ ...values, [key]: Number(e.target.value) })} />
              </Field>
            ))}
            <Field label="Usual HSN code" htmlFor="defaultHsn" hint="For items with none of their own" error={fields.defaultHsn}>
              <Input id="defaultHsn" inputMode="numeric" maxLength={10} value={values.defaultHsn} onChange={(e) => setValues({ ...values, defaultHsn: e.target.value })} />
            </Field>
          </div>
          <Field label="Terms printed on invoices" htmlFor="invoiceTerms" optional error={fields.invoiceTerms}>
            <Textarea id="invoiceTerms" rows={3} maxLength={600} value={values.invoiceTerms} onChange={(e) => setValues({ ...values, invoiceTerms: e.target.value })} />
          </Field>
          <div>
            <Checkbox label="Stock cost includes GST" checked={values.stockCostIncludesTax} onChange={(e) => setValues({ ...values, stockCostIncludesTax: e.target.checked })} />
            <p className="mt-0.5 text-xs text-slate-500">Leave it unticked when the GST paid on purchases is claimed back: it is then not part of what stock cost.</p>
          </div>
          <div className="space-y-2 border-t border-border pt-3">
            <h3 className="text-sm font-semibold">E-invoice and e-way bill</h3>
            <Checkbox label="Make e-invoices for bills to a GSTIN" checked={values.einvoiceEnabled} onChange={(e) => setValues({ ...values, einvoiceEnabled: e.target.checked })} />
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="E-way bill needed above (₹)" htmlFor="eway-above" hint="Invoice value, with GST" error={fields.ewayThresholdPaise}>
                <Input id="eway-above" inputMode="decimal" value={ewayAbove} onChange={(e) => setEwayAbove(e.target.value)} />
              </Field>
            </div>
            <p className="text-xs text-slate-500">{THRESHOLD_NOTE}</p>
          </div>
        </section>
        {error ? <div className="xl:col-span-2"><Notice tone="error">{error}</Notice></div> : null}
        <Button type="submit" className="w-full sm:w-auto sm:justify-self-start xl:col-span-2">
          {/* One child, so the button's gap does not fall between the word and its key. */}
          <span>
            Save<span className="pointer-coarse:hidden"> ({keyLabel("ctrl+s")})</span>
          </span>
        </Button>
      </form>
    </Card>
  );
}
