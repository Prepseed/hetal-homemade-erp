/** A voucher and a ledger statement on paper. */
import { VOUCHER_TYPE_LABELS, formatDay, formatMoney, type BooksSetup, type Statement, type Voucher } from "@hetal/core";
import { amountInWords } from "../InvoiceDocument";
import { amount, balance } from "./common";

type Business = BooksSetup["business"];

function Head({ business, title }: { business: Business; title: string }) {
  return (
    <header className="text-center">
      <p className="text-xl font-bold">{business.name}</p>
      {business.address ? <p>{business.address}</p> : null}
      {business.gstin ? (
        <p>
          GSTIN: <b>{business.gstin}</b>
        </p>
      ) : null}
      <h1 className="mt-2 border-y border-black py-1 text-base font-bold tracking-wide uppercase">{title}</h1>
    </header>
  );
}

export function VoucherPaper({ voucher, business }: { voucher: Voucher; business: Business }) {
  return (
    <div style={{ fontSize: 12 }}>
      <Head business={business} title={`${VOUCHER_TYPE_LABELS[voucher.type]} voucher${voucher.cancelledAt ? " (cancelled)" : ""}`} />
      <div className="mt-3 flex justify-between gap-4">
        <p>
          No. <b>{voucher.voucherNo}</b>
        </p>
        <p>
          Date: <b>{formatDay(voucher.date)}</b>
        </p>
      </div>
      <table className="print-table mt-2">
        <thead>
          <tr>
            <th>Account</th>
            <th className="num">Debit</th>
            <th className="num">Credit</th>
          </tr>
        </thead>
        <tbody>
          {voucher.lines.map((l, i) => (
            <tr key={i}>
              <td>{l.name}</td>
              <td className="num">{amount(Math.max(0, l.amountPaise))}</td>
              <td className="num">{amount(Math.max(0, -l.amountPaise))}</td>
            </tr>
          ))}
          <tr>
            <td>
              <b>Total</b>
            </td>
            <td className="num">
              <b>{formatMoney(voucher.totalPaise)}</b>
            </td>
            <td className="num">
              <b>{formatMoney(voucher.totalPaise)}</b>
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mt-2">{amountInWords(voucher.totalPaise)}</p>
      {voucher.reference ? <p>Reference: {voucher.reference}</p> : null}
      {voucher.narration ? <p>Narration: {voucher.narration}</p> : null}
      {voucher.cancelledAt ? <p>Cancelled by {voucher.cancelledBy}: {voucher.cancelReason}</p> : null}
      <div className="mt-12 flex justify-between gap-6">
        <p>Entered by {voucher.createdBy}</p>
        <p>Receiver&apos;s signature</p>
        <p>Authorised signatory</p>
      </div>
    </div>
  );
}

export function StatementPaper({ statement, business }: { statement: Statement; business: Business }) {
  return (
    <div style={{ fontSize: 11 }}>
      <Head business={business} title={statement.title} />
      <div className="mt-3 flex justify-between gap-4">
        <p>
          <b>{statement.name}</b>
          <br />
          {statement.detail}
        </p>
        <p className="text-right">
          {formatDay(statement.from)} to {formatDay(statement.to)}
        </p>
      </div>
      <table className="print-table mt-2">
        <thead>
          <tr>
            <th>Date</th>
            <th>Particulars</th>
            <th>Number</th>
            <th className="num">Debit</th>
            <th className="num">Credit</th>
            <th className="num">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{formatDay(statement.from)}</td>
            <td colSpan={4}>Opening balance</td>
            <td className="num">{balance(statement.openingPaise)}</td>
          </tr>
          {statement.rows.map((r) => (
            <tr key={r.key}>
              <td>{formatDay(r.date)}</td>
              <td>
                {r.particulars}
                <br />
                <span>{[r.label, r.narration].filter(Boolean).join(" · ")}</span>
              </td>
              <td>{r.number}</td>
              <td className="num">{amount(r.debitPaise)}</td>
              <td className="num">{amount(r.creditPaise)}</td>
              <td className="num">{balance(r.balancePaise)}</td>
            </tr>
          ))}
          <tr>
            <td />
            <td colSpan={2}>
              <b>Total and closing balance</b>
            </td>
            <td className="num">
              <b>{formatMoney(statement.debitPaise)}</b>
            </td>
            <td className="num">
              <b>{formatMoney(statement.creditPaise)}</b>
            </td>
            <td className="num">
              <b>{balance(statement.closingPaise)}</b>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
