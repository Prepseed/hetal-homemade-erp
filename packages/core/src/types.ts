/** Client-safe shapes the API answers with. `ref` is the encrypted id used in web page addresses. */
import type { AuditModule, Category, CheckKey, DeliveryStatus, Fulfilment, OfferKind, OfferScope, OrderChannel, OrderSource, OrderStatus, PackGrams, PaymentChannel, PaymentMethod, Permission, PromiseStatus, Role, Topic } from "./constants";
import type { StoredOrderExtras } from "./schemas";
import type { PortalItem } from "./compliance";
import type { InvoiceBuyer } from "./erp";
import type { InkPage } from "./ink";

export interface Product {
  id: string;
  /** The id as it appears in a web address. */
  ref?: string;
  name: string;
  category: Category;
  price250Paise: number | null;
  price500Paise: number | null;
  price1000Paise: number | null;
  price300Paise: number | null;
  /** Items sold by the piece; `unitLabel` says what one is ("500 ml bottle"). */
  priceEachPaise: number | null;
  unitLabel: string;
  piecesPer250g: number | null;
  description: string;
  tags: string[];
  imageUrl: string;
  /** Why the price needs a second look, or "" when it is the shop's own. */
  priceNote: string;
  shelfLifeMinDays: number | null;
  shelfLifeMaxDays: number | null;
  ingredients: string;
  chocolateContent: string;
  isActive: boolean;
  /** Null: the shop's usual GST rate. */
  gstRate?: number | null;
  hsn?: string;
  /** Finished stock below this (grams or pieces) is low. Null: no warning. */
  minStockQty?: number | null;
  /** The shop's short code for it; "" when it has none. */
  code?: string;
}

export interface BoxType {
  id: string;
  ref?: string;
  name: string;
  pieces: number;
  /** Exact number of varieties, or null for "any". */
  varietyCount: number | null;
  /** Fixed pieces of each variety, or null for "any split that adds up". */
  piecesPerVariety: number | null;
  allowedCategory: Category | null;
  pricePaise: number;
  isActive: boolean;
  imageUrl?: string;
  /** Product ids of the standard assortment: filled in on the order form, and free to change there. */
  contents?: string[];
}

export interface Catalogue {
  products: Product[];
  boxTypes: BoxType[];
  /** Offers running today: pricing applies the best one to each new line. */
  offers?: Offer[];
  /** Grams: the pack weights offered as quick choices when something is sold by weight (from settings). */
  packSizes?: number[];
}

/** "loose" is one item sold by weight: a counter sale or a bulk order. */
export type LineKind = "single" | "mixed" | "special" | "loose";

export interface Variety {
  productId: string;
  /** Special boxes only. */
  pieces: number | null;
}

export interface OrderLine {
  id: string;
  kind: LineKind;
  productId: string | null;
  boxTypeId: string | null;
  packGrams: PackGrams | null;
  /** Loose lines only: the weight of each. */
  grams?: number | null;
  boxes: number;
  varieties: Variety[];
  sleeve: boolean;
  separateBag: boolean;
  sticker: string;
  note: string;
  /** Given free of charge. */
  complimentary?: boolean;
  /** The price typed at billing, per box or unit, in place of the list price. */
  ownPricePaise?: number | null;
}

export interface PricedLine extends OrderLine {
  /** Per box, after any offer. */
  unitPricePaise: number;
  /** Per box before the offer, at the time of booking. Missing on lines booked before offers existed. */
  listPricePaise?: number;
  offerId?: string;
  offerName?: string;
  /** The coupon code that brought the offer, when one did. */
  coupon?: string;
  /** Who gave the line free or typed its price. */
  priceBy?: string;
  /** Resolved names, so printouts stay readable even if the catalogue changes later. */
  title: string;
  detail: string;
}

export interface Settings {
  businessName: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  gstRatePercent: number;
  deliveryFeePaise: number;
  mixed250MoreThanBoxes: number;
  lateOrderDays: number;
  invoicePrefix: string;
  businessHours: string;
  checkerName: string;
  /** The state the shop is registered in: a sale to another state carries IGST. */
  stateCode: string;
  /** HSN code printed for items that have none of their own. */
  defaultHsn: string;
  invoiceTerms: string;
  /** Off when input GST is claimed back, so it is not part of what stock cost. */
  stockCostIncludesTax: boolean;
  /** What each delivery platform keeps of a sale, in per cent. */
  swiggyCommissionPct: number;
  zomatoCommissionPct: number;
  /** Grams: pack weights offered as quick choices when something is sold by weight. */
  packSizes: number[];
  /** The shop's town and pincode, which the e-invoice and e-way bill portals ask for apart from the address. */
  city: string;
  pincode: string;
  /** Compulsory only above a yearly turnover, so it is switched on by hand. */
  einvoiceEnabled: boolean;
  /** An e-way bill is asked for when an invoice is above this. */
  ewayThresholdPaise: number;
}

export type CheckState = "pending" | "passed" | "failed";
export type PaymentState = "unpaid" | "partial" | "paid";
export type HandoverState = "pending" | "collected" | "dispatched";

export interface Stages {
  packing: "pending" | "done";
  check: CheckState;
  payment: PaymentState;
  invoice: "pending" | "done";
  handover: HandoverState;
}

export interface OrderSummary {
  id: string;
  ref: string;
  orderNo: string;
  /** "pos": a counter bill. */
  channel?: OrderChannel;
  source: OrderSource;
  status: OrderStatus;
  requiredDate: string;
  requiredTime: string;
  fulfilment: Fulfilment;
  customerName: string;
  phone: string;
  boxes: number;
  summary: string;
  totalPaise: number;
  paidPaise: number;
  revision: number;
  needsReprint: boolean;
  isLate: boolean;
  needsApproval: boolean;
  holdReason: string;
  stages: Stages;
  discountPaise: number;
  /** A line's list price has moved since it was booked, and the order is not billed yet. */
  priceDiffers: boolean;
  /** Null for pickup. */
  deliveryStatus: DeliveryStatus | null;
  deliveryPerson: string;
  collectOnDelivery: boolean;
  /** Delivery contact, the buyer's purchase order and the payment date; missing when none was entered. */
  extras?: StoredOrderExtras;
}

export interface Approval {
  by: string;
  at: string;
}

export interface OrderDetail extends OrderSummary {
  /** Why something on it is free; "" or missing when nothing is. */
  complimentaryReason?: string;
  address: string;
  notes: string;
  lines: PricedLine[];
  itemsTotalPaise: number;
  deliveryFeePaise: number;
  discountReason: string;
  customerRef: string;
  billing?: InvoiceBuyer | null;
  /** Taken off by credit notes. Part of `paidPaise`, which is otherwise money. */
  returnedPaise?: number;
  priceChecks: PriceCheck[];
  delivery: DeliveryInfo | null;
  promises: PaymentPromise[];
  printedRevision: number | null;
  productionApproval: Approval | null;
  managementApproval: Approval | null;
  check: { result: CheckState; by: string; at: string; notes: string } | null;
  payments: { id: string; method: PaymentMethod; amountPaise: number; reference: string; by: string; at: string; channel: PaymentChannel; collectedBy: string; handedInAt: string | null }[];
  invoice: { invoiceNo: string; at: string; totalPaise: number; taxPaise: number; onPortal?: PortalItem[] } | null;
  /** Cancelled invoices of this order that are still to be cancelled on a government portal. */
  portalCancel?: { invoiceNo: string; onPortal: PortalItem[] }[];
  history: { id: string; at: string; by: string; type: string; text: string }[];
  createdBy: string;
  createdAt: string;
  /** Written by hand, as it was written. */
  written: InkPage[];
}

export interface SheetRow {
  productId: string;
  /** The item's short code; "" when it has none. */
  code: string;
  name: string;
  category: Category;
  boxes250: number;
  boxes300: number;
  boxes500: number;
  boxes1000: number;
  boxesEach: number;
  mixed: { portionGrams: number; portions: number }[];
  mixedGrams: number;
  /** Sold by weight, outside the usual packs (bulk orders). */
  looseGrams: number;
  special: { boxName: string; pieces: number }[];
  specialPieces: number;
  /** Weight sold by weight (plain boxes + mixed portions). Special boxes are counted in pieces. */
  weightGrams: number;
}

export interface ProductionSheet {
  date: string;
  rows: SheetRow[];
  specialBoxes: { boxName: string; boxes: number; pieces: number }[];
  orderCount: number;
  totalBoxes: number;
  totalPieces: number;
  totalWeightGrams: number;
  /** Orders still waiting (draft, held, awaiting approval) for this date: NOT in the totals. */
  unconfirmedCount: number;
  lastPrintedAt: string | null;
  changedSincePrint: boolean;
}

export interface Customer {
  id: string;
  ref: string;
  name: string;
  phone: string;
  address: string;
  notes: string;
  email: string;
  altPhone: string;
  /** YYYY-MM-DD or "". */
  birthday: string;
  anniversary: string;
  gstin: string;
  /** A business is billed under its company name, with its GSTIN. */
  kind?: "person" | "business";
  companyName?: string;
  stateCode?: string;
  /** Unpaid on confirmed orders. */
  duePaise: number;
  orderCount: number;
  /** Confirmed orders only. */
  valuePaise: number;
  lastOrderDate: string | null;
  createdAt: string;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  permissions: Permission[];
  /** The second step of signing in: nothing owing, an authenticator still to be set up, or a code due. */
  mfa: "ok" | "setup" | "verify";
  /** When the code will be asked for again. */
  mfaUntil: string | null;
}

/** Where the browser sends a picture (`fields` first, then the file), and the address it will be read from. */
export interface PhotoUpload {
  url: string;
  fields: Record<string, string>;
  publicUrl: string;
}

/** A code has been texted to reset the authenticator. */
export interface MfaResetSent {
  mobileEnding: string;
  /** How long it works. */
  minutes: number;
  resendSeconds: number;
  /** No text message service is set up, so the code is in the server's terminal (development only). */
  shownOnServer: boolean;
}

export interface MfaSetup {
  secret: string;
  /** The `otpauth://` address, and it drawn as a QR code (a data URL). */
  uri: string;
  qr: string;
}

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  roles: Role[];
  isActive: boolean;
  createdAt?: string;
  /** The last sign-in or session renewal still on record. */
  lastSeenAt?: string | null;
  /** Locked for a while after repeated wrong passwords. */
  locked?: boolean;
}

export interface Dashboard {
  today: string;
  days: { date: string; orders: number; boxes: number }[];
  outstanding: { toConfirm: number; held: number; approvals: number; toPack: number; toCheck: number; toBill: number; toHandOver: number; reprint: number; enquiries: number; written: number };
  todayOrders: OrderSummary[];
}

export interface Reply {
  id: string;
  title: string;
  keywords: string[];
  body: string;
  photoKeys: string[];
  photoUrls: string[];
  offerOrderLink: boolean;
  needsStaff: boolean;
  isActive: boolean;
  sortOrder: number;
}

export interface Enquiry {
  id: string;
  phone: string;
  name: string;
  text: string;
  reply: string;
  needsStaff: boolean;
  handledBy: string | null;
  at: string;
}

export interface CheckPayload {
  checklist: Record<CheckKey, boolean>;
  notes: string;
}

export interface ChangedEvent {
  topics: Topic[];
}

/** A reminder pushed by a scheduled job on the server. `path` is the screen that deals with it. */
export interface NoticeEvent {
  title: string;
  body: string;
  path: string;
  /** Something that just happened rather than a task left undone: its message leaves the screen by itself. */
  brief?: boolean;
}

/** A page of hetalshomemade.com, kept for looking things up while answering customers. */
export interface SitePage {
  slug: string;
  kind: "page" | "article" | "policy";
  title: string;
  url: string;
  body: string;
}

/* ------------------------------------------------------------------ audit */

export interface FieldChange {
  field: string;
  /** "" when there was nothing before. */
  from: string;
  to: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  by: string;
  module: AuditModule;
  recordId: string | null;
  /** For the web address of the record, or null when it has no screen of its own. */
  ref: string | null;
  /** What the record is called: a sweet's name, an order number. */
  label: string;
  action: string;
  changes: FieldChange[];
}

/** `GET /api/audit?module&recordId&from&to&search&limit` (permission `audit`). Newest first. */
export interface AuditPage {
  entries: AuditEntry[];
  /** True when older entries exist beyond `limit`. */
  more: boolean;
}

/* ----------------------------------------------------------------- offers */

/** A discount that applies by itself to orders booked between two dates. Offers never stack: the best one counts. */
export interface Offer {
  id: string;
  name: string;
  kind: OfferKind;
  /** Percent (1–90), or paise off each box. */
  value: number;
  scope: OfferScope;
  category: Category | null;
  /** Product or box type id when the scope is one item. */
  targetId: string | null;
  startsOn: string;
  endsOn: string;
  isActive: boolean;
  /** A coupon: the offer goes only on a bill or order its code is typed on. Missing: it applies by itself. */
  code?: string;
  createdBy: string;
  createdAt: string;
}

/** `GET /api/offers` (permission `discounts`); `POST /api/offers`, `PATCH /api/offers/{id}` take `offerSchema`. */
export interface OfferRow extends Offer {
  /** "Kesar Katli", "Fudge", "Everything". */
  targetName: string;
  /** Orders not cancelled that used it, the boxes sold with it, and what it took off. */
  orders: number;
  boxes: number;
  savedPaise: number;
}

/** `GET /api/offers/{id}` */
export interface OfferDetail extends OfferRow {
  history: AuditEntry[];
  usedBy: { orderRef: string; orderNo: string; date: string; customerName: string; boxes: number; savedPaise: number }[];
}

/** `GET /api/offers/manual?from&to`: one-off discounts given on single orders. */
export interface ManualDiscountRow {
  orderRef: string;
  orderNo: string;
  date: string;
  customerName: string;
  discountPaise: number;
  reason: string;
  by: string;
}

/** `GET /api/offers/given?from&to` (permission `discounts`): what went out free, and lines sold at a typed price. */
export interface GivenAway {
  free: {
    orderRef: string;
    orderNo: string;
    date: string;
    customerName: string;
    /** "2 × Kesar Katli 500 g" */
    items: string;
    boxes: number;
    /** At list price, a waived delivery charge included. */
    listPaise: number;
    /** Nothing on it was charged. */
    whole: boolean;
    reason: string;
    by: string;
  }[];
  ownPrices: {
    /** Order and line together: a row's own key. */
    key: string;
    orderRef: string;
    orderNo: string;
    date: string;
    customerName: string;
    item: string;
    boxes: number;
    /** Per box. */
    listPaise: number;
    pricePaise: number;
    /** Over all its boxes; below zero when the price was raised. */
    savedPaise: number;
    by: string;
  }[];
}

/* ------------------------------------------------- price history and check */

export interface PriceHistoryRow {
  id: string;
  at: string;
  by: string;
  /** "250 g", "Each", "Box price". */
  field: string;
  from: string;
  to: string;
}

/** One order line, its booked price against the price list. */
export interface PriceCheck {
  lineId: string;
  title: string;
  boxes: number;
  /** Per box, after any offer. */
  bookedPaise: number;
  /** Per box, the list price the line was booked at. */
  listAtBookingPaise: number;
  /** Per box, today's list price. */
  listNowPaise: number;
  offerName: string;
  /** Given free. */
  complimentary?: boolean;
  /** Sold at a price typed for this line. */
  ownPrice?: boolean;
  /** The list price has moved since this line was booked. */
  differs: boolean;
  /** Price changes of the sweets or box on this line, newest first. */
  history: (PriceHistoryRow & { item: string })[];
}

/* --------------------------------------------- collections and deliveries */

export interface DeliveryInfo {
  status: DeliveryStatus;
  /** A member of staff, or null for an outside agent (or nobody yet). */
  userId: string | null;
  person: string;
  phone: string;
  /** The balance is collected at the door. */
  collectOnDelivery: boolean;
  note: string;
  dispatchedAt: string | null;
  deliveredAt: string | null;
}

/** `GET /api/deliveries?from&to&mine` (permission `delivery`): delivery orders by required date. */
export interface DeliveryRow extends OrderSummary {
  address: string;
  delivery: DeliveryInfo;
  duePaise: number;
}

export interface CollectionRow {
  id: string;
  at: string;
  orderRef: string;
  orderNo: string;
  customerName: string;
  fulfilment: Fulfilment;
  method: PaymentMethod;
  amountPaise: number;
  reference: string;
  channel: PaymentChannel;
  /** Who took the money from the customer. */
  collectedBy: string;
  recordedBy: string;
  /** When money taken at the door reached the office; null for shop payments and for money still outside. */
  handedInAt: string | null;
  handedInBy: string | null;
}

export interface PaymentPromise {
  id: string;
  orderRef: string;
  orderNo: string;
  customerRef: string;
  customerName: string;
  phone: string;
  amountPaise: number;
  dueDate: string;
  /** "HH:MM" or "". */
  dueTime: string;
  assignedTo: string | null;
  assignedName: string;
  note: string;
  status: PromiseStatus;
  createdBy: string;
  createdAt: string;
  closedBy: string | null;
  closedAt: string | null;
}

/** An unpaid balance on a confirmed order. */
export interface DueRow {
  orderRef: string;
  orderNo: string;
  customerRef: string;
  customerName: string;
  phone: string;
  requiredDate: string;
  fulfilment: Fulfilment;
  totalPaise: number;
  paidPaise: number;
  duePaise: number;
  /** Taken off by credit notes, already left out of `totalPaise` and `paidPaise`. */
  returnedPaise?: number;
  handedOver: boolean;
  collectOnDelivery: boolean;
  deliveryPerson: string;
  /** The date payment was agreed for when the order was booked; "" when none. */
  paymentDueDate: string;
  /** The open commitment to pay, if one was made. */
  promise: PaymentPromise | null;
}

/** `GET /api/collections?from&to` (permission `billing`). `from`/`to` are payment dates. */
export interface Collections {
  from: string;
  to: string;
  totals: {
    receivedPaise: number;
    count: number;
    /** Taken at the door and not yet handed in, whatever the period. */
    withDeliveryPaise: number;
    /** Still to be taken at the door. */
    toCollectOnDeliveryPaise: number;
    /** Every unpaid balance on confirmed orders. */
    duePaise: number;
    overduePromises: number;
    promisesDueToday: number;
  };
  byMethod: { key: PaymentMethod; amountPaise: number; count: number }[];
  byPerson: { name: string; amountPaise: number; count: number; pendingPaise: number }[];
  daily: { date: string; amountPaise: number }[];
  received: CollectionRow[];
  withDelivery: CollectionRow[];
  dues: DueRow[];
  /** Open ones, earliest first. */
  promises: PaymentPromise[];
}

/** `GET /api/people` (permission `orders.view`): active staff, for choosing who delivers or follows up. */
export interface Person {
  id: string;
  name: string;
  roles: Role[];
}

/* ----------------------------------------------------- item and customer */

export interface MonthPoint {
  /** "2026-12". */
  month: string;
  orders: number;
  boxes: number;
  valuePaise: number;
}

export interface OrderRef {
  ref: string;
  orderNo: string;
  date: string;
  status: OrderStatus;
  customerName: string;
  customerRef: string;
  boxes: number;
  /** The whole order, or only this item's share on an item page. */
  amountPaise: number;
  duePaise: number;
  /** "2 × Kesar Katli 500 g" */
  note: string;
}

export interface BuyerRow {
  customerId: string;
  ref: string;
  name: string;
  phone: string;
  orders: number;
  boxes: number;
  valuePaise: number;
  lastDate: string;
}

/** `GET /api/products/{id}` and `/api/box-types/{id}` (permission `catalogue`). Sales count confirmed orders. */
export interface ItemDetail {
  kind: "product" | "box";
  product: Product | null;
  box: BoxType | null;
  totals: { orders: number; boxes: number; weightGrams: number; pieces: number; valuePaise: number; customers: number; firstDate: string | null; lastDate: string | null };
  /** The last 12 months, zeros included. */
  months: MonthPoint[];
  packs: { label: string; boxes: number; valuePaise: number }[];
  /** Up to 10, by value. */
  buyers: BuyerRow[];
  /** Latest 20, any status but cancelled. */
  recentOrders: OrderRef[];
  /** What else is on the same orders, up to 8. */
  boughtWith: { ref: string; kind: "product" | "box"; name: string; orders: number }[];
  priceHistory: PriceHistoryRow[];
  history: AuditEntry[];
  /** Running or coming offers that apply to it. */
  offers: Offer[];
}

/** `GET /api/customers/{id}` (permission `customers`). `PATCH` takes `customerSchema`. */
export interface CustomerDetail {
  customer: Customer;
  totals: { orders: number; boxes: number; valuePaise: number; paidPaise: number; duePaise: number; discountPaise: number; averagePaise: number; firstDate: string | null; lastDate: string | null };
  months: MonthPoint[];
  favourites: { name: string; boxes: number; orders: number }[];
  /** Latest 50. */
  orders: OrderRef[];
  payments: CollectionRow[];
  promises: PaymentPromise[];
  history: AuditEntry[];
}
