/** The kitchen's two documents on paper: the packers' Sales Order and the production sheet. The bill is InvoiceDocument. */
import { formatDay, formatMoney, formatWeight, freeValue, offerSavings, type OrderDetail, type ProductionSheet, type Settings, timeLabel } from "@hetal/core";
import { dueAtDoor } from "./shared";

export function SalesOrderPrint({ order, settings }: { order: OrderDetail; settings: Settings }) {
  const sleeves = order.lines.reduce((s, l) => s + (l.sleeve ? l.boxes : 0), 0);
  const bags = order.lines.reduce((s, l) => s + (l.separateBag ? l.boxes : 0), 0);
  const delivery = order.fulfilment === "delivery";
  const collect = delivery ? dueAtDoor(order) : 0;
  const saved = offerSavings(order.lines);
  return (
    <article className="page-break text-[13px] leading-snug">
      <header className="flex items-start justify-between border-b-2 border-black pb-2">
        <div>
          <p className="font-bold">{settings.businessName}</p>
          <h1 className="text-xl font-bold">SALES ORDER {order.orderNo}</h1>
          {order.revision > 1 ? <p className="mt-1 inline-block border-2 border-black px-2 font-bold">REVISION {order.revision}: DESTROY EARLIER PRINTOUTS</p> : null}
          {order.status !== "confirmed" ? <p className="mt-1 inline-block border-2 border-black px-2 font-bold">NOT CONFIRMED: DO NOT PACK</p> : null}
        </div>
        <div className="text-right">
          <p className="text-lg font-bold">{formatDay(order.requiredDate)}</p>
          {order.requiredTime ? <p>{timeLabel(order.requiredTime)}</p> : null}
          <p className="text-lg font-bold uppercase">{order.fulfilment === "pickup" ? "Store pickup" : "Local delivery"}</p>
        </div>
      </header>

      <p className="mt-2">
        <b>{order.customerName}</b> · {order.phone}
      </p>
      {order.address ? <p>{order.address}</p> : null}
      {order.extras?.contactName || order.extras?.contactPhone ? (
        <p>
          Contact person: <b>{[order.extras.contactName, order.extras.contactPhone].filter(Boolean).join(" · ")}</b>
        </p>
      ) : null}
      {order.extras?.poNumber || order.extras?.poDate || order.extras?.paymentDueDate ? (
        <p>
          {[
            order.extras.poNumber ? `PO no. ${order.extras.poNumber}` : "",
            order.extras.poDate ? `PO date ${formatDay(order.extras.poDate)}` : "",
            order.extras.paymentDueDate ? `Payment due ${formatDay(order.extras.paymentDueDate)}` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
      {delivery && order.delivery?.person ? (
        <p>
          Delivery by: <b>{order.delivery.person}</b>
          {order.delivery.phone ? ` · ${order.delivery.phone}` : ""}
        </p>
      ) : null}
      {collect ? <p className="mt-2 border-4 border-black p-2 text-center text-xl font-bold">Collect {formatMoney(collect)} on delivery</p> : null}

      <table className="print-table mt-3">
        <thead>
          <tr>
            <th className="num">Boxes</th>
            <th>Item and varieties</th>
            <th>Sleeve</th>
            <th>Bag</th>
            <th>Packing instructions</th>
            <th>✓</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => (
            <tr key={l.id}>
              <td className="num text-lg font-bold">{l.boxes}</td>
              <td>
                <b>{l.title}</b>
                {l.detail ? <div>{l.detail}</div> : null}
                {l.offerName ? <div>Offer: {l.offerName}</div> : null}
                {l.complimentary ? <div className="font-bold">Complimentary</div> : null}
              </td>
              <td>{l.sleeve ? `Yes (${l.boxes})` : "—"}</td>
              <td>{l.separateBag ? `Yes (${l.boxes})` : "—"}</td>
              <td>
                {l.sticker ? <div>Sticker: {l.sticker}</div> : null}
                {l.note}
              </td>
              <td className="w-8" />
            </tr>
          ))}
        </tbody>
      </table>

      <p className="mt-2 text-base font-bold">
        Total boxes: {order.boxes} · Sleeves: {sleeves} · Separate bags: {bags}
      </p>
      {order.discountPaise || saved > 0 || collect || freeValue(order.lines) ? (
        <p className="mt-1">
          Order total {formatMoney(order.totalPaise)}
          {saved > 0 ? ` · offers ${formatMoney(saved)} off` : ""}
          {freeValue(order.lines) ? ` · complimentary ${formatMoney(freeValue(order.lines))} not charged` : ""}
          {order.discountPaise ? ` · discount ${formatMoney(order.discountPaise)}` : ""}
          {order.paidPaise - (order.returnedPaise ?? 0) ? ` · paid ${formatMoney(order.paidPaise - (order.returnedPaise ?? 0))}` : ""}
          {order.returnedPaise ? ` · returned ${formatMoney(order.returnedPaise)}` : ""}
        </p>
      ) : null}
      {order.notes ? (
        <p className="mt-2 border border-black p-2">
          <b>Notes:</b> {order.notes}
        </p>
      ) : null}

      <div className="keep-together mt-10 flex justify-between">
        <p>Packed by: ____________________</p>
        <p>Final check ({settings.checkerName}): ____________________</p>
      </div>
    </article>
  );
}

export function SheetPrint({ sheet, settings }: { sheet: ProductionSheet; settings: Settings }) {
  return (
    <article>
      <header className="flex items-end justify-between border-b-2 border-black pb-2">
        <div>
          <p className="font-bold">{settings.businessName}</p>
          <h1 className="text-xl font-bold">PRODUCTION PACKING SHEET</h1>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold">{formatDay(sheet.date)}</p>
          <p className="text-xs">
            {sheet.orderCount} confirmed orders · {sheet.totalBoxes} boxes · printed {new Date().toLocaleString("en-IN")}
          </p>
        </div>
      </header>
      <table className="print-table mt-3">
        <thead>
          <tr>
            <th>Sweet</th>
            <th className="num">250 g</th>
            <th className="num">300 g</th>
            <th className="num">500 g</th>
            <th className="num">1 kg</th>
            <th className="num">Each</th>
            <th className="num">Loose (bulk)</th>
            <th>Mixed box portions</th>
            <th>Special boxes (pieces)</th>
            <th className="num">Total weight</th>
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((r) => (
            <tr key={r.productId}>
              <td>
                <b>{r.name}</b>
                {r.code ? ` (${r.code})` : ""}
              </td>
              <td className="num">{r.boxes250 || ""}</td>
              <td className="num">{r.boxes300 || ""}</td>
              <td className="num">{r.boxes500 || ""}</td>
              <td className="num">{r.boxes1000 || ""}</td>
              <td className="num">{r.boxesEach || ""}</td>
              <td className="num">{r.looseGrams ? <b>{formatWeight(r.looseGrams)}</b> : ""}</td>
              <td>{r.mixed.map((m) => `${m.portions} × ${formatWeight(m.portionGrams)}`).join(", ")}</td>
              <td>
                {r.specialPieces ? <b>{r.specialPieces} pc</b> : null}
                {r.special.length ? <span> ({r.special.map((s) => `${s.boxName}: ${s.pieces}`).join(", ")})</span> : null}
              </td>
              <td className="num">{r.weightGrams ? formatWeight(r.weightGrams) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sheet.specialBoxes.length ? (
        <table className="print-table mt-3">
          <thead>
            <tr>
              <th>Special box</th>
              <th className="num">Boxes</th>
              <th className="num">Pieces to reserve</th>
            </tr>
          </thead>
          <tbody>
            {sheet.specialBoxes.map((b) => (
              <tr key={b.boxName}>
                <td>{b.boxName}</td>
                <td className="num">{b.boxes}</td>
                <td className="num">{b.pieces}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p className="mt-3 text-base font-bold">
        Total pieces: {sheet.totalPieces} · Total weight: {formatWeight(sheet.totalWeightGrams)}
      </p>
    </article>
  );
}
