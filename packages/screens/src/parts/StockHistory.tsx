/** One item's stock: the batches there now, oldest first, and everything that has happened to it. */
import { STOCK_REASON_LABELS, formatDateTime, formatMoney, formatQty, ratePerUnit, todayIso, type StockAction, type StockLedger } from "@hetal/core";
import { Button, EmptyState, Link, Modal } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { longDate } from "./period";
import { LoadError, Loading } from "./shared";
import { expiryText, type StockTarget } from "./stockInput";

export function StockHistory({ target, onClose, onAction, onEdit }: { target: StockTarget; onClose: () => void; onAction: (action: StockAction) => void; onEdit?: () => void }) {
  const { client } = useApp();
  const { kind, itemId, name, unit } = target;
  const query = useQuery(() => client.get<StockLedger>("/api/stock/ledger", { kind, ref: itemId }), [kind, itemId], ["stock"]);
  const data = query.data;
  const today = todayIso();
  const signed = (qty: number) => `${qty > 0 ? "+" : qty < 0 ? "−" : ""}${formatQty(Math.abs(qty), unit)}`;

  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      title={name}
      description={data ? `${formatQty(data.onHandQty, unit)} in stock, worth ${formatMoney(data.valuePaise)}${data.minQty === null ? "" : ` · warns below ${formatQty(data.minQty, unit)}`}` : undefined}
      footer={
        <>
          {onEdit ? (
            <Button variant="ghost" className="mr-auto" onClick={onEdit}>
              Edit details
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => onAction("opening")}>
            Opening stock
          </Button>
          <Button variant="secondary" onClick={() => onAction("count")}>
            Correct the count
          </Button>
          <Button variant="secondary" disabled={!data || data.onHandQty <= 0} onClick={() => onAction("waste")}>
            Wastage
          </Button>
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {!data ? (
        query.error ? null : <Loading />
      ) : (
        <div className="space-y-4">
          {data.batches.length ? (
            <section>
              <h3 className="mb-1.5 text-sm font-semibold">In stock, used from the top</h3>
              <div className="table-card">
                <table className="table-quiet">
                  <thead>
                    <tr>
                      <th>Came in</th>
                      <th>From</th>
                      <th className="text-right">Left</th>
                      <th className="text-right">Rate</th>
                      <th className="text-right max-sm:hidden">Value</th>
                      <th>Expiry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.batches.map((b) => (
                      <tr key={b.id}>
                        <td className="whitespace-nowrap">{longDate(b.receivedAt.slice(0, 10))}</td>
                        <td>
                          {STOCK_REASON_LABELS[b.source]}
                          {b.refLabel ? <span className="text-slate-500"> · {b.refLabel}</span> : null}
                        </td>
                        <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatQty(b.qty, unit)}</td>
                        <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(b.ratePaise)}</td>
                        <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{formatMoney(b.costPaise)}</td>
                        <td className={`whitespace-nowrap ${b.expiresOn && b.expiresOn <= today ? "font-semibold text-status-error-fg" : "text-slate-600"}`}>{b.expiresOn ? expiryText(b.expiresOn, today) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section>
            <h3 className="mb-1.5 text-sm font-semibold">History</h3>
            {data.moves.length ? (
              <div className="table-card">
                <table className="table-quiet">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>What</th>
                      <th className="text-right">Quantity</th>
                      <th className="text-right">Cost</th>
                      <th className="text-right max-sm:hidden">Then in stock</th>
                      <th className="max-sm:hidden">By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.moves.map((m) => (
                      <tr key={m.id}>
                        <td className="whitespace-nowrap text-slate-600">{formatDateTime(m.at)}</td>
                        <td>
                          {STOCK_REASON_LABELS[m.reason]}
                          {m.orderRef ? (
                            <>
                              {" · "}
                              <Link href={`/orders/${m.orderRef}`} className="font-semibold text-brand-700 hover:underline">
                                {m.refLabel}
                              </Link>
                            </>
                          ) : m.refLabel ? (
                            <span className="text-slate-500"> · {m.refLabel}</span>
                          ) : null}
                          {m.note ? <span className="block text-xs text-slate-500">{m.note}</span> : null}
                          <span className="block text-xs text-slate-500 sm:hidden">{m.by}</span>
                        </td>
                        <td className={`text-right font-semibold whitespace-nowrap tabular-nums ${m.qty > 0 ? "text-status-success-fg" : ""}`}>{signed(m.qty)}</td>
                        <td className="text-right whitespace-nowrap tabular-nums">
                          {formatMoney(Math.abs(m.costPaise))}
                          {m.parts.length ? (
                            // Which batches it came out of, oldest first.
                            m.parts.map((p, i) => (
                              <span key={i} className="block text-xs text-slate-500">
                                {formatQty(Math.abs(p.qty), unit)} at {p.costPaise ? formatMoney(ratePerUnit(Math.abs(p.costPaise), Math.abs(p.qty), unit)) : "no rate yet"}
                              </span>
                            ))
                          ) : m.qty && m.costPaise ? (
                            <span className="block text-xs text-slate-500">at {formatMoney(ratePerUnit(Math.abs(m.costPaise), Math.abs(m.qty), unit))}</span>
                          ) : null}
                        </td>
                        <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{formatQty(m.balanceQty, unit)}</td>
                        <td className="whitespace-nowrap text-slate-600 max-sm:hidden">{m.by}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState variant="line" tone="neutral" title="Nothing has come in or gone out yet." />
            )}
            {data.more ? <p className="mt-1.5 text-xs text-slate-500">Only the newest movements are shown.</p> : null}
          </section>
        </div>
      )}
    </Modal>
  );
}
