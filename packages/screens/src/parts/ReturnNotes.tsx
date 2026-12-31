/** Credit and debit notes on screen and on paper: the table under an order or a purchase, and printing one. */
import { useState } from "react";
import { Printer } from "lucide-react";
import { errorMessage } from "@hetal/core/client";
import {
  DELIVERY_LINE,
  GST_STATES,
  PAYMENT_METHOD_LABELS,
  formatDay,
  formatMoney,
  formatQty,
  perUnit,
  splitTax,
  type PurchaseReturn,
  type PurchaseReturnDoc,
  type ReturnLine,
  type SalesReturn,
  type SalesReturnDoc,
} from "@hetal/core";
import { Button, PrintSheet, useToast } from "@hetal/ui";
import { useApp } from "../context";
import { portalStamp } from "./Compliance";
import { amountInWords } from "./InvoiceDocument";

/** "2 × Kesar Katli (500 g)" for a sale, "Cashew 2 kg" for a purchase. */
export const noteItems = (lines: readonly ReturnLine[]): string =>
  lines.map((l) => (l.unit ? `${l.name} ${formatQty(l.qty, l.unit)}` : l.lineId === DELIVERY_LINE ? l.name : `${l.qty} × ${l.name}${l.detail ? ` (${l.detail})` : ""}`)).join(", ");

/** What happened to the money of a credit note. */
export const givenBack = (note: SalesReturn): string =>
  note.refundMethod ? `${formatMoney(note.refundPaise)} by ${PAYMENT_METHOD_LABELS[note.refundMethod]}` : "Off what was due";

type Which = { kind: "sales"; doc: SalesReturnDoc } | { kind: "purchases"; doc: PurchaseReturnDoc };

/** Fetches a note at the moment of printing. Put `sheet` anywhere on the page. */
export function useNotePrint() {
  const { client } = useApp();
  const toast = useToast();
  const [printing, setPrinting] = useState<Which | null>(null);
  const print = async (kind: Which["kind"], id: string) => {
    try {
      const doc = await client.get<SalesReturnDoc & PurchaseReturnDoc>(`/api/returns/${kind}/${id}`);
      setPrinting({ kind, doc });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const sheet = printing ? (
    <PrintSheet name={`${printing.kind === "sales" ? "Credit" : "Debit"} note ${printing.doc.returnNo.replaceAll("/", "-")}`} onDone={() => setPrinting(null)}>
      {printing.kind === "sales" ? <CreditNotePaper doc={printing.doc} /> : <DebitNotePaper doc={printing.doc} />}
    </PrintSheet>
  ) : null;
  return { print, sheet };
}

export function SalesNotes({ notes, onPrint }: { notes: SalesReturn[]; onPrint: (note: SalesReturn) => void }) {
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Credit note</th>
            <th>Items</th>
            <th>Why</th>
            <th className="text-right">Value</th>
            <th className="text-right max-2xl:hidden">GST in it</th>
            <th>Money and stock</th>
            <th className="max-2xl:hidden">By</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {notes.map((n) => (
            <tr key={n.id}>
              <td className="font-semibold whitespace-nowrap">
                {n.returnNo}
                <span className="block text-xs font-normal text-slate-500">{formatDay(n.date)}</span>
              </td>
              <td className="min-w-32">{noteItems(n.lines)}</td>
              <td className="min-w-24">{n.reason}</td>
              <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(n.totalPaise)}</td>
              <td className="text-right whitespace-nowrap tabular-nums max-2xl:hidden">{formatMoney(n.taxPaise)}</td>
              <td className="whitespace-nowrap">
                {givenBack(n)}
                <span className="block text-xs text-slate-500">{n.restocked ? "Back in stock" : "Not restocked"}</span>
              </td>
              <td className="whitespace-nowrap max-2xl:hidden">{n.by}</td>
              <td className="text-right">
                <Button size="sm" variant="ghost" onClick={() => onPrint(n)}>
                  <Printer size={14} /> Print
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PurchaseNotes({ notes, onPrint }: { notes: PurchaseReturn[]; onPrint: (note: PurchaseReturn) => void }) {
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th>Debit note</th>
            <th>Date</th>
            <th>Items</th>
            <th>Why</th>
            <th className="text-right">Value</th>
            <th className="text-right max-md:hidden">GST in it</th>
            <th className="max-lg:hidden">By</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {notes.map((n) => (
            <tr key={n.id}>
              <td className="font-semibold whitespace-nowrap">{n.returnNo}</td>
              <td className="whitespace-nowrap">{formatDay(n.date)}</td>
              <td className="min-w-40">{noteItems(n.lines)}</td>
              <td className="min-w-28">{n.reason}</td>
              <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(n.totalPaise)}</td>
              <td className="text-right whitespace-nowrap tabular-nums max-md:hidden">{formatMoney(n.taxPaise)}</td>
              <td className="whitespace-nowrap max-lg:hidden">{n.by}</td>
              <td className="text-right">
                <Button size="sm" variant="ghost" onClick={() => onPrint(n)}>
                  <Printer size={14} /> Print
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- paper */

interface Party {
  name: string;
  address: string;
  phone: string;
  gstin: string;
  stateCode: string;
}

const state = (code: string) => (GST_STATES[code] ? `${GST_STATES[code]} (${code})` : "");

function PartyBlock({ title, party }: { title?: string; party: Party }) {
  return (
    <div className="max-w-[60%]">
      {title ? <p className="text-[10px] font-bold tracking-wide uppercase">{title}</p> : null}
      <p className={title ? "text-sm font-bold" : "text-xl font-bold"}>{party.name}</p>
      {party.address ? <p>{party.address}</p> : null}
      {party.phone ? <p>Phone: {party.phone}</p> : null}
      {party.gstin ? (
        <p>
          GSTIN: <b>{party.gstin}</b>
        </p>
      ) : null}
      {state(party.stateCode) ? <p>State: {state(party.stateCode)}</p> : null}
    </div>
  );
}

/** The lines of a note with their tax, and what it comes to. */
function NoteTable({ lines, interState, totalPaise, taxPaise }: { lines: ReturnLine[]; interState: boolean; totalPaise: number; taxPaise: number }) {
  const heads = interState ? ["IGST"] : ["CGST", "SGST"];
  const parts = (tax: number) => {
    const split = splitTax(tax, interState);
    return interState ? [split.igstPaise] : [split.cgstPaise, split.sgstPaise];
  };
  // Summed line by line, so the columns add up to the foot.
  const totals = heads.map((_, i) => lines.reduce((sum, l) => sum + parts(l.taxPaise)[i]!, 0));
  return (
    <>
      <table className="print-table mt-3" style={{ fontSize: 11 }}>
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Item</th>
            <th>HSN</th>
            <th className="num">Qty</th>
            <th className="num">Rate</th>
            <th className="num">GST rate</th>
            <th className="num">Taxable value</th>
            {heads.map((h) => (
              <th key={h} className="num">
                {h}
              </th>
            ))}
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.lineId}>
              <td className="num">{i + 1}</td>
              <td>
                <b>{l.name}</b>
                {l.detail ? <div className="text-[10px]">{l.detail}</div> : null}
              </td>
              <td>{l.hsn}</td>
              <td className="num">{l.unit ? formatQty(l.qty, l.unit) : l.qty}</td>
              <td className="num">
                {formatMoney(l.ratePaise)}
                {l.unit ? `/${perUnit(l.unit)}` : ""}
              </td>
              <td className="num">{l.gstRate}%</td>
              <td className="num">{formatMoney(l.amountPaise - l.taxPaise)}</td>
              {parts(l.taxPaise).map((tax, t) => (
                <td key={heads[t]} className="num">
                  {formatMoney(tax)}
                </td>
              ))}
              <td className="num">{formatMoney(l.amountPaise)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td />
            <td>Total</td>
            <td />
            <td />
            <td />
            <td />
            <td className="num">{formatMoney(totalPaise - taxPaise)}</td>
            {totals.map((tax, t) => (
              <td key={heads[t]} className="num">
                {formatMoney(tax)}
              </td>
            ))}
            <td className="num">{formatMoney(totalPaise)}</td>
          </tr>
        </tbody>
      </table>
      <div className="keep-together mt-3">
        <p className="text-[10px] font-bold tracking-wide uppercase">Amount in words</p>
        <p className="font-bold">{amountInWords(totalPaise)}</p>
      </div>
    </>
  );
}

function Signature({ name, children }: { name: string; children?: React.ReactNode }) {
  return (
    <footer className="keep-together mt-8 flex items-end justify-between gap-6">
      <div className="min-w-0 flex-1">{children}</div>
      <div className="shrink-0 text-right">
        <p>For {name}</p>
        <p className="mt-10 border-t border-black pt-1">Authorised signatory</p>
      </div>
    </footer>
  );
}

export function CreditNotePaper({ doc }: { doc: SalesReturnDoc }) {
  const { seller, buyer } = doc;
  const business = buyer.type === "gst";
  return (
    <article className="text-[12px] leading-snug text-black">
      <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
        <PartyBlock party={seller} />
        <div className="text-right">
          <p className="text-lg font-bold">CREDIT NOTE</p>
          <p>
            No. <b>{doc.returnNo}</b>
          </p>
          <p>Date: {formatDay(doc.date)}</p>
          <p>
            Against invoice <b>{doc.invoiceNo}</b>
          </p>
          <p>Invoice date: {formatDay(doc.invoiceAt.slice(0, 10))}</p>
          <p>Order: {doc.orderNo}</p>
        </div>
      </header>
      {doc.einvoice ? (
        <section className="keep-together mt-2 flex items-start justify-between gap-4 border-b border-black pb-2">
          <div className="min-w-0 flex-1">
            <p className="break-all">
              IRN: <b>{doc.einvoice.irn}</b>
            </p>
            {doc.einvoice.ackNo ? (
              <p>
                Ack. no.: <b>{doc.einvoice.ackNo}</b>
                {doc.einvoice.ackDate ? ` · Ack. date: ${portalStamp(doc.einvoice.ackDate)}` : ""}
              </p>
            ) : null}
          </div>
          {doc.einvoice.qr ? <img src={doc.einvoice.qr} alt="Signed QR code of the e-invoice" className="shrink-0" style={{ width: "35mm", height: "35mm" }} /> : null}
        </section>
      ) : null}
      <section className="mt-2">
        <PartyBlock
          title="Issued to"
          party={{
            name: (business && buyer.company) || buyer.name || doc.customerName,
            address: buyer.address,
            phone: doc.phone,
            gstin: buyer.gstin,
            stateCode: buyer.stateCode,
          }}
        />
      </section>
      <NoteTable lines={doc.lines} interState={doc.interState} totalPaise={doc.totalPaise} taxPaise={doc.taxPaise} />
      <Signature name={seller.name}>
        <p>Reason: {doc.reason}</p>
        <p>{doc.refundMethod ? `Handed back: ${givenBack(doc)}.` : "Taken off the amount due."}</p>
      </Signature>
    </article>
  );
}

export function DebitNotePaper({ doc }: { doc: PurchaseReturnDoc }) {
  return (
    <article className="text-[12px] leading-snug text-black">
      <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
        <PartyBlock party={doc.shop} />
        <div className="text-right">
          <p className="text-lg font-bold">DEBIT NOTE</p>
          <p>
            No. <b>{doc.returnNo}</b>
          </p>
          <p>Date: {formatDay(doc.date)}</p>
          <p>
            Against bill <b>{doc.billNo || doc.purchaseNo}</b>
          </p>
          {doc.billDate ? <p>Bill date: {formatDay(doc.billDate)}</p> : null}
          <p>Purchase: {doc.purchaseNo}</p>
        </div>
      </header>
      <section className="mt-2">
        <PartyBlock title="Issued to" party={{ ...doc.supplier, name: doc.supplier.name || "Cash purchase" }} />
      </section>
      <NoteTable lines={doc.lines} interState={doc.interState} totalPaise={doc.totalPaise} taxPaise={doc.taxPaise} />
      <Signature name={doc.shop.name}>
        <p>Reason: {doc.reason}</p>
        <p>The goods above are returned and their value is debited to your account.</p>
        <p className="mt-8">Received by: ______________________</p>
      </Signature>
    </article>
  );
}
