import type { BomLine, Compliance, FieldChange, InkPage, InvoiceBuyer, StoredOrderExtras, OtherCost, MaterialKind, PricedLine, ProductionStatus, PurchaseLine, PurchaseStatus, ReturnLine, Role, RunInput, Settings, SitePage, StockKind, StockReason, UnitKind } from "@hetal/core";
import type { AccountKind, AccountNature, MoneyMethod, VoucherSource, VoucherType } from "@hetal/core";
import type { ApprovalMethod, PriceOk } from "@hetal/core";
import { boolean, date, index, integer, jsonb, pgTable, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { encryptedJson, encryptedText, phoneText, searchableText, sealedInt, sealedJson, sealedName, sealedText } from "./columns";

const id = () => uuid().primaryKey().defaultRandom();
const at = () => timestamp({ withTimezone: true, mode: "date" });
const createdAt = () => at().notNull().defaultNow();

export const users = pgTable(
  "users",
  {
    id: id(),
    name: text().notNull(),
    email: searchableText().notNull(),
    phone: encryptedText(),
    passwordHash: text().notNull(),
    roles: text().array().$type<Role[]>().notNull(),
    isActive: boolean().notNull().default(true),
    failedLogins: integer().notNull().default(0),
    lockedUntil: at(),
    /** Administrators' second step: the authenticator's secret, when it was proved, the last code step used, and hashes of the recovery codes. */
    mfaSecret: encryptedText(),
    mfaEnabledAt: at(),
    mfaLastStep: integer(),
    mfaRecovery: encryptedJson<string[]>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text().notNull(),
    /** The hash just rotated away, accepted for a few seconds so two windows refreshing together both survive. */
    previousHash: text(),
    rotatedAt: at(),
    client: text().notNull(),
    /** When the second step was last passed in this session. */
    mfaVerifiedAt: at(),
    expiresAt: at().notNull(),
    revokedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_token_idx").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

/** A one-time code texted to an administrator, to prove it is them before their authenticator is removed. */
export const mfaResetCodes = pgTable(
  "mfa_reset_codes",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid()
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    /** A keyed hash: six digits are too few to keep a plain one. */
    codeHash: text().notNull(),
    tries: integer().notNull().default(0),
    expiresAt: at().notNull(),
    usedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index("mfa_reset_codes_user_idx").on(t.userId, t.createdAt)],
);

/**
 * An administrator being asked to approve prices typed by hand. It fits one sale or change (the fingerprint), is used
 * once and does not last. A texted code is kept as a keyed hash; an authenticator's is not kept at all.
 */
export const priceApprovals = pgTable(
  "price_approvals",
  {
    id: id(),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    approverId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    method: text().$type<ApprovalMethod>().notNull(),
    fingerprint: text().notNull(),
    codeHash: text(),
    tries: integer().notNull().default(0),
    expiresAt: at().notNull(),
    verifiedAt: at(),
    usedAt: at(),
    createdAt: createdAt(),
  },
  (t) => [index("price_approvals_approver_idx").on(t.approverId, t.createdAt), index("price_approvals_requester_idx").on(t.requestedBy, t.createdAt)],
);

export const settings = pgTable("settings", {
  id: integer().primaryKey(),
  data: sealedJson<Partial<Settings>>().notNull(),
});

/** Gap-free numbers for orders and invoices: incremented inside the same transaction that uses them. */
export const counters = pgTable("counters", {
  name: text().primaryKey(),
  value: integer().notNull(),
});

export const products = pgTable(
  "products",
  {
    id: id(),
    name: sealedName().notNull(),
    category: text().notNull(),
    price250Paise: sealedInt(),
    price500Paise: sealedInt(),
    price1000Paise: sealedInt(),
    price300Paise: sealedInt(),
    priceEachPaise: sealedInt(),
    unitLabel: sealedText().notNull().$defaultFn(() => ""),
    piecesPer250g: sealedInt(),
    description: sealedText().notNull().$defaultFn(() => ""),
    tags: sealedJson<string[]>().notNull().$defaultFn(() => []),
    imageUrl: sealedText().notNull().$defaultFn(() => ""),
    priceNote: sealedText().notNull().$defaultFn(() => ""),
    shelfLifeMinDays: sealedInt(),
    shelfLifeMaxDays: sealedInt(),
    ingredients: sealedText().notNull().$defaultFn(() => ""),
    chocolateContent: sealedText().notNull().$defaultFn(() => ""),
    isActive: boolean().notNull().default(true),
    /** Null: the shop's usual rate and HSN code from settings. */
    gstRate: real(),
    hsn: text().notNull().default(""),
    /** Warn when finished stock falls below this (grams or pieces). Null: no warning. */
    minStockQty: sealedInt(),
    /** Null when it has none. */
    code: sealedName(),
  },
  (t) => [uniqueIndex("products_name_uq").on(t.name), uniqueIndex("products_code_uq").on(t.code)],
);

export const boxTypes = pgTable(
  "box_types",
  {
    id: id(),
    name: sealedName().notNull(),
    pieces: integer().notNull(),
    varietyCount: integer(),
    piecesPerVariety: integer(),
    allowedCategory: text(),
    pricePaise: sealedInt().notNull(),
    isActive: boolean().notNull().default(true),
    imageUrl: sealedText().notNull().$defaultFn(() => ""),
    /** Product ids of the standard assortment. */
    contents: sealedJson<string[]>().notNull().$defaultFn(() => []),
  },
  (t) => [uniqueIndex("box_types_name_uq").on(t.name)],
);

/** The website's own pages (public text), for staff to look up while answering customers. */
export const sitePages = pgTable("site_pages", {
  slug: text().primaryKey(),
  kind: text().$type<SitePage["kind"]>().notNull(),
  title: text().notNull(),
  url: text().notNull(),
  body: text().notNull(),
  updatedAt: createdAt(),
});

export const customers = pgTable(
  "customers",
  {
    id: id(),
    name: sealedText().notNull(),
    phone: phoneText().notNull(),
    phoneLast4: text().notNull(),
    address: encryptedText(),
    notes: encryptedText(),
    email: encryptedText(),
    altPhone: encryptedText(),
    birthday: encryptedText(),
    anniversary: encryptedText(),
    gstin: encryptedText(),
    /** A business buys under its company name and is billed with its GSTIN. */
    kind: text().$type<"person" | "business">().notNull().default("person"),
    companyName: sealedText(),
    stateCode: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("customers_phone_uq").on(t.phone), index("customers_last4_idx").on(t.phoneLast4)],
);

export const orders = pgTable(
  "orders",
  {
    id: id(),
    orderNo: text().notNull(),
    source: text().notNull(),
    status: text().notNull(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    customerName: sealedText().notNull(),
    phone: phoneText().notNull(),
    phoneLast4: text().notNull(),
    requiredDate: date({ mode: "string" }).notNull(),
    requiredTime: text().notNull().default(""),
    fulfilment: text().notNull(),
    address: encryptedText(),
    notes: encryptedText(),
    lines: sealedJson<PricedLine[]>().notNull(),
    boxes: integer().notNull(),
    itemsTotalPaise: sealedInt().notNull(),
    deliveryFeePaise: sealedInt().notNull(),
    totalPaise: sealedInt().notNull(),
    paidPaise: sealedInt().notNull().$defaultFn(() => 0),
    /** One-off discount on the items. Null on orders booked before discounts existed. */
    discountPaise: sealedInt().$defaultFn(() => 0),
    discountReason: encryptedText(),
    /** Local delivery: where it has got to, who is taking it, and whether they collect the balance. */
    deliveryStatus: text(),
    deliveryUserId: uuid(),
    deliveryAgentPhone: encryptedText(),
    deliveryNote: encryptedText(),
    collectOnDelivery: boolean().notNull().default(false),
    deliveredAt: at(),
    revision: integer().notNull().default(1),
    printedRevision: integer(),
    isLate: boolean().notNull().default(false),
    productionBy: text(),
    productionAt: at(),
    managementBy: text(),
    managementAt: at(),
    holdReason: encryptedText(),
    packedAt: at(),
    checkResult: text(),
    checkRevision: integer(),
    checkedBy: text(),
    checkedAt: at(),
    checkNotes: encryptedText(),
    invoiceNo: text(),
    handoverAt: at(),
    handoverAgent: text(),
    /** "order" goes through the kitchen; "pos" is a counter bill, sold from stock there and then. */
    channel: text().$type<"order" | "pos">().notNull().default("order"),
    /** Who the bill is made out to, when not simply the customer. */
    billing: sealedJson<InvoiceBuyer>(),
    /** Delivery contact, the buyer's purchase order and the payment date. */
    extras: sealedJson<StoredOrderExtras>(),
    /** The prices typed by hand that an administrator has approved. */
    priceOk: sealedJson<PriceOk>(),
    /** When its sweets and boxes were taken out of stock. */
    stockOutAt: at(),
    createdBy: text().notNull(),
    createdAt: createdAt(),
    updatedAt: at().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("orders_no_uq").on(t.orderNo),
    index("orders_date_idx").on(t.requiredDate, t.status),
    index("orders_phone_idx").on(t.phone),
    index("orders_customer_idx").on(t.customerId),
  ],
);

const orderRef = () =>
  uuid()
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" });

/** Orders written by hand. Without an order yet, one is waiting to be typed up. */
export const writtenOrders = pgTable(
  "written_orders",
  {
    id: id(),
    pages: sealedJson<InkPage[]>().notNull(),
    writtenBy: text().notNull(),
    createdAt: createdAt(),
    updatedAt: at().notNull().defaultNow(),
    orderId: uuid().references(() => orders.id, { onDelete: "cascade" }),
    discardedAt: at(),
    discardedBy: text(),
  },
  (t) => [index("written_orders_order_idx").on(t.orderId)],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: id(),
    orderId: orderRef(),
    type: text().notNull(),
    text: encryptedText().notNull(),
    /** The order as it was before an amendment. */
    snapshot: encryptedJson<unknown>(),
    userName: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId)],
);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    orderId: orderRef(),
    method: text().notNull(),
    amountPaise: sealedInt().notNull(),
    reference: encryptedText(),
    receivedBy: text().notNull(),
    /** "store" or "delivery"; null means the shop. */
    channel: text(),
    collectedBy: text(),
    collectedByUserId: uuid(),
    /** Money taken at the door has reached the office. */
    handedInAt: at(),
    handedInBy: text(),
    createdAt: createdAt(),
  },
  (t) => [index("payments_order_idx").on(t.orderId)],
);

/** Invoices are never deleted: an amended or cancelled order voids its invoice and gets a new number. */
export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    invoiceNo: text().notNull(),
    orderId: orderRef(),
    revision: integer().notNull(),
    /** "cash" or "gst": see INVOICE_TYPES. */
    type: text().notNull().default("cash"),
    totalPaise: sealedInt().notNull(),
    taxPaise: sealedInt().notNull(),
    snapshot: encryptedJson<unknown>().notNull(),
    /** The e-invoice (IRN) and e-way bill, once the government portals have given them. */
    compliance: encryptedJson<Compliance>(),
    createdBy: text().notNull(),
    createdAt: createdAt(),
    voidedAt: at(),
    voidReason: text(),
  },
  (t) => [uniqueIndex("invoices_no_uq").on(t.invoiceNo), index("invoices_order_idx").on(t.orderId)],
);

export const sheetPrints = pgTable(
  "sheet_prints",
  {
    id: id(),
    date: date({ mode: "string" }).notNull(),
    hash: text().notNull(),
    printedBy: text().notNull(),
    printedAt: createdAt(),
  },
  (t) => [index("sheet_prints_date_idx").on(t.date)],
);

export const replies = pgTable("replies", {
  id: id(),
  title: sealedText().notNull(),
  keywords: sealedJson<string[]>().notNull(),
  body: sealedText().notNull(),
  photoKeys: text().array().notNull(),
  offerOrderLink: boolean().notNull().default(false),
  needsStaff: boolean().notNull().default(false),
  isActive: boolean().notNull().default(true),
  sortOrder: integer().notNull().default(0),
});

/** Photos and documents kept with an order. The bytes are in S3, private; here is where, and what they were called. */
export const orderFiles = pgTable(
  "order_files",
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    key: text().notNull(),
    /** A file's name often carries a person's. */
    name: encryptedText().notNull(),
    contentType: text().notNull(),
    size: integer().notNull(),
    addedBy: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("order_files_order_idx").on(t.orderId), uniqueIndex("order_files_key_uq").on(t.key)],
);

export const enquiries = pgTable(
  "enquiries",
  {
    id: id(),
    phone: phoneText().notNull(),
    name: sealedText().notNull().$defaultFn(() => ""),
    text: encryptedText().notNull(),
    reply: encryptedText().notNull(),
    needsStaff: boolean().notNull(),
    handledBy: text(),
    handledAt: at(),
    /** The provider's message id, so a repeated webhook is ignored. */
    externalId: text(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("enquiries_external_uq").on(t.externalId)],
);

export const orderLinks = pgTable(
  "order_links",
  {
    id: id(),
    tokenHash: text().notNull(),
    phone: phoneText().notNull(),
    name: sealedText().notNull().$defaultFn(() => ""),
    orderId: uuid().references(() => orders.id, { onDelete: "set null" }),
    expiresAt: at().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("order_links_token_uq").on(t.tokenHash)],
);

/** A customer's commitment to pay by a date, and who is to be reminded. */
export const paymentPromises = pgTable(
  "payment_promises",
  {
    id: id(),
    orderId: orderRef(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    amountPaise: sealedInt().notNull(),
    dueDate: date({ mode: "string" }).notNull(),
    dueTime: text().notNull().default(""),
    assignedTo: uuid().references(() => users.id, { onDelete: "set null" }),
    note: encryptedText(),
    status: text().notNull().default("open"),
    createdBy: text().notNull(),
    createdAt: createdAt(),
    closedBy: text(),
    closedAt: at(),
    remindedAt: at(),
  },
  (t) => [index("promises_due_idx").on(t.status, t.dueDate), index("promises_order_idx").on(t.orderId), index("promises_customer_idx").on(t.customerId)],
);

export const offers = pgTable("offers", {
  id: id(),
  name: sealedText().notNull(),
  kind: text().notNull(),
  value: sealedInt().notNull(),
  scope: text().notNull(),
  category: text(),
  targetId: uuid(),
  startsOn: date({ mode: "string" }).notNull(),
  endsOn: date({ mode: "string" }).notNull(),
  isActive: boolean().notNull().default(true),
  /** A coupon: the offer applies only to a bill its code is typed on. Null: it applies by itself. */
  code: sealedText(),
  createdBy: text().notNull(),
  createdAt: createdAt(),
});

/** Who changed what, in every module. Order steps stay in `order_events`; the audit screen reads both. Never edited or deleted. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    module: text().notNull(),
    recordId: uuid(),
    label: sealedText().notNull(),
    action: text().notNull(),
    changes: sealedJson<FieldChange[]>().notNull(),
    byName: text().notNull(),
    userId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_record_idx").on(t.module, t.recordId, t.createdAt), index("audit_time_idx").on(t.createdAt)],
);

/* ----------------------------------------------------------- purchasing and stock */

export const suppliers = pgTable(
  "suppliers",
  {
    id: id(),
    name: sealedName().notNull(),
    contactName: sealedText().notNull().$defaultFn(() => ""),
    phone: sealedText().notNull().$defaultFn(() => ""),
    email: sealedText().notNull().$defaultFn(() => ""),
    address: sealedText().notNull().$defaultFn(() => ""),
    gstin: sealedText().notNull().$defaultFn(() => ""),
    stateCode: text().notNull().default(""),
    notes: sealedText().notNull().$defaultFn(() => ""),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("suppliers_name_uq").on(t.name)],
);

/** Raw materials and packaging: bought to make and pack with, never sold as they are. */
export const materials = pgTable(
  "materials",
  {
    id: id(),
    name: sealedName().notNull(),
    kind: text().$type<MaterialKind>().notNull(),
    unit: text().$type<UnitKind>().notNull(),
    /** Warn below this. Base units; null: no warning. */
    minQty: sealedInt(),
    /** How much is usually bought at a time. */
    reorderQty: sealedInt(),
    hsn: text().notNull().default(""),
    gstRate: real().notNull().default(0),
    /** Who it is usually bought from. */
    supplierId: uuid().references(() => suppliers.id, { onDelete: "set null" }),
    notes: sealedText().notNull().$defaultFn(() => ""),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    /** Null when it has none. */
    code: sealedName(),
  },
  (t) => [uniqueIndex("materials_name_uq").on(t.name), uniqueIndex("materials_code_uq").on(t.code)],
);

export const purchases = pgTable(
  "purchases",
  {
    id: id(),
    purchaseNo: text().notNull(),
    supplierId: uuid().references(() => suppliers.id),
    status: text().$type<PurchaseStatus>().notNull(),
    orderDate: date({ mode: "string" }).notNull(),
    expectedDate: date({ mode: "string" }),
    lines: sealedJson<PurchaseLine[]>().notNull(),
    amountPaise: sealedInt().notNull(),
    taxPaise: sealedInt().notNull(),
    totalPaise: sealedInt().notNull(),
    paidPaise: sealedInt().notNull(),
    /** The supplier's own bill. */
    billNo: sealedText().notNull().$defaultFn(() => ""),
    billDate: date({ mode: "string" }),
    notes: sealedText().notNull().$defaultFn(() => ""),
    createdBy: text().notNull(),
    createdAt: createdAt(),
    updatedAt: createdAt(),
  },
  (t) => [uniqueIndex("purchases_no_uq").on(t.purchaseNo), index("purchases_date_idx").on(t.orderDate), index("purchases_status_idx").on(t.status)],
);

export const supplierPayments = pgTable(
  "supplier_payments",
  {
    id: id(),
    purchaseId: uuid()
      .notNull()
      .references(() => purchases.id, { onDelete: "cascade" }),
    method: text().notNull(),
    amountPaise: sealedInt().notNull(),
    reference: sealedText().notNull().$defaultFn(() => ""),
    paidOn: date({ mode: "string" }).notNull(),
    createdBy: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("supplier_payments_purchase_idx").on(t.purchaseId), index("supplier_payments_date_idx").on(t.paidOn)],
);

/**
 * One batch of stock at one cost. Stock is used oldest batch first. A batch with less than nothing left records stock
 * that was used before it was entered; the next batch received makes it good.
 */
export const stockLots = pgTable(
  "stock_lots",
  {
    id: id(),
    kind: text().$type<StockKind>().notNull(),
    itemId: uuid().notNull(),
    qtyIn: sealedInt().notNull(),
    qtyLeft: sealedInt().notNull(),
    costPaise: sealedInt().notNull(),
    costLeftPaise: sealedInt().notNull(),
    /** Anything left (or owing). Plain, so the database can skip finished batches. */
    open: boolean().notNull().default(true),
    source: text().$type<StockReason>().notNull(),
    refType: text().notNull().default(""),
    refId: uuid(),
    refLabel: text().notNull().default(""),
    expiresOn: date({ mode: "string" }),
    receivedAt: createdAt(),
  },
  (t) => [index("stock_lots_item_idx").on(t.kind, t.itemId, t.open), index("stock_lots_received_idx").on(t.receivedAt)],
);

/** Every movement of stock, in and out, with what it cost. Never edited. */
export const stockMoves = pgTable(
  "stock_moves",
  {
    id: id(),
    kind: text().$type<StockKind>().notNull(),
    itemId: uuid().notNull(),
    lotId: uuid()
      .notNull()
      .references(() => stockLots.id, { onDelete: "cascade" }),
    /** Base units: positive in, negative out. */
    qty: sealedInt().notNull(),
    costPaise: sealedInt().notNull(),
    reason: text().$type<StockReason>().notNull(),
    refType: text().notNull().default(""),
    refId: uuid(),
    refLabel: text().notNull().default(""),
    note: sealedText().notNull().$defaultFn(() => ""),
    byName: text().notNull(),
    at: createdAt(),
  },
  (t) => [index("stock_moves_item_idx").on(t.kind, t.itemId, t.at), index("stock_moves_ref_idx").on(t.refType, t.refId), index("stock_moves_at_idx").on(t.at)],
);

/* ----------------------------------------------------------- BOMs and production */

/** A recipe makes a catalogue item; a packing BOM is what one box of a size (or box type) uses up. */
export const boms = pgTable(
  "boms",
  {
    id: id(),
    kind: text().$type<"recipe" | "packing">().notNull(),
    /** Recipes: what is made. */
    productId: uuid().references(() => products.id, { onDelete: "cascade" }),
    /** Packing: "pack:250", "pack:loose" or "box:<box type id>". */
    packKey: text(),
    /** Base units of the item one batch makes (1 for packing). */
    outputQty: sealedInt().notNull(),
    lines: sealedJson<BomLine[]>().notNull(),
    otherCosts: sealedJson<OtherCost[]>().notNull().$defaultFn(() => []),
    notes: sealedText().notNull().$defaultFn(() => ""),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: createdAt(),
  },
  (t) => [uniqueIndex("boms_product_uq").on(t.productId), uniqueIndex("boms_pack_uq").on(t.packKey)],
);

export const productionRuns = pgTable(
  "production_runs",
  {
    id: id(),
    runNo: text().notNull(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    status: text().$type<ProductionStatus>().notNull(),
    /** The day it is to be made, or was. */
    date: date({ mode: "string" }).notNull(),
    plannedQty: sealedInt().notNull(),
    madeQty: sealedInt(),
    inputs: sealedJson<RunInput[]>().notNull(),
    otherCosts: sealedJson<OtherCost[]>().notNull().$defaultFn(() => []),
    materialCostPaise: sealedInt().notNull(),
    totalCostPaise: sealedInt().notNull(),
    expiresOn: date({ mode: "string" }),
    notes: sealedText().notNull().$defaultFn(() => ""),
    createdBy: text().notNull(),
    createdAt: createdAt(),
    doneBy: text(),
    doneAt: at(),
  },
  (t) => [uniqueIndex("production_runs_no_uq").on(t.runNo), index("production_runs_date_idx").on(t.date), index("production_runs_status_idx").on(t.status)],
);

/** Sweets and boxes a customer sent back: a credit note against the order's invoice. */
export const salesReturns = pgTable(
  "sales_returns",
  {
    id: id(),
    returnNo: text().notNull(),
    date: date({ mode: "string" }).notNull(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    /** The invoice it corrects; "" when the order was not billed. */
    invoiceNo: text().notNull().default(""),
    lines: sealedJson<ReturnLine[]>().notNull(),
    totalPaise: sealedInt().notNull(),
    taxPaise: sealedInt().notNull(),
    reason: sealedText().notNull(),
    /** Whether the goods went back into stock. */
    restocked: boolean().notNull().default(false),
    /** What was handed back, and how. Null: nothing was, the value came off what was due. */
    refundMethod: text(),
    refundPaise: sealedInt().notNull(),
    createdBy: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sales_returns_no_uq").on(t.returnNo), index("sales_returns_order_idx").on(t.orderId), index("sales_returns_date_idx").on(t.date)],
);

/** Goods sent back to a supplier: a debit note against the purchase. */
export const purchaseReturns = pgTable(
  "purchase_returns",
  {
    id: id(),
    returnNo: text().notNull(),
    date: date({ mode: "string" }).notNull(),
    purchaseId: uuid()
      .notNull()
      .references(() => purchases.id),
    lines: sealedJson<ReturnLine[]>().notNull(),
    totalPaise: sealedInt().notNull(),
    taxPaise: sealedInt().notNull(),
    reason: sealedText().notNull(),
    createdBy: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("purchase_returns_no_uq").on(t.returnNo), index("purchase_returns_purchase_idx").on(t.purchaseId), index("purchase_returns_date_idx").on(t.date)],
);

/*
 * The books of account. Only what has no other source is kept here: sales, money, purchases and notes are worked out
 * into ledger entries from their own tables each time the books are read. A signed amount is a debit when positive.
 */

/** One row, "books": the day the books start, and which ledger each way of paying goes into. */
export const books = pgTable("books", {
  id: text().primaryKey(),
  startsOn: date({ mode: "string" }),
  methodLedgers: jsonb().$type<Partial<Record<MoneyMethod, string>>>().notNull().default({}),
});

export const accountGroups = pgTable(
  "account_groups",
  {
    id: id(),
    name: sealedName().notNull(),
    nature: text().$type<AccountNature>().notNull(),
    /** Null for a main group. */
    parentId: uuid(),
    /** Set for the groups the system makes. */
    code: text(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("account_groups_name_uq").on(t.name), uniqueIndex("account_groups_code_uq").on(t.code)],
);

export const ledgers = pgTable(
  "ledgers",
  {
    id: id(),
    name: sealedName().notNull(),
    groupId: uuid()
      .notNull()
      .references(() => accountGroups.id),
    /** Set for the ledgers the system makes and posts to. */
    code: text(),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("ledgers_name_uq").on(t.name), uniqueIndex("ledgers_code_uq").on(t.code)],
);

/** What a ledger, a customer or a supplier stood at when the books started. */
export const openingBalances = pgTable(
  "opening_balances",
  {
    id: id(),
    kind: text().$type<AccountKind>().notNull(),
    partyId: uuid().notNull(),
    amountPaise: sealedInt().notNull(),
  },
  (t) => [uniqueIndex("opening_balances_party_uq").on(t.kind, t.partyId)],
);

/** A receipt, payment, contra or journal: posted by an everyday action, or typed by hand. Cancelled, never deleted. */
export const vouchers = pgTable(
  "vouchers",
  {
    id: id(),
    voucherNo: text().notNull(),
    type: text().$type<VoucherType>().notNull(),
    date: date({ mode: "string" }).notNull(),
    reference: sealedText().notNull(),
    narration: sealedText().notNull(),
    totalPaise: sealedInt().notNull(),
    createdBy: text().notNull(),
    createdAt: createdAt(),
    cancelledAt: at(),
    cancelledBy: text(),
    cancelReason: sealedText(),
    /** The everyday action that posted it; null when typed line by line. */
    source: text().$type<VoucherSource>(),
    /** The month ("2026-11") a GST payment or a repeating expense is for. */
    period: text(),
    repeatId: uuid().references(() => repeatExpenses.id),
    /** The bill or receipt kept with it. */
    bill: sealedJson<{ key: string; name: string; contentType: string; size: number }>(),
  },
  // A repeating expense is booked once for a month, however often the job runs; a cancelled one is not booked again.
  (t) => [uniqueIndex("vouchers_no_uq").on(t.voucherNo), index("vouchers_date_idx").on(t.date), uniqueIndex("vouchers_repeat_uq").on(t.repeatId, t.period)],
);

/** Rent, salaries and the like: set up once, booked by itself on the day each month. */
export const repeatExpenses = pgTable("repeat_expenses", {
  id: id(),
  ledgerId: uuid()
    .notNull()
    .references(() => ledgers.id),
  fromLedgerId: uuid()
    .notNull()
    .references(() => ledgers.id),
  amountPaise: sealedInt().notNull(),
  note: sealedText().notNull(),
  dayOfMonth: integer().notNull(),
  /** The next day it is due; it moves on as each one is booked, so a missed day is caught up and none is booked twice. */
  nextDate: date({ mode: "string" }).notNull(),
  isActive: boolean().notNull().default(true),
  createdBy: text().notNull(),
  /** Told each time it books. */
  createdByUserId: uuid(),
  createdAt: createdAt(),
});

export const voucherLines = pgTable(
  "voucher_lines",
  {
    id: id(),
    voucherId: uuid()
      .notNull()
      .references(() => vouchers.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    kind: text().$type<AccountKind>().notNull(),
    partyId: uuid().notNull(),
    amountPaise: sealedInt().notNull(),
  },
  (t) => [index("voucher_lines_voucher_idx").on(t.voucherId)],
);
