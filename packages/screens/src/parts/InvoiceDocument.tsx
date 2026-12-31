/**
 * A bill on paper: a full A4 invoice, or a narrow counter receipt. Everything on it comes from the invoice as it was issued,
 * except the buyer's purchase order and the payment date, which are read from the order. The same page, unnumbered, is the
 * quotation and the proforma; the delivery challan goes with the goods and carries no prices.
 */
import {
  CREDIT_NOTE,
  GST_STATES,
  PAYMENT_METHOD_LABELS,
  PLATFORM_LABELS,
  WALK_IN_NAME,
  WALK_IN_PHONE,
  formatDay,
  formatMoney,
  todayIso,
  type BillLine,
  type InvoiceDoc,
  type OrderDetail,
  timeLabel,
  type PaymentMethod,
} from "@hetal/core";
import type { ReactNode } from "react";

export type InvoiceFormat = "a4" | "receipt";
/** A document handed to a customer before, or alongside, the invoice. */
export type OrderPaperKind = "quotation" | "proforma" | "challan";

export const PAPER_TITLES: Record<OrderPaperKind, string> = { quotation: "Quotation", proforma: "Proforma invoice", challan: "Delivery challan" };

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

const upTo99 = (n: number): string => (n < 20 ? ONES[n]! : [TENS[Math.floor(n / 10)], ONES[n % 10]].filter(Boolean).join(" "));

/** Counted the Indian way: crore, lakh, thousand. */
function inWords(n: number): string {
  if (n === 0) return "Zero";
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const hundred = Math.floor((n % 1000) / 100);
  return [
    crore ? `${inWords(crore)} Crore` : "",
    lakh ? `${upTo99(lakh)} Lakh` : "",
    thousand ? `${upTo99(thousand)} Thousand` : "",
    hundred ? `${ONES[hundred]} Hundred` : "",
    upTo99(n % 100),
  ]
    .filter(Boolean)
    .join(" ");
}

export function amountInWords(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return `Rupees ${inWords(rupees)}${rest ? ` and ${upTo99(rest)} Paise` : ""} Only`;
}

const state = (code: string) => (GST_STATES[code] ? `${GST_STATES[code]} (${code})` : "");
/** A portal's date and time, which is already India's. */
const stamp = (value: string) => `${formatDay(value.slice(0, 10))}, ${value.slice(11)}`;
/** A counter sale has a bill number (B-…), everything else an order number. */
const soldAs = (no: string) => (no.startsWith("B-") ? "Bill" : "Order");
const method = (value: string) => PAYMENT_METHOD_LABELS[value as PaymentMethod] ?? value;
/** A credit note stands among the payments and is not money; a negative payment is money handed back. */
const paidLabel = (p: { method: string; amountPaise: number }) => (p.method === CREDIT_NOTE ? "Credit note" : p.amountPaise < 0 ? `Refunded by ${method(p.method)}` : `Paid by ${method(p.method)}`);
/** The walk-in customer is nobody in particular: their name and number are not printed. */
const contact = (doc: InvoiceDoc) => ({
  name: doc.customerName === WALK_IN_NAME ? "" : doc.customerName,
  phone: doc.phone === WALK_IN_PHONE ? "" : doc.phone,
});

/** The shop's price, where less than it was charged: printed struck through beside what was. */
const listAbove = (l: BillLine) => (l.listPaise && l.listPaise > l.ratePaise ? l.listPaise : 0);
/** Nothing on the paper is charged for. */
const allFree = (lines: BillLine[]) => lines.length > 0 && lines.every((l) => l.complimentary);

export function InvoiceDocument({ doc, format }: { doc: InvoiceDoc; format: InvoiceFormat }) {
  return format === "receipt" ? <Receipt doc={doc} /> : <FullInvoice doc={doc} />;
}

/** `order` says when and where the goods are wanted; `doc` is the order's bill as it stands. */
export function OrderPaper({ kind, doc, order }: { kind: OrderPaperKind; doc: InvoiceDoc; order: OrderDetail }) {
  return kind === "challan" ? <Challan doc={doc} order={order} /> : <FullInvoice doc={doc} paper={{ kind, order }} />;
}

const needed = (order: OrderDetail) =>
  `${order.fulfilment === "delivery" ? "Delivery" : "Pickup"}: ${[formatDay(order.requiredDate), order.requiredTime ? timeLabel(order.requiredTime) : ""].filter(Boolean).join(", ")}`;

const purchaseOrder = (doc: InvoiceDoc) =>
  [doc.extras?.poNumber ? `PO no. ${doc.extras.poNumber}` : "", doc.extras?.poDate ? `PO date ${formatDay(doc.extras.poDate)}` : ""].filter(Boolean).join(" · ");

function Seller({ seller }: { seller: InvoiceDoc["seller"] }) {
  return (
    <div className="max-w-[60%]">
      <h1 className="text-xl font-bold">{seller.name}</h1>
      {seller.address ? <p>{seller.address}</p> : null}
      {seller.phone ? <p>Phone: {seller.phone}</p> : null}
      {seller.gstin ? (
        <p>
          GSTIN: <b>{seller.gstin}</b>
        </p>
      ) : null}
      {state(seller.stateCode) ? <p>State: {state(seller.stateCode)}</p> : null}
    </div>
  );
}

const Cancelled = ({ at }: { at: string }) => (
  <p className="mt-2 border-4 border-black py-1 text-center text-lg font-bold">CANCELLED on {formatDay(todayIso(new Date(at)))}: not a valid invoice</p>
);

function FullInvoice({ doc, paper }: { doc: InvoiceDoc; paper?: { kind: "quotation" | "proforma"; order: OrderDetail } }) {
  const { seller, buyer, bill } = doc;
  const gst = buyer.type === "gst";
  const person = contact(doc);
  const lines = bill.delivery ? [...bill.lines, bill.delivery] : bill.lines;
  const discounted = bill.discountPaise > 0;
  const due = Math.max(0, bill.totalPaise - doc.paidPaise);
  // Nothing is owed on a quotation that has had no advance.
  const owed = due && !doc.voidedAt && (paper?.kind !== "quotation" || doc.paidPaise) ? due : 0;
  const payBy = doc.extras?.paymentDueDate;
  const supply = buyer.stateCode || seller.stateCode;
  /** The tax columns: two halves within the state, one across states. */
  const taxes = bill.interState
    ? [{ label: "IGST", share: 1, of: (l: { igstPaise: number }) => l.igstPaise, total: bill.igstPaise }]
    : [
        { label: "CGST", share: 2, of: (l: { cgstPaise: number }) => l.cgstPaise, total: bill.cgstPaise },
        { label: "SGST", share: 2, of: (l: { sgstPaise: number }) => l.sgstPaise, total: bill.sgstPaise },
      ];

  return (
    <article className="text-[12px] leading-snug text-black">
      <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
        <Seller seller={seller} />
        <div className="text-right">
          <p className="text-lg font-bold">{paper ? PAPER_TITLES[paper.kind].toUpperCase() : seller.gstin ? "TAX INVOICE" : "INVOICE"}</p>
          {allFree(lines) ? <p className="font-bold">COMPLIMENTARY</p> : null}
          <p>
            No. <b>{paper ? doc.orderNo : doc.invoiceNo}</b>
          </p>
          <p>Date: {formatDay(todayIso(new Date(doc.at)))}</p>
          {paper ? (
            <p>{needed(paper.order)}</p>
          ) : (
            <p>
              {soldAs(doc.orderNo)}: {doc.orderNo}
            </p>
          )}
          {doc.platform ? (
            <p>
              {PLATFORM_LABELS[doc.platform.platform]} order: <b>{doc.platform.orderId}</b>
            </p>
          ) : null}
          {purchaseOrder(doc) ? <p>{purchaseOrder(doc)}</p> : null}
          {payBy && owed ? (
            <p>
              Payment due: <b>{formatDay(payBy)}</b>
            </p>
          ) : null}
        </div>
      </header>

      {doc.voidedAt ? <Cancelled at={doc.voidedAt} /> : null}

      {doc.einvoice || doc.ewayBill ? (
        <section className="keep-together mt-2 flex items-start justify-between gap-4 border-b border-black pb-2">
          <div className="min-w-0 flex-1">
            {doc.einvoice ? (
              <>
                <p className="break-all">
                  IRN: <b>{doc.einvoice.irn}</b>
                </p>
                {doc.einvoice.ackNo ? (
                  <p>
                    Ack. no.: <b>{doc.einvoice.ackNo}</b>
                    {doc.einvoice.ackDate ? ` · Ack. date: ${stamp(doc.einvoice.ackDate)}` : ""}
                  </p>
                ) : null}
              </>
            ) : null}
            {doc.ewayBill ? (
              <p>
                E-way bill no.: <b>{doc.ewayBill.ewbNo}</b> · {stamp(doc.ewayBill.date)}
                {doc.ewayBill.validUntil ? ` · valid until ${stamp(doc.ewayBill.validUntil)}` : ""}
              </p>
            ) : null}
          </div>
          {doc.einvoice?.qr ? <img src={doc.einvoice.qr} alt="Signed QR code of the e-invoice" className="shrink-0" style={{ width: "35mm", height: "35mm" }} /> : null}
        </section>
      ) : null}

      <section className="mt-2 flex items-start justify-between gap-4">
        <div className="max-w-[60%]">
          <p className="text-[10px] font-bold tracking-wide uppercase">Bill to</p>
          {gst ? (
            <>
              <p className="text-sm font-bold">{buyer.company}</p>
              <p>
                GSTIN: <b>{buyer.gstin}</b>
              </p>
              {buyer.address ? <p>{buyer.address}</p> : null}
              {state(buyer.stateCode) ? <p>State: {state(buyer.stateCode)}</p> : null}
              {person.name || person.phone ? <p>Contact: {[person.name, person.phone].filter(Boolean).join(" · ")}</p> : null}
            </>
          ) : (
            <>
              <p className="text-sm font-bold">Cash customer</p>
              {person.name || person.phone ? <p>{[person.name, person.phone].filter(Boolean).join(" · ")}</p> : null}
              {buyer.address ? <p>{buyer.address}</p> : null}
            </>
          )}
        </div>
        <div className="text-right">
          {state(supply) ? (
            <p>
              Place of supply: <b>{state(supply)}</b>
            </p>
          ) : null}
          {gst && !paper ? <p>Tax payable on reverse charge: No</p> : null}
        </div>
      </section>

      <table className="print-table mt-3" style={{ fontSize: 11 }}>
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Item</th>
            <th>HSN</th>
            <th className="num">Qty</th>
            <th className="num">Rate (incl. GST)</th>
            {discounted ? <th className="num">Discount</th> : null}
            <th className="num">Taxable value</th>
            {taxes.map((t) => (
              <th key={t.label} className="num">
                {t.label}
              </th>
            ))}
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l: BillLine, i) => (
            <tr key={i}>
              <td className="num">{i + 1}</td>
              <td>
                <b>{l.title}</b>
                {l.detail ? <div className="text-[10px]">{l.detail}</div> : null}
              </td>
              <td>{l.hsn}</td>
              <td className="num">{l.boxes}</td>
              <td className="num">
                {listAbove(l) ? <s className="block text-[10px]">{formatMoney(listAbove(l))}</s> : null}
                {formatMoney(l.ratePaise)}
              </td>
              {discounted ? <td className="num">{l.discountPaise ? formatMoney(l.discountPaise) : ""}</td> : null}
              <td className="num">{formatMoney(l.taxablePaise)}</td>
              {taxes.map((t) => (
                <td key={t.label} className="num">
                  {formatMoney(t.of(l))}
                  <div className="text-[10px]">{l.gstRate / t.share}%</div>
                </td>
              ))}
              <td className="num">{formatMoney(l.totalPaise)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td />
            <td>Total</td>
            <td />
            <td className="num">{bill.lines.reduce((s, l) => s + l.boxes, 0)}</td>
            <td />
            {discounted ? <td className="num">{formatMoney(bill.discountPaise)}</td> : null}
            <td className="num">{formatMoney(bill.taxablePaise)}</td>
            {taxes.map((t) => (
              <td key={t.label} className="num">
                {formatMoney(t.total)}
              </td>
            ))}
            <td className="num">{formatMoney(bill.totalPaise)}</td>
          </tr>
        </tbody>
      </table>

      <div className="keep-together mt-3 flex items-start justify-between gap-6">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold tracking-wide uppercase">Amount in words</p>
          <p className="font-bold">{amountInWords(bill.totalPaise)}</p>
          <p className="mt-1">Tax included: {amountInWords(bill.taxPaise)}</p>
        </div>
        <div className="w-64 shrink-0">
          <Sum label="Taxable value" value={formatMoney(bill.taxablePaise)} />
          {taxes.map((t) => (
            <Sum key={t.label} label={t.label} value={formatMoney(t.total)} />
          ))}
          <Sum className="border-t-2 border-black text-base font-bold" label={paper ? "Total" : "Invoice total"} value={formatMoney(bill.totalPaise)} />
          {doc.payments.map((p, i) => (
            <Sum key={i} label={paidLabel(p)} value={formatMoney(p.amountPaise)} />
          ))}
          {owed ? <Sum className="mt-1 border-2 border-black px-1 font-bold" label="Balance due" value={formatMoney(owed)} /> : null}
        </div>
      </div>

      <table className="print-table keep-together mt-3" style={{ fontSize: 11 }}>
        <thead>
          <tr>
            <th>HSN</th>
            <th className="num">GST rate</th>
            <th className="num">Taxable value</th>
            {taxes.map((t) => (
              <th key={t.label} className="num">
                {t.label}
              </th>
            ))}
            <th className="num">Total tax</th>
          </tr>
        </thead>
        <tbody>
          {bill.summary.map((row) => (
            <tr key={`${row.hsn}|${row.gstRate}`}>
              <td>{row.hsn || "—"}</td>
              <td className="num">{row.gstRate}%</td>
              <td className="num">{formatMoney(row.taxablePaise)}</td>
              {taxes.map((t) => (
                <td key={t.label} className="num">
                  {formatMoney(t.of(row))}
                </td>
              ))}
              <td className="num">{formatMoney(row.taxPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <footer className="keep-together mt-6 flex items-end justify-between gap-6">
        <div className="min-w-0 flex-1 text-[11px]">
          <p className="text-[10px] font-bold tracking-wide uppercase">Terms</p>
          <p className="whitespace-pre-line">{doc.terms || "Prices include GST."}</p>
          {paper ? <p className="mt-1 font-bold">This is not a tax invoice.</p> : null}
          <p className="mt-2">Thank you: we serve joy.</p>
        </div>
        <div className="shrink-0 text-right">
          <p>For {seller.name}</p>
          <p className="mt-10 border-t border-black pt-1">Authorised signatory</p>
        </div>
      </footer>
    </article>
  );
}

/** Goes with the goods: what is being handed over and to whom, for the receiver to sign. */
function Challan({ doc, order }: { doc: InvoiceDoc; order: OrderDetail }) {
  const { seller, buyer, bill } = doc;
  const person = contact(doc);
  const extras = order.extras;
  const receiver = [extras?.contactName, extras?.contactPhone].filter(Boolean).join(" · ") || [person.name, person.phone].filter(Boolean).join(" · ");
  const carrier = order.fulfilment === "delivery" ? [order.delivery?.person, order.delivery?.phone].filter(Boolean).join(" · ") : "";

  return (
    <article className="text-[12px] leading-snug text-black">
      <header className="flex items-start justify-between gap-4 border-b-2 border-black pb-2">
        <Seller seller={seller} />
        <div className="text-right">
          <p className="text-lg font-bold">DELIVERY CHALLAN</p>
          <p>
            No. <b>{doc.orderNo}</b>
          </p>
          <p>Date: {formatDay(todayIso(new Date(doc.at)))}</p>
          <p>{needed(order)}</p>
          {doc.invoiceNo ? <p>Invoice: {doc.invoiceNo}</p> : null}
          {purchaseOrder(doc) ? <p>{purchaseOrder(doc)}</p> : null}
        </div>
      </header>

      <section className="mt-2 flex items-start justify-between gap-6">
        <div className="max-w-[55%]">
          <p className="text-[10px] font-bold tracking-wide uppercase">{order.fulfilment === "delivery" ? "Deliver to" : "Hand over to"}</p>
          <p className="text-sm font-bold">{buyer.type === "gst" ? buyer.company : order.customerName}</p>
          {buyer.type === "gst" ? (
            <p>
              GSTIN: <b>{buyer.gstin}</b>
            </p>
          ) : null}
          {order.address ? <p>{order.address}</p> : null}
          {receiver ? <p>Contact: {receiver}</p> : null}
        </div>
        {carrier ? (
          <div className="text-right">
            <p className="text-[10px] font-bold tracking-wide uppercase">Carried by</p>
            <p>{carrier}</p>
          </div>
        ) : null}
      </section>

      <table className="print-table mt-3" style={{ fontSize: 11 }}>
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Item</th>
            <th>HSN</th>
            <th>Packing</th>
            <th className="num">Qty</th>
            <th>✓</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l, i) => (
            <tr key={l.id}>
              <td className="num">{i + 1}</td>
              <td>
                <b>{l.title}</b>
                {l.detail ? <div className="text-[10px]">{l.detail}</div> : null}
              </td>
              {/* The bill's lines are the order's, in the same order. */}
              <td>{bill.lines[i]?.hsn}</td>
              <td>{[l.sleeve && "Sleeve", l.separateBag && "Separate bag", l.sticker && `Sticker: ${l.sticker}`].filter(Boolean).join(" · ")}</td>
              <td className="num">{l.boxes}</td>
              <td className="w-8" />
            </tr>
          ))}
          <tr className="font-bold">
            <td />
            <td>Total</td>
            <td />
            <td />
            <td className="num">{order.boxes}</td>
            <td />
          </tr>
        </tbody>
      </table>

      <footer className="keep-together mt-10 flex items-end justify-between gap-6">
        <div className="min-w-0 flex-1">
          <p>Goods received in good condition.</p>
          <p className="mt-8">Receiver's name and signature: ______________________</p>
          <p className="mt-2 text-[11px] font-bold">This is not a tax invoice.</p>
        </div>
        <div className="shrink-0 text-right">
          <p>For {seller.name}</p>
          <p className="mt-10 border-t border-black pt-1">Authorised signatory</p>
        </div>
      </footer>
    </article>
  );
}

const Sum = ({ label, value, className = "" }: { label: ReactNode; value: string; className?: string }) => (
  <p className={`flex justify-between gap-3 tabular-nums ${className}`}>
    <span>{label}</span>
    <span>{value}</span>
  </p>
);

/** For an 80 mm roll: one column, about 72 mm of it printable. */
function Receipt({ doc }: { doc: InvoiceDoc }) {
  const { seller, buyer, bill } = doc;
  const gst = buyer.type === "gst";
  const person = contact(doc);
  const lines = bill.delivery ? [...bill.lines, bill.delivery] : bill.lines;
  const due = Math.max(0, bill.totalPaise - doc.paidPaise);
  const rule = "my-1 border-t border-dashed border-black";

  return (
    <article data-paper="roll" className="mx-auto text-[11px] leading-snug text-black" style={{ width: "72mm" }}>
      {/* The roll's own length, in place of the A4 page every other print uses. */}
      <style>{"@media print { @page { size: auto; margin: 2mm 0; } }"}</style>
      <header className="text-center">
        <p className="text-sm font-bold">{seller.name}</p>
        {seller.address ? <p>{seller.address}</p> : null}
        {seller.phone ? <p>{seller.phone}</p> : null}
        {seller.gstin ? <p>GSTIN: {seller.gstin}</p> : null}
        <p className="mt-1 font-bold">{seller.gstin ? "TAX INVOICE" : "INVOICE"}</p>
        {allFree(lines) ? <p className="font-bold">COMPLIMENTARY</p> : null}
      </header>
      {doc.voidedAt ? <Cancelled at={doc.voidedAt} /> : null}
      <div className={rule} />
      <Sum label={doc.invoiceNo} value={formatDay(todayIso(new Date(doc.at)))} />
      <Sum label={`${soldAs(doc.orderNo)} ${doc.orderNo}`} value={gst ? "GST invoice" : "Cash customer"} />
      {doc.platform ? <p className="font-bold break-all">{PLATFORM_LABELS[doc.platform.platform]} order {doc.platform.orderId}</p> : null}
      {purchaseOrder(doc) ? <p>{purchaseOrder(doc)}</p> : null}
      {gst ? (
        <>
          <p className="font-bold">{buyer.company}</p>
          <p>GSTIN: {buyer.gstin}</p>
          {buyer.address ? <p>{buyer.address}</p> : null}
          {state(buyer.stateCode) ? <p>Place of supply: {state(buyer.stateCode)}</p> : null}
        </>
      ) : person.name || person.phone ? (
        <p>{[person.name, person.phone].filter(Boolean).join(" · ")}</p>
      ) : null}
      <div className={rule} />
      {lines.map((l, i) => (
        <div key={i} className="keep-together mb-1">
          <p className="font-bold">{l.title}</p>
          {l.detail ? <p className="text-[10px]">{l.detail}</p> : null}
          <Sum
            label={
              <>
                {l.boxes} × {listAbove(l) ? <s>{formatMoney(listAbove(l))}</s> : null} {formatMoney(l.ratePaise)}
              </>
            }
            value={l.complimentary ? "Complimentary" : formatMoney(l.amountPaise)}
          />
        </div>
      ))}
      <div className={rule} />
      {bill.discountPaise ? <Sum label="Discount" value={`−${formatMoney(bill.discountPaise)}`} /> : null}
      <Sum className="text-sm font-bold" label="TOTAL" value={formatMoney(bill.totalPaise)} />
      {doc.payments.map((p, i) => (
        <Sum key={i} label={paidLabel(p)} value={formatMoney(p.amountPaise)} />
      ))}
      {due && !doc.voidedAt ? <Sum className="font-bold" label="Balance due" value={formatMoney(due)} /> : null}
      {due && !doc.voidedAt && doc.extras?.paymentDueDate ? <Sum label="Payment due" value={formatDay(doc.extras.paymentDueDate)} /> : null}
      <div className={rule} />
      <p className="font-bold">GST included in the total</p>
      {bill.summary.map((row) => (
        <div key={`${row.hsn}|${row.gstRate}`} className="keep-together">
          <Sum label={`${row.hsn ? `HSN ${row.hsn} · ` : ""}${row.gstRate}% on ${formatMoney(row.taxablePaise)}`} value={formatMoney(row.taxPaise)} />
          <p className="pl-2 text-[10px]">
            {bill.interState ? `IGST ${formatMoney(row.igstPaise)}` : `CGST ${formatMoney(row.cgstPaise)} + SGST ${formatMoney(row.sgstPaise)}`}
          </p>
        </div>
      ))}
      <div className={rule} />
      {doc.einvoice ? (
        <div className="keep-together text-center">
          <p className="break-all text-[10px]">IRN: {doc.einvoice.irn}</p>
          {doc.einvoice.ackNo ? <p className="text-[10px]">Ack. no. {doc.einvoice.ackNo}{doc.einvoice.ackDate ? ` · ${stamp(doc.einvoice.ackDate)}` : ""}</p> : null}
          {doc.einvoice.qr ? <img src={doc.einvoice.qr} alt="Signed QR code of the e-invoice" className="mx-auto" style={{ width: "42mm", height: "42mm" }} /> : null}
        </div>
      ) : null}
      {doc.ewayBill ? <p className="text-center text-[10px]">E-way bill no. {doc.ewayBill.ewbNo}</p> : null}
      <p className="text-center text-[10px] whitespace-pre-line">{doc.terms || "Prices include GST."}</p>
      <p className="mt-1 text-center font-bold">Thank you: we serve joy.</p>
    </article>
  );
}
