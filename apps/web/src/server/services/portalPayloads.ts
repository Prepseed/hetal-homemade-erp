/**
 * The JSON the government portals take on their bulk-upload pages, built from an invoice. This file only builds and
 * checks: how it reaches the portal is the caller's business, so a direct API provider can be handed the same objects.
 *
 * E-invoice: the INV-01 schema, version 1.1. E-way bill: the portal's bulk format, version 1.0.0621, and the shorter
 * one for a bill made from an IRN.
 */
import { GST_STATES, PORTAL_DOC_NO, TIME_ZONE, TRANSPORT_MODES, gstinState, gstinValid, todayIso, type Bill, type BillLine, type ComplianceDetails, type InvoiceBuyer } from "@hetal/core";

export const EINVOICE_VERSION = "1.1";
export const EWAY_VERSION = "1.0.0621";

export interface PortalInvoice {
  invoiceNo: string;
  at: Date;
  buyer: InvoiceBuyer;
  bill: Bill;
  seller: { name: string; gstin: string; address: string; city: string; pincode: string; stateCode: string };
  details: ComplianceDetails;
  /** Set for a credit note: the invoice it corrects. The number, date and bill above are then the note's. */
  against?: { invoiceNo: string; at: Date };
}

/** What puts a fault right. An invoice can be made again; a credit note stands as it was given. */
const again = (x: PortalInvoice) => (x.against ? "ask your accountant how to report this credit note: it cannot be made again" : "cancel this invoice and make it again");

/** `json` is fit to upload only when there are no problems. */
export interface Built {
  problems: string[];
  json: Record<string, unknown>;
}

interface Party {
  name: string;
  address: string;
  city: string;
  pincode: string;
  stateCode: string;
}

type Clean = (value: string, max: number) => string;

/** The e-invoice schema takes no double quotes or backslashes. */
const clean: Clean = (value, max) => value.replace(/"/g, "'").replace(/\\/g, "/").replace(/\s+/g, " ").trim().slice(0, max).trim();
/** The e-way bill portal takes fewer characters still. */
const plain: Clean = (value, max) => clean(value.replace(/['’]/g, "").replace(/[^A-Za-z0-9 \n@#\-/,&.]/g, " "), max);

const rupees = (paise: number) => Math.round(paise) / 100;
const dmy = (at: Date) => new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TIME_ZONE }).format(at);
const dmyIso = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "");
const modeCode = (details: ComplianceDetails) => TRANSPORT_MODES.indexOf(details.transportMode) + 1;
const linesOf = (bill: Bill): BillLine[] => [...bill.lines, ...(bill.delivery ? [bill.delivery] : [])];
const unitOf = (bill: Bill, line: BillLine) => (line === bill.delivery ? "OTH" : "NOS");

/** An address as the two lines the schemas ask for, split at a comma or a space. */
function twoLines(address: string, max: number): [string, string] {
  if (address.length <= max) return [address, ""];
  const head = address.slice(0, max + 1);
  const comma = head.lastIndexOf(",");
  const cut = comma > max / 2 ? comma : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : max;
  return [address.slice(0, cut).trim(), address.slice(cut).replace(/^[, ]+/, "").slice(0, max).trim()];
}

function parties(x: PortalInvoice, tidy: Clean, max: number) {
  const party = (name: string, address: string, city: string, pincode: string, stateCode: string): Party => ({ name: tidy(name, 100), address: tidy(address, max * 2), city: tidy(city, 50), pincode, stateCode });
  const { seller, buyer, details } = x;
  const from = party(seller.name, seller.address, seller.city, seller.pincode, seller.stateCode);
  const to = party(buyer.type === "gst" ? buyer.company : buyer.name, details.address, details.city, details.pincode, buyer.stateCode);
  const s = details.shipTo;
  const ship = s ? party(s.name || (buyer.type === "gst" ? buyer.company : buyer.name), s.address, s.city, s.pincode, s.stateCode) : null;
  return { from, to, ship };
}

/* ---------------------------------------------------------------- checks */

function shopProblems(x: PortalInvoice, from: Party): string[] {
  const out: string[] = [];
  const { gstin, stateCode } = x.seller;
  if (!gstin) out.push(`The invoice has no GSTIN of the shop. Add it in Settings, then ${again(x)}.`);
  else if (!gstinValid(gstin)) out.push(`The shop's GSTIN ${gstin} is not valid: correct it in Settings, then ${again(x)}.`);
  else if (gstinState(gstin) !== stateCode) out.push("The shop's state in Settings does not match its GSTIN.");
  if (from.name.length < 3) out.push("Add the shop's name in Settings.");
  if (from.address.length < 3) out.push("Add the shop's address in Settings, in English letters.");
  if (from.city.length < 3) out.push("Add the shop's city in Settings.");
  if (!from.pincode) out.push("Add the shop's 6-digit pincode in Settings.");
  return out;
}

function placeProblems(p: Party, whose: string): string[] {
  const out: string[] = [];
  if (p.address.length < 3) out.push(`Enter ${whose} address, in English letters.`);
  if (p.city.length < 3) out.push(`Enter ${whose} city.`);
  if (!p.pincode) out.push(`Enter ${whose} 6-digit pincode.`);
  if (!GST_STATES[p.stateCode]) out.push(`Choose ${whose} state.`);
  return out;
}

function billProblems(x: PortalInvoice): string[] {
  const out: string[] = [];
  if (!PORTAL_DOC_NO.test(x.invoiceNo))
    out.push(`The portals do not take the invoice number ${x.invoiceNo} (16 characters at most: capitals, digits, / and -). Shorten the invoice prefix in Settings, then ${again(x)}.`);
  for (const line of linesOf(x.bill)) {
    if (!/^(\d{4}|\d{6}|\d{8})$/.test(line.hsn)) {
      const what = line.hsn ? `HSN code ${line.hsn}, which is not 4, 6 or 8 digits` : "no HSN code";
      out.push(`“${line.title}” has ${what}. Set it on the item (or as the usual HSN in Settings), then ${again(x)}.`);
    }
  }
  if (x.buyer.type === "gst") {
    if (!gstinValid(x.buyer.gstin)) out.push(`The buyer's GSTIN ${x.buyer.gstin} is not valid: check it with them, then ${again(x)}.`);
    else if (x.buyer.gstin === x.seller.gstin) out.push("The buyer's GSTIN is the shop's own.");
  }
  if (x.bill.interState !== (x.buyer.stateCode !== x.seller.stateCode)) out.push(`The tax does not match the two states: ${again(x)}.`);
  return out;
}

function transportProblems(x: PortalInvoice, to: Party): string[] {
  const d = x.details;
  const out: string[] = [];
  const paper = d.transDocNo && d.transDocDate;
  if (d.transportMode === "road" && !d.vehicleNo && !d.transporterId) out.push("Enter the vehicle number, or the transporter's ID if they will add the vehicle.");
  if ((d.transportMode === "rail" || d.transportMode === "air") && !paper) out.push(`Enter the ${d.transportMode === "rail" ? "railway receipt" : "airway bill"} number and date.`);
  if (d.transportMode === "ship" && !d.vehicleNo && !paper) out.push("Enter the vehicle number, or the bill of lading number and date.");
  if (d.transDocDate && d.transDocDate < todayIso(x.at)) out.push("The transport document cannot be dated before the invoice.");
  if (to.pincode && to.pincode === x.seller.pincode && (d.distanceKm < 1 || d.distanceKm > 100)) out.push("Both pincodes are the same, so enter the distance (1 to 100 km).");
  return out;
}

/* ---------------------------------------------------------------- e-invoice */

export function einvoiceJson(x: PortalInvoice): Built {
  const { from, to, ship } = parties(x, clean, 100);
  const problems = [
    ...(x.buyer.type === "gst" ? [] : ["An e-invoice is only for a GST invoice to a business."]),
    ...billProblems(x),
    ...shopProblems(x, from),
    ...(to.name.length < 3 ? ["The buyer's company name is too short."] : []),
    ...placeProblems(to, "the buyer's"),
    ...(ship ? placeProblems(ship, "the delivery") : []),
  ];

  const place = (p: Party) => {
    const [Addr1, Addr2] = twoLines(p.address, 100);
    return { Addr1, ...(Addr2.length >= 3 ? { Addr2 } : {}), Loc: p.city, Pin: Number(p.pincode), Stcd: p.stateCode };
  };
  const { bill } = x;
  return {
    problems,
    json: {
      Version: EINVOICE_VERSION,
      TranDtls: { TaxSch: "GST", SupTyp: "B2B" },
      DocDtls: { Typ: x.against ? "CRN" : "INV", No: x.invoiceNo, Dt: dmy(x.at) },
      ...(x.against ? { RefDtls: { PrecDocDtls: [{ InvNo: x.against.invoiceNo, InvDt: dmy(x.against.at) }] } } : {}),
      SellerDtls: { Gstin: x.seller.gstin, LglNm: from.name, ...place(from) },
      BuyerDtls: { Gstin: x.buyer.gstin, LglNm: to.name, Pos: x.buyer.stateCode, ...place(to) },
      ...(ship ? { ShipDtls: { LglNm: ship.name, ...place(ship) } } : {}),
      ItemList: linesOf(bill).map((line, i) => {
        // The bill's discount is off a price with tax in it; the schema wants it off the value before tax.
        const discount = Math.round((line.discountPaise * 100) / (100 + line.gstRate));
        let gross = line.taxablePaise + discount;
        let off = discount;
        let unitPrice = Math.round((gross * 10) / line.boxes) / 1000;
        // Thousands of boxes: three decimals no longer multiply back to the total within the rupee the portal allows.
        if (Math.abs(unitPrice * line.boxes - gross / 100) > 1) {
          unitPrice = Math.ceil((gross * 10) / line.boxes) / 1000;
          gross = Math.round(unitPrice * line.boxes * 100);
          off = gross - line.taxablePaise;
        }
        const name = clean(line.title, 300);
        return {
          SlNo: String(i + 1),
          PrdDesc: name.length >= 3 ? name : `${name} item`,
          IsServc: "N",
          HsnCd: line.hsn,
          Qty: line.boxes,
          Unit: unitOf(bill, line),
          UnitPrice: unitPrice,
          TotAmt: rupees(gross),
          Discount: rupees(off),
          AssAmt: rupees(line.taxablePaise),
          GstRt: line.gstRate,
          IgstAmt: rupees(line.igstPaise),
          CgstAmt: rupees(line.cgstPaise),
          SgstAmt: rupees(line.sgstPaise),
          TotItemVal: rupees(line.totalPaise),
        };
      }),
      ValDtls: { AssVal: rupees(bill.taxablePaise), CgstVal: rupees(bill.cgstPaise), SgstVal: rupees(bill.sgstPaise), IgstVal: rupees(bill.igstPaise), TotInvVal: rupees(bill.totalPaise) },
    },
  };
}

/* ---------------------------------------------------------------- e-way bill */

export function ewayJson(x: PortalInvoice): Built {
  const { from, to, ship } = parties(x, plain, 120);
  const goods = ship ?? to;
  const d = x.details;
  const { bill } = x;
  const lines = linesOf(bill);
  const problems = [
    ...billProblems(x),
    ...shopProblems(x, from),
    ...(to.name.length < 3 ? ["The buyer's name is too short (3 letters at least)."] : []),
    ...placeProblems(goods, ship ? "the delivery" : "the buyer's"),
    ...transportProblems(x, goods),
    ...(lines.every((l) => l.hsn.startsWith("99")) ? ["An e-way bill is only for goods."] : []),
  ];

  const [fromAddr1, fromAddr2] = twoLines(from.address, 120);
  const [toAddr1, toAddr2] = twoLines(goods.address, 120);
  const rate = (line: BillLine) => (bill.interState ? { sgstRate: 0, cgstRate: 0, igstRate: line.gstRate } : { sgstRate: line.gstRate / 2, cgstRate: line.gstRate / 2, igstRate: 0 });
  const main = bill.lines.reduce((best, l) => (l.totalPaise > best.totalPaise ? l : best), bill.lines[0]!);
  return {
    problems,
    json: {
      userGstin: x.seller.gstin,
      supplyType: "O",
      subSupplyType: 1,
      subSupplyDesc: "",
      docType: "INV",
      docNo: x.invoiceNo,
      docDate: dmy(x.at),
      // 2: billed to one address, sent to another.
      transType: ship ? 2 : 1,
      fromGstin: x.seller.gstin,
      fromTrdName: from.name,
      fromAddr1,
      fromAddr2,
      fromPlace: from.city,
      fromPincode: Number(from.pincode),
      fromStateCode: Number(from.stateCode),
      actualFromStateCode: Number(from.stateCode),
      toGstin: x.buyer.type === "gst" ? x.buyer.gstin : "URP",
      toTrdName: to.name,
      toAddr1,
      toAddr2,
      toPlace: goods.city,
      toPincode: Number(goods.pincode),
      toStateCode: Number(to.stateCode),
      actualToStateCode: Number(goods.stateCode),
      totalValue: rupees(bill.taxablePaise),
      cgstValue: rupees(bill.cgstPaise),
      sgstValue: rupees(bill.sgstPaise),
      igstValue: rupees(bill.igstPaise),
      cessValue: 0,
      TotNonAdvolVal: 0,
      OthValue: 0,
      totInvValue: rupees(bill.totalPaise),
      transMode: modeCode(d),
      transDistance: d.distanceKm,
      transporterName: plain(d.transporterName, 100),
      transporterId: d.transporterId,
      transDocNo: d.transDocNo.toUpperCase(),
      transDocDate: dmyIso(d.transDocDate),
      vehicleNo: d.transportMode === "road" || d.transportMode === "ship" ? d.vehicleNo : "",
      vehicleType: d.transportMode === "ship" ? "O" : "R",
      mainHsnCode: Number(main.hsn),
      itemList: lines.map((line, i) => ({
        itemNo: i + 1,
        productName: plain(line.title, 100),
        productDesc: plain(line.title, 100),
        hsnCode: line.hsn,
        quantity: line.boxes,
        qtyUnit: unitOf(bill, line),
        taxableAmount: rupees(line.taxablePaise),
        ...rate(line),
        cessRate: 0,
        cessNonAdvol: 0,
      })),
    },
  };
}

/** For an invoice that has its IRN: uploaded on the e-invoice portal, which already holds the parties and items. */
export function ewayByIrnJson(x: PortalInvoice, irn: string): Built {
  const { to, ship } = parties(x, plain, 120);
  const goods = ship ?? to;
  const d = x.details;
  const vehicle = (d.transportMode === "road" || d.transportMode === "ship") && d.vehicleNo;
  const name = plain(d.transporterName, 100);
  return {
    problems: transportProblems(x, goods),
    json: {
      Irn: irn,
      ...(d.transporterId ? { TransId: d.transporterId } : {}),
      ...(name.length >= 3 ? { TransName: name } : {}),
      TransMode: String(modeCode(d)),
      ...(d.transDocNo && d.transDocDate ? { TransDocNo: d.transDocNo.toUpperCase(), TransDocDt: dmyIso(d.transDocDate) } : {}),
      ...(vehicle ? { VehNo: vehicle, VehType: d.transportMode === "ship" ? "O" : "R" } : {}),
      Distance: String(d.distanceKm),
    },
  };
}
