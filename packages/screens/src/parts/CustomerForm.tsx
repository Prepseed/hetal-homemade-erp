/** Every detail of a customer, a person or a business, for adding one and for keeping one up to date. */
import { GST_STATES, gstinState, todayIso, type Customer } from "@hetal/core";
import { Combobox, Field, Input, PhoneInput, Picker, SegmentedControl, Textarea } from "@hetal/ui";
import { useApp } from "../context";
import { MoreDetails } from "./MoreDetails";
import { RecordModal } from "./RecordModal";

export interface CustomerValues {
  id?: string;
  kind: "person" | "business";
  /** For a business: the person to ask for. */
  name: string;
  companyName: string;
  phone: string;
  altPhone: string;
  email: string;
  /** YYYY-MM-DD or "". */
  birthday: string;
  anniversary: string;
  gstin: string;
  /** GST state code, or "" for the shop's own state. */
  stateCode: string;
  address: string;
  notes: string;
}

export const blankCustomer: CustomerValues = { kind: "person", name: "", companyName: "", phone: "", altPhone: "", email: "", birthday: "", anniversary: "", gstin: "", stateCode: "", address: "", notes: "" };

/** Only what the form edits: totals and dates of record stay out of what is sent back. */
export const customerValues = ({ id, kind, name, companyName, phone, altPhone, email, birthday, anniversary, gstin, stateCode, address, notes }: Customer): CustomerValues => ({
  id,
  kind: kind ?? "person",
  name,
  companyName: companyName ?? "",
  phone,
  altPhone,
  email,
  birthday,
  anniversary,
  gstin,
  stateCode: stateCode ?? "",
  address,
  notes,
});

/** How far a mobile number has got: it takes all ten digits. */
const counted = (digits: string) => (digits && digits.length < 10 ? `${digits.length} of 10 digits` : undefined);

const STATE_OPTIONS = [{ value: "", label: "Same as the shop" }, ...Object.entries(GST_STATES).map(([code, name]) => ({ value: code, label: name, hint: code }))];

export function CustomerForm({ customer, onClose, onSaved }: { customer: CustomerValues; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  const isNew = !customer.id;
  const today = todayIso();

  const save = async ({ id, ...values }: CustomerValues) => {
    // Turned back into a person, the company's name and GSTIN go with the company.
    const body = values.kind === "business" ? values : { ...values, companyName: "", gstin: customer.kind === "business" ? "" : values.gstin };
    // An unchanged number is left out, and the server keeps the one it has.
    if (id) await client.patch(`/api/customers/${id}`, { ...body, phone: body.phone === customer.phone ? undefined : body.phone });
    else await client.post("/api/customers", body);
    onSaved();
  };

  return (
    <RecordModal title={isNew ? "Add customer" : `Edit ${customer.companyName || customer.name}`} initial={customer} onClose={onClose} save={save}>
      {(v, set, errors) => {
        const business = v.kind === "business";
        const fromGstin = gstinState(v.gstin);
        const state = (
          <Field label="State" htmlFor="c-state" optional error={errors.stateCode} hint={fromGstin ? "From the GSTIN" : "Another state means IGST"}>
            <Combobox id="c-state" aria-label="State" searchPlaceholder="Search states…" disabled={Boolean(fromGstin)} value={fromGstin || v.stateCode} options={STATE_OPTIONS} onChange={(stateCode) => set({ stateCode })} />
          </Field>
        );
        const gstin = (
          <Field label="GSTIN" htmlFor="c-gstin" hint="Needed for a GST invoice" optional error={errors.gstin}>
            <Input id="c-gstin" autoCapitalize="characters" maxLength={15} value={v.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} />
          </Field>
        );
        return (
          <>
            <SegmentedControl
              label="Person or business"
              value={v.kind}
              onChange={(kind) => set({ kind })}
              options={[
                { value: "person", label: "Person" },
                { value: "business", label: "Business" },
              ]}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mobile number" htmlFor="c-phone" error={errors.phone} hint={counted(v.phone)}>
                <PhoneInput id="c-phone" autoFocus={isNew && !customer.phone} value={v.phone} onChange={(phone) => set({ phone })} />
              </Field>
              <Field label={business ? "Contact person" : "Name"} htmlFor="c-name" error={errors.name}>
                <Input id="c-name" autoFocus={!isNew || (customer.phone !== "" && customer.name === "")} value={v.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
            </div>
            {business ? (
              <>
                <Field label="Company name" htmlFor="c-company" error={errors.companyName}>
                  <Input id="c-company" maxLength={160} value={v.companyName} onChange={(e) => set({ companyName: e.target.value })} />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  {gstin}
                  {state}
                </div>
              </>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={business ? "Billing address" : "Address"} htmlFor="c-address" optional error={errors.address}>
                <Textarea id="c-address" rows={2} value={v.address} onChange={(e) => set({ address: e.target.value })} />
              </Field>
              <Field label="Notes" htmlFor="c-notes" hint="Preferences, allergies" optional error={errors.notes}>
                <Textarea id="c-notes" rows={2} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
              </Field>
            </div>
            <MoreDetails
              startOpen={Boolean(customer.altPhone || customer.email || customer.birthday || customer.anniversary || (customer.kind === "person" && (customer.gstin || customer.stateCode)))}
              forceOpen={Boolean(errors.altPhone || errors.email || errors.birthday || errors.anniversary || (!business && (errors.gstin || errors.stateCode)))}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Other mobile" htmlFor="c-alt" optional error={errors.altPhone} hint={counted(v.altPhone)}>
                  <PhoneInput id="c-alt" value={v.altPhone} onChange={(altPhone) => set({ altPhone })} />
                </Field>
                <Field label="E-mail" htmlFor="c-email" optional error={errors.email}>
                  <Input id="c-email" type="email" inputMode="email" value={v.email} onChange={(e) => set({ email: e.target.value })} />
                </Field>
                <Field label="Birthday" htmlFor="c-birthday" optional error={errors.birthday}>
                  <Picker id="c-birthday" aria-label="Birthday" placeholder="DD/MM/YYYY" max={today} value={v.birthday} onChange={(birthday) => set({ birthday })} />
                </Field>
                <Field label="Anniversary" htmlFor="c-anniversary" optional error={errors.anniversary}>
                  <Picker id="c-anniversary" aria-label="Anniversary" placeholder="DD/MM/YYYY" max={today} value={v.anniversary} onChange={(anniversary) => set({ anniversary })} />
                </Field>
                {business ? null : state}
                {/* A GSTIN typed before customers were marked as businesses stays editable. */}
                {!business && customer.gstin && customer.kind === "person" ? gstin : null}
              </div>
            </MoreDetails>
          </>
        );
      }}
    </RecordModal>
  );
}
