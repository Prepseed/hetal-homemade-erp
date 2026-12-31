/**
 * E-invoices and e-way bills on screen: where an invoice stands with each government portal, the file to upload there,
 * and where the portal's answer is written down. Only what the invoice does not already hold is asked for.
 */
import { useState, type ReactNode } from "react";
import { errorMessage } from "@hetal/core/client";
import {
  EINVOICE_PORTAL,
  EWAY_PORTAL,
  GST_STATES,
  TIME_ZONE,
  TRANSPORT_MODES,
  TRANSPORT_MODE_LABELS,
  formatDay,
  formatMoney,
  portalWarning,
  type ComplianceDetails,
  type InvoiceCompliance,
  type OrderCompliance,
  type PortalFile,
  type PortalFileKind,
  type PortalImport,
  type PortalItem,
  type PortalState,
  type ShipTo,
} from "@hetal/core";
import { Button, Card, CardHeader, Checkbox, Combobox, DatePicker, DateTimePicker, Field, FileDrop, Input, Notice, SegmentedControl, StatusBadge, Textarea, useShortcuts, useToast, type StatusTone } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { FormDialog, hasMouse, useSave } from "./FormDialog";
import { MoreDetails } from "./MoreDetails";
import { saveJson } from "./download";

const STATE_OPTIONS = Object.entries(GST_STATES).map(([value, label]) => ({ value, label: `${label} (${value})` }));
const site = (url: string) => url.replace("https://", "");

export const PORTAL_STATE: Record<PortalState, [string, StatusTone]> = {
  not_needed: ["Not needed", "neutral"],
  waiting: ["Waiting", "warning"],
  done: ["Recorded", "success"],
  cancelled: ["Cancelled on portal", "error"],
};

/** A portal's date and time, which is already India's. */
export const portalStamp = (value: string) => (value ? `${formatDay(value.slice(0, 10))}, ${value.slice(11)}` : "");
const nowIndia = () => new Date().toLocaleString("sv-SE", { timeZone: TIME_ZONE }).slice(0, 16).replace(" ", "T");

/** The JSON the portal gives back, read here instead of typing the numbers. */
export function ResultFileButton({ label = "Read the portal's file", anywhere, onDone }: { label?: string; anywhere?: boolean; onDone?: (result: PortalImport) => void }) {
  const { client } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const read = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 2_400_000) throw new Error("That file is too big: download fewer invoices at a time.");
      const result = await client.post<PortalImport>("/api/compliance/results", { content: await file.text() });
      if (result.recorded.length) toast.success(`Recorded ${result.recorded.join(", ")}`);
      if (result.skipped.length) toast.error(`Not recorded: ${result.skipped.join("; ")}`);
      onDone?.(result);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return <FileDrop anywhere={anywhere} accept=".json,application/json" disabled={busy} label={busy ? "Reading…" : label} hint="Drag the JSON file here, or press to choose" onFiles={(files) => void read(files[0])} className="w-auto py-1.5" />;
}

/* ---------------------------------------------------------------- the dialogs */

interface DialogProps {
  orderId: string;
  invoice: InvoiceCompliance;
  onClose: () => void;
  onSaved: (data: OrderCompliance) => void;
}

/** What the file still needs, then the file itself. */
function SendDialog({ orderId, invoice, kind, lastVehicle, shopPincode, onClose, onSaved }: DialogProps & { kind: "einvoice" | "eway"; lastVehicle: string; shopPincode: string }) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const eway = kind === "eway";
  const [d, setD] = useState<ComplianceDetails>(() => ({
    ...invoice.details,
    vehicleNo: invoice.details.vehicleNo || (eway && invoice.details.transportMode === "road" ? lastVehicle : ""),
  }));
  // With an IRN the portal already holds the parties and items: only the transport is sent.
  const hasIrn = invoice.einvoice === "done";
  const [via, setVia] = useState<"eway_irn" | "eway">(hasIrn ? "eway_irn" : "eway");
  const places = !(eway && via === "eway_irn");
  const set = (patch: Partial<ComplianceDetails>) => setD((v) => ({ ...v, ...patch }));
  const setShip = (patch: Partial<ShipTo>) => setD((v) => ({ ...v, shipTo: { ...v.shipTo!, ...patch } }));
  const err = (name: string) => fields[`details.${name}`];
  const mode = d.transportMode;
  const byVehicle = mode === "road" || mode === "ship";
  const samePincode = (d.shipTo ?? d).pincode.replace(/\s/g, "") === shopPincode;
  // With the town and pincode already there, the cursor starts at the vehicle: what is typed next is its number.
  const placed = eway && byVehicle && Boolean((d.shipTo ?? d).city && (d.shipTo ?? d).pincode);

  const submit = () =>
    void save(
      async () => {
        // A vehicle offered from last time is not kept unless it was on screen.
        const details = { ...d, vehicleNo: eway || invoice.detailsSaved ? d.vehicleNo : "" };
        onSaved(await client.post<OrderCompliance>(`/api/orders/${orderId}/compliance`, { action: "details", invoiceId: invoice.invoiceId, details }));
        const made: PortalFileKind = eway ? via : "einvoice";
        const file = await client.post<PortalFile>("/api/compliance/files", { kind: made, invoiceIds: [invoice.invoiceId] });
        if (!file.count) throw new Error(file.skipped[0]?.problems.join(" ") ?? "No file was made");
        saveJson(file.fileName, file.content);
        onClose();
      },
      eway ? "Downloaded: upload it, then record the e-way bill number" : "Downloaded: upload it, then record the IRN",
    );

  const townAndPin = (prefix: string, value: { city: string; pincode: string }, patch: (p: { city?: string; pincode?: string }) => void, whose: string, errorKey: string, focus: boolean) => (
    <div className="grid grid-cols-2 gap-2">
      <Field label={`${whose} city`} htmlFor={`${prefix}-city`} error={err(`${errorKey}city`)}>
        <Input id={`${prefix}-city`} autoFocus={focus && hasMouse()} maxLength={50} value={value.city} onChange={(e) => patch({ city: e.target.value })} />
      </Field>
      <Field label="Pincode" htmlFor={`${prefix}-pin`} error={err(`${errorKey}pincode`)}>
        <Input id={`${prefix}-pin`} inputMode="numeric" maxLength={7} value={value.pincode} onChange={(e) => patch({ pincode: e.target.value.replace(/[^\d ]/g, "") })} />
      </Field>
    </div>
  );

  return (
    <FormDialog title={`${eway ? "E-way bill" : "E-invoice"} for ${invoice.invoiceNo}`} submit="Download the file" busy={busy} error={error} onClose={onClose} onSubmit={submit}>
      <p className="text-sm text-slate-600">
        {invoice.buyer || "Cash customer"} · {formatMoney(invoice.totalPaise)}
      </p>
      {eway && hasIrn ? (
        <SegmentedControl
          label="Where the file is uploaded"
          fullWidth
          value={via}
          onChange={setVia}
          options={[
            { value: "eway_irn", label: "E-invoice portal (by IRN)" },
            { value: "eway", label: "E-way bill portal" },
          ]}
        />
      ) : null}

      {places && !(eway && d.shipTo) ? (
        <>
          <p className="text-xs break-words text-slate-500">{d.address || "The invoice has no address: add it under More details."}</p>
          {townAndPin("buyer", d, set, "Buyer's", "", !placed)}
        </>
      ) : null}
      {places && d.shipTo && !invoice.against ? (
        <>
          <p className="text-xs break-words text-slate-500">Delivered to: {d.shipTo.address}</p>
          {townAndPin("ship", d.shipTo, setShip, "Delivery", "shipTo.", eway && !placed)}
        </>
      ) : null}

      {eway ? (
        <>
          <SegmentedControl label="Transport" fullWidth value={mode} onChange={(transportMode) => set({ transportMode })} options={TRANSPORT_MODES.map((m) => ({ value: m, label: TRANSPORT_MODE_LABELS[m] }))} />
          {byVehicle ? (
            <Field label="Vehicle number" htmlFor="vehicle" error={err("vehicleNo")} hint={d.vehicleNo && d.vehicleNo === lastVehicle && !invoice.details.vehicleNo ? "The one used last time" : undefined}>
              {/* Selected on arrival: typing another number replaces the one offered from last time. */}
              <Input id="vehicle" autoFocus={(!places || placed) && hasMouse()} onFocus={(e) => e.target.select()} autoCapitalize="characters" maxLength={20} placeholder="GJ01AB1234" value={d.vehicleNo} onChange={(e) => set({ vehicleNo: e.target.value.toUpperCase() })} />
            </Field>
          ) : null}
          {mode !== "road" ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Transport document no." htmlFor="doc-no" error={err("transDocNo")}>
                <Input id="doc-no" maxLength={15} value={d.transDocNo} onChange={(e) => set({ transDocNo: e.target.value })} />
              </Field>
              <DatePicker label="Document date" value={d.transDocDate} error={err("transDocDate")} onChange={(transDocDate) => set({ transDocDate })} />
            </div>
          ) : null}
          <Field label="Distance (km)" htmlFor="distance" error={err("distanceKm")} hint={samePincode ? "Same pincode as the shop: enter 1 to 100" : "Left empty, the portal works it out from the pincodes"}>
            <Input id="distance" inputMode="numeric" maxLength={4} value={d.distanceKm || ""} onChange={(e) => set({ distanceKm: Number(e.target.value.replace(/\D/g, "")) })} />
          </Field>
        </>
      ) : null}

      <MoreDetails forceOpen={(places && d.address.trim().length < 3) || Boolean(err("transporterId") || err("address"))}>
        {places ? (
          <>
            <Field label="Buyer's address" htmlFor="address" error={err("address")}>
              <Textarea id="address" rows={2} maxLength={500} value={d.address} onChange={(e) => set({ address: e.target.value })} />
            </Field>
            {/* A credit note goes out to the buyer alone. The invoice's delivery address is left as it is. */}
            {invoice.against ? null : (
              <Checkbox
                label="The goods go to a different address"
                checked={Boolean(d.shipTo)}
                onChange={(e) => set({ shipTo: e.target.checked ? { name: "", address: "", city: "", pincode: "", stateCode: invoice.stateCode } : null })}
              />
            )}
            {d.shipTo && !invoice.against ? (
              <>
                <Field label="Delivery address" htmlFor="ship-address" error={err("shipTo.address")}>
                  <Textarea id="ship-address" rows={2} maxLength={500} value={d.shipTo.address} onChange={(e) => setShip({ address: e.target.value })} />
                </Field>
                <Field label="Received by (firm or person)" htmlFor="ship-name" optional>
                  <Input id="ship-name" maxLength={100} value={d.shipTo.name} onChange={(e) => setShip({ name: e.target.value })} />
                </Field>
                <Field label="Delivery state" htmlFor="ship-state">
                  <Combobox mode="type" id="ship-state" aria-label="Delivery state" placeholder="Type to choose a state" value={d.shipTo.stateCode || null} options={STATE_OPTIONS} onChange={(stateCode) => setShip({ stateCode })} />
                </Field>
              </>
            ) : null}
          </>
        ) : null}
        {eway ? (
          <>
            <Field label="Transporter ID" htmlFor="transporter" optional error={err("transporterId")} hint="Their GSTIN or enrolment number, if they will fill in the vehicle">
              <Input id="transporter" autoCapitalize="characters" maxLength={15} value={d.transporterId} onChange={(e) => set({ transporterId: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Transporter's name" htmlFor="transporter-name" optional>
              <Input id="transporter-name" maxLength={100} value={d.transporterName} onChange={(e) => set({ transporterName: e.target.value })} />
            </Field>
            {mode === "road" ? (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Lorry receipt no." htmlFor="lr-no" optional error={err("transDocNo")}>
                  <Input id="lr-no" maxLength={15} value={d.transDocNo} onChange={(e) => set({ transDocNo: e.target.value })} />
                </Field>
                <DatePicker label="Receipt date" optional value={d.transDocDate} error={err("transDocDate")} onChange={(transDocDate) => set({ transDocDate })} />
              </div>
            ) : null}
          </>
        ) : null}
      </MoreDetails>
      <p className="text-xs text-slate-500">
        Upload the file on the bulk-upload page at {site(eway && via === "eway" ? EWAY_PORTAL : EINVOICE_PORTAL)}, then record what the portal gives back.
      </p>
    </FormDialog>
  );
}

function IrnDialog({ orderId, invoice, onClose, onSaved, onImported }: DialogProps & { onImported: () => void }) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const record = invoice.einvoiceRecord?.cancelled ? null : invoice.einvoiceRecord;
  const [irn, setIrn] = useState(record?.irn ?? "");
  const [ackNo, setAckNo] = useState(record?.ackNo ?? "");
  const [ackDate, setAckDate] = useState(record?.ackDate ?? "");
  const [signedQr, setSignedQr] = useState("");

  return (
    <FormDialog
      title={`IRN of ${invoice.invoiceNo}`}
      submit="Save"
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() =>
        void save(async () => {
          onSaved(await client.post<OrderCompliance>(`/api/orders/${orderId}/compliance`, { action: "irn", invoiceId: invoice.invoiceId, irn: irn.replace(/\s/g, ""), ackNo, ackDate, signedQr: signedQr.trim() }));
          onClose();
        }, "IRN saved")
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <ResultFileButton
          anywhere
          label="Read the portal's JSON file"
          onDone={(result) => {
            onImported();
            if (result.recorded.length) onClose();
          }}
        />
        <span>or type it in:</span>
      </div>
      <Field label="IRN" htmlFor="irn" error={fields.irn}>
        <Input id="irn" autoFocus={hasMouse()} spellCheck={false} maxLength={80} className="font-mono text-xs" value={irn} onChange={(e) => setIrn(e.target.value)} />
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Ack. number" htmlFor="ack-no" error={fields.ackNo}>
          <Input id="ack-no" inputMode="numeric" maxLength={20} value={ackNo} onChange={(e) => setAckNo(e.target.value.replace(/\D/g, ""))} />
        </Field>
        <DateTimePicker label="Ack. date and time" value={ackDate} error={fields.ackDate} max={nowIndia()} onChange={setAckDate} />
      </div>
      <Field label="Signed QR text" htmlFor="qr" optional={Boolean(!record)} error={fields.signedQr} hint="From the portal's JSON. Without it the invoice prints no QR code.">
        <Textarea id="qr" rows={3} spellCheck={false} className="font-mono text-xs" value={signedQr} onChange={(e) => setSignedQr(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function EwayDialog({ orderId, invoice, lastVehicle, onClose, onSaved }: DialogProps & { lastVehicle: string }) {
  const { client } = useApp();
  const { save, busy, error, fields } = useSave();
  const record = invoice.ewayRecord?.cancelled ? null : invoice.ewayRecord;
  const [ewbNo, setEwbNo] = useState(record?.ewbNo ?? "");
  const [date, setDate] = useState(record?.date ?? "");
  const [validUntil, setValidUntil] = useState(record?.validUntil ?? "");
  const [vehicleNo, setVehicleNo] = useState(record?.vehicleNo ?? (invoice.details.transportMode === "road" ? invoice.details.vehicleNo || lastVehicle : ""));
  const [transporterId, setTransporterId] = useState(record?.transporterId ?? invoice.details.transporterId);

  return (
    <FormDialog
      title={`E-way bill of ${invoice.invoiceNo}`}
      submit="Save"
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() =>
        void save(async () => {
          onSaved(await client.post<OrderCompliance>(`/api/orders/${orderId}/compliance`, { action: "eway", invoiceId: invoice.invoiceId, ewbNo, date, validUntil, vehicleNo, transporterId }));
          onClose();
        }, "E-way bill saved")
      }
    >
      <Field label="E-way bill number" htmlFor="ewb-no" error={fields.ewbNo}>
        <Input id="ewb-no" autoFocus={hasMouse()} inputMode="numeric" maxLength={16} value={ewbNo} onChange={(e) => setEwbNo(e.target.value.replace(/[^\d ]/g, ""))} />
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <DateTimePicker label="Generated on" value={date} error={fields.date} max={nowIndia()} onChange={setDate} />
        <DateTimePicker label="Valid until" optional value={validUntil} error={fields.validUntil} defaultTime="23:45" onChange={setValidUntil} />
      </div>
      <Field label="Vehicle number" htmlFor="ewb-vehicle" optional error={fields.vehicleNo}>
        <Input id="ewb-vehicle" autoCapitalize="characters" maxLength={20} value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} />
      </Field>
      <MoreDetails forceOpen={Boolean(fields.transporterId)}>
        <Field label="Transporter ID" htmlFor="ewb-transporter" optional error={fields.transporterId}>
          <Input id="ewb-transporter" autoCapitalize="characters" maxLength={15} value={transporterId} onChange={(e) => setTransporterId(e.target.value.toUpperCase())} />
        </Field>
      </MoreDetails>
    </FormDialog>
  );
}

const CANCEL_COPY: Record<PortalItem, [string, string]> = {
  eway: ["E-way bill cancelled", "Cancel it on the e-way bill portal first. This only writes down that it was done."],
  einvoice: ["IRN cancelled", "Cancel it on the e-invoice portal first; after 24 hours that is not possible and a credit note is raised instead. This only writes down what was done."],
  file: ["Nothing left on the portal", "Say this only if the file was never uploaded, or what it made there has been cancelled."],
};

function CancelDialog({ orderId, invoice, which, onClose, onSaved }: DialogProps & { which: PortalItem }) {
  const { client } = useApp();
  const { save, busy, error } = useSave();
  const [how, setHow] = useState<"portal" | "credit_note">("portal");
  const [note, setNote] = useState("");
  const [title, explain] = CANCEL_COPY[which];

  return (
    <FormDialog
      title={`${title}: ${invoice.invoiceNo}`}
      submit="Save"
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() =>
        void save(async () => {
          onSaved(await client.post<OrderCompliance>(`/api/orders/${orderId}/compliance`, { action: "cancelled", invoiceId: invoice.invoiceId, which, how, note }));
          onClose();
        }, "Noted")
      }
    >
      <Notice tone="warning">{invoice.against && which === "einvoice" ? "Cancel it on the e-invoice portal first, which is possible for 24 hours after getting it. This only writes down that it was done." : explain}</Notice>
      {which === "einvoice" && !invoice.against ? (
        <SegmentedControl
          label="How it was corrected"
          fullWidth
          value={how}
          onChange={setHow}
          options={[
            { value: "portal", label: "Cancelled on the portal" },
            { value: "credit_note", label: "Credit note raised" },
          ]}
        />
      ) : null}
      <Field label={how === "credit_note" ? "Credit note number" : "Note"} htmlFor="cancel-note" optional>
        <Input id="cancel-note" autoFocus={hasMouse()} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/* ---------------------------------------------------------------- the card on an order */

function Problems({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-600">
      {list.slice(0, 3).map((p) => (
        <li key={p}>{p}</li>
      ))}
      {list.length > 3 ? <li>and {list.length - 3} more</li> : null}
    </ul>
  );
}

function Section({ name, state, children }: { name: string; state: PortalState; children: ReactNode }) {
  const [label, tone] = PORTAL_STATE[state];
  return (
    <section aria-label={name} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{name}</h3>
        <StatusBadge tone={tone}>{label}</StatusBadge>
      </div>
      {children}
    </section>
  );
}

type Open = { kind: "einvoice" | "eway" | "irn" | "ewb"; invoice: InvoiceCompliance } | { kind: "cancel"; invoice: InvoiceCompliance; which: PortalItem };

export function PortalCard({ orderId, changedKey, onRemake }: { orderId: string; /** Anything that means the invoice may be another one. */ changedKey: string; onRemake?: () => void }) {
  const { client } = useApp();
  const can = useCan();
  const billing = can("billing");
  const query = useQuery(() => client.get<OrderCompliance>(`/api/orders/${orderId}/compliance`), [orderId, changedKey], ["orders", "settings"]);
  const [dialog, setDialog] = useState<Open | null>(null);

  const data = query.data;
  const current = data?.invoices.find((i) => !i.voidedAt);
  const cancelled = data?.invoices.filter((i) => i.voidedAt && i.onPortal.length) ?? [];
  const irn = current?.einvoiceRecord && !current.einvoiceRecord.cancelled ? current.einvoiceRecord : null;
  const eway = current?.ewayRecord && !current.ewayRecord.cancelled ? current.ewayRecord : null;
  const credit = data?.creditNotes ?? [];
  // J takes the invoice first, then the oldest credit note still waiting.
  const fileInvoice = billing ? ([current, ...[...credit].reverse()].find((i) => i?.einvoice === "waiting") ?? null) : null;
  const fileEway = billing && current && !eway ? current : null;

  useShortcuts([
    { keys: "j", label: "E-invoice file", group: "This order", bar: Boolean(fileInvoice), disabled: !fileInvoice, run: () => fileInvoice && setDialog({ kind: "einvoice", invoice: fileInvoice }) },
    { keys: "w", label: "E-way bill file", group: "This order", bar: current?.eway === "waiting", disabled: !fileEway, run: () => fileEway && setDialog({ kind: "eway", invoice: fileEway }) },
  ]);

  if (query.error && !data) return <Notice tone="error">{query.error}</Notice>;
  if (!data || (!current && !cancelled.length)) return null;
  if (!billing && !irn && !eway && !cancelled.length && !credit.some((n) => n.einvoiceRecord)) return null;

  const close = () => setDialog(null);
  const shared = dialog ? { orderId, invoice: dialog.invoice, onClose: close, onSaved: query.set } : null;
  const row = "flex flex-wrap gap-1.5";
  // A cash bill has no e-invoice to speak of.
  const showInvoice = current && (current.gstin || irn || current.einvoice !== "not_needed");

  return (
    <Card>
      <CardHeader title="GST portals" />
      <div className="space-y-3 text-sm">
        {cancelled.map((invoice) => (
          <Notice key={invoice.invoiceId} tone="error">
            <b>{invoice.invoiceNo}</b> was cancelled here. {portalWarning(invoice.onPortal)}
            {billing ? (
              <div className={`mt-2 ${row}`}>
                {invoice.onPortal.map((which) => (
                  <Button key={which} size="sm" variant="secondary" onClick={() => setDialog({ kind: "cancel", invoice, which })}>
                    {which === "file" ? "Dealt with" : CANCEL_COPY[which][0]}
                  </Button>
                ))}
              </div>
            ) : null}
          </Notice>
        ))}

        {current && showInvoice ? (
          <Section name="E-invoice" state={current.einvoice}>
            {irn ? (
              <>
                <p className="text-xs break-all text-slate-600">IRN {irn.irn}</p>
                {irn.ackNo ? (
                  <p className="text-xs text-slate-600">
                    Ack. {irn.ackNo} · {portalStamp(irn.ackDate)}
                  </p>
                ) : null}
                {!irn.signedQr ? <Notice tone="warning">The signed QR is missing: the invoice prints without its QR code.</Notice> : null}
                {billing ? (
                  <div className={row}>
                    {!irn.signedQr ? (
                      <Button size="sm" onClick={() => setDialog({ kind: "irn", invoice: current })}>
                        Add the QR
                      </Button>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel", invoice: current, which: "einvoice" })}>
                      Cancelled on portal…
                    </Button>
                  </div>
                ) : null}
              </>
            ) : current.einvoice === "waiting" ? (
              <>
                <Problems list={current.einvoiceProblems} />
                {billing ? (
                  <div className={row}>
                    <Button size="sm" onClick={() => setDialog({ kind: "einvoice", invoice: current })}>
                      E-invoice file (J)
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "irn", invoice: current })}>
                      Record IRN
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-slate-500">
                {current.einvoice === "cancelled" ? "This invoice number cannot get another IRN: cancel the invoice and make it again." : "E-invoicing is switched off in Settings."}
              </p>
            )}
          </Section>
        ) : null}

        {current ? (
          <Section name="E-way bill" state={current.eway}>
            {eway ? (
              <>
                <p className="text-xs text-slate-600">
                  <b>{eway.ewbNo.replace(/(\d{4})(?=\d)/g, "$1 ")}</b> · {portalStamp(eway.date)}
                  {eway.validUntil ? ` · valid until ${portalStamp(eway.validUntil)}` : ""}
                  {eway.vehicleNo ? ` · ${eway.vehicleNo}` : ""}
                </p>
                {billing ? (
                  <div className={row}>
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "ewb", invoice: current })}>
                      Change
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel", invoice: current, which: "eway" })}>
                      Cancelled on portal…
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {current.eway === "waiting" ? <Problems list={current.ewayProblems} /> : null}
                {current.eway === "not_needed" ? <p className="text-xs text-slate-500">Not needed up to {formatMoney(data.ewayThresholdPaise)}; one can still be made.</p> : null}
                {billing ? (
                  <div className={row}>
                    <Button size="sm" variant={current.eway === "waiting" ? "primary" : "secondary"} onClick={() => setDialog({ kind: "eway", invoice: current })}>
                      E-way bill file (W)
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "ewb", invoice: current })}>
                      Record number
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </Section>
        ) : null}

        {credit.map((note) => {
          const record = note.einvoiceRecord && !note.einvoiceRecord.cancelled ? note.einvoiceRecord : null;
          return (
            <Section key={note.invoiceId} name={`Credit note ${note.invoiceNo}`} state={note.einvoice}>
              <p className="text-xs text-slate-500">
                E-invoice of type CRN · {formatMoney(note.totalPaise)} against {note.against}
              </p>
              {record ? (
                <>
                  <p className="text-xs break-all text-slate-600">IRN {record.irn}</p>
                  {record.ackNo ? (
                    <p className="text-xs text-slate-600">
                      Ack. {record.ackNo} · {portalStamp(record.ackDate)}
                    </p>
                  ) : null}
                  {!record.signedQr ? <Notice tone="warning">The signed QR is missing: the credit note prints without its QR code.</Notice> : null}
                  {billing ? (
                    <div className={row}>
                      {!record.signedQr ? (
                        <Button size="sm" onClick={() => setDialog({ kind: "irn", invoice: note })}>
                          Add the QR
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel", invoice: note, which: "einvoice" })}>
                        Cancelled on portal…
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : note.einvoice === "waiting" ? (
                <>
                  <Problems list={note.einvoiceProblems} />
                  {billing ? (
                    <div className={row}>
                      <Button size="sm" onClick={() => setDialog({ kind: "einvoice", invoice: note })}>
                        E-invoice file
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "irn", invoice: note })}>
                        Record IRN
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : null}
            </Section>
          );
        })}

        {billing && current && (current.einvoice === "waiting" || (irn && !irn.signedQr) || credit.some((n) => n.einvoice === "waiting" || (n.einvoiceRecord && !n.einvoiceRecord.signedQr))) ? <ResultFileButton onDone={query.reload} /> : null}

        {/* A wrong GSTIN or address is put right by a new invoice, even after the goods have gone. Not while a portal holds this one. */}
        {billing && current && onRemake && !irn && !eway ? (
          <button type="button" className="block text-xs text-slate-500 underline pointer-coarse:py-2" onClick={onRemake}>
            Cancel this invoice and make it again
          </button>
        ) : null}
      </div>

      {shared && dialog?.kind === "einvoice" ? <SendDialog {...shared} kind="einvoice" lastVehicle={data.lastVehicle} shopPincode={data.shopPincode} /> : null}
      {shared && dialog?.kind === "eway" ? <SendDialog {...shared} kind="eway" lastVehicle={data.lastVehicle} shopPincode={data.shopPincode} /> : null}
      {shared && dialog?.kind === "irn" ? <IrnDialog {...shared} onImported={query.reload} /> : null}
      {shared && dialog?.kind === "ewb" ? <EwayDialog {...shared} lastVehicle={data.lastVehicle} /> : null}
      {shared && dialog?.kind === "cancel" ? <CancelDialog {...shared} which={dialog.which} /> : null}
    </Card>
  );
}
