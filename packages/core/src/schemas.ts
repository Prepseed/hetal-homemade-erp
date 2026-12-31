/** Request bodies. The server validates with these; the apps derive their types from them. */
import { z } from "zod";
import { approvalIdField } from "./approvals";
import { invoiceBuyerSchema } from "./billing";
import { CATEGORIES, CHECK_ITEMS, DELIVERY_STATUSES, FULFILMENTS, OFFER_KINDS, OFFER_SCOPES, STAFF_ORDER_SOURCES, PAYMENT_CHANNELS, SHOP_PAYMENT_METHODS, PACK_SIZES, ROLES, type CheckKey, type Platform } from "./constants";
import { normalisePhone } from "./format";
import { GSTIN_PATTERN } from "./gst";
import { inkSchema } from "./ink";

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const uuid = z.uuid();
const text = (max: number) => z.string().trim().max(max).default("");

export const phoneSchema = z
  .string()
  .transform(normalisePhone)
  .refine((v) => /^[6-9]\d{9}$/.test(v), "Enter a 10-digit mobile number (it starts with 6, 7, 8 or 9)");

export const lineSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(["single", "mixed", "special", "loose"]),
  productId: uuid.nullable().default(null),
  boxTypeId: uuid.nullable().default(null),
  packGrams: z.literal(PACK_SIZES).nullable().default(null),
  grams: z.number().int().min(1, "Enter the weight").max(500_000).nullable().optional(),
  boxes: z.number().int().min(1, "Enter the number of boxes").max(5000),
  varieties: z.array(z.object({ productId: uuid, pieces: z.number().int().min(1).max(500).nullable().default(null) })).max(16).default([]),
  sleeve: z.boolean().default(false),
  separateBag: z.boolean().default(false),
  sticker: text(200),
  note: text(500),
  /** Given free: stock goes out, nothing is charged and it is not a sale. Set by someone who bills, with a reason. */
  complimentary: z.boolean().optional(),
  /** The staff's own price for one box or unit of this line, GST included, in place of the shop's. Free goes through `complimentary`. */
  ownPricePaise: z.number().int().min(1).max(100_000_000).nullable().optional(),
});

const orderFields = {
  customerName: z.string().trim().min(2, "Enter the customer's name").max(120),
  phone: phoneSchema,
  requiredDate: isoDate,
  requiredTime: z.string().trim().max(20),
  fulfilment: z.enum(FULFILMENTS),
  address: z.string().trim().max(500),
  notes: z.string().trim().max(2000),
  lines: z.array(lineSchema).min(1, "Add at least one item").max(60),
};

const needsAddress = (v: { fulfilment?: string; address?: string }) => v.fulfilment !== "delivery" || (v.address ?? "").length >= 8;
const addressIssue = { message: "Enter the complete delivery address", path: ["address"] };

/** A one-off discount on a single order (permission `discounts`). Not part of `orderFields`: the public form must never set it. */
const discountFields = {
  discountPaise: z.number().int().min(0).max(100_000_000).default(0),
  discountReason: text(200),
};
const needsReason = (v: { discountPaise?: number; discountReason?: string }) => !v.discountPaise || (v.discountReason ?? "").length >= 3;
const reasonIssue = { message: "Say why the discount is given", path: ["discountReason"] };

/** An offer's coupon code as staff type it. Empty: none. */
export const couponSchema = z.string().trim().toUpperCase().max(16, "At most 16 characters").regex(/^[A-Z0-9-]*$/, "Letters, numbers and - only").default("");

/** Staff only, like the discount: why something is free, and the coupon typed. */
export const freeFields = { complimentaryReason: text(200), coupon: couponSchema };
export const needsFreeReason = (v: { lines: readonly { complimentary?: boolean }[]; complimentaryReason?: string }) =>
  !v.lines.some((l) => l.complimentary) || (v.complimentaryReason ?? "").length >= 3;
export const freeReasonIssue = { message: "Say why it is given free", path: ["complimentaryReason"] };

/**
 * Who the order is to be billed to, when that is a business. Null: whoever the order is for. Staff only, like the
 * discount. Left out of an amendment, what the order already says is kept.
 */
const billing = invoiceBuyerSchema.nullable().optional();

/** An item's short code, as staff type it to find the item. Empty: it has none. */
export const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .max(16, "At most 16 characters")
  .regex(/^[A-Z0-9./-]*$/, "Letters, numbers, dot, slash and - only");

/** For the shop's own records, never on the public form: who takes the delivery, the buyer's purchase order and when payment is expected. */
export const orderExtrasSchema = z.object({
  contactName: text(80),
  contactPhone: z.union([z.literal(""), phoneSchema], { error: "Enter a 10-digit mobile number" }).default(""),
  poNumber: text(40),
  poDate: z.union([z.literal(""), isoDate]).default(""),
  paymentDueDate: z.union([z.literal(""), isoDate]).default(""),
});
export type OrderExtras = z.infer<typeof orderExtrasSchema>;

/** A counter bill sold through a delivery platform, as it was on the day. */
export interface PlatformSale {
  platform: Platform;
  /** The platform's own order number. */
  orderId: string;
  parcelPaise: number;
  commissionPct: number;
  commissionPaise: number;
}
/** What an order's row keeps: the staff's own fields, and what billing adds. */
export type StoredOrderExtras = OrderExtras & {
  platform?: PlatformSale;
  complimentaryReason?: string;
  /** The delivery charge not taken because the whole order is free. */
  complimentaryDeliveryPaise?: number;
};
export const NO_ORDER_EXTRAS: OrderExtras = { contactName: "", contactPhone: "", poNumber: "", poDate: "", paymentDueDate: "" };

export const orderCreateSchema = z
  .object({
    source: z.enum(STAFF_ORDER_SOURCES),
    ...orderFields,
    ...discountFields,
    ...freeFields,
    billing,
    extras: orderExtrasSchema.optional(),
    /** Pages written by hand for this order, and the saved page it was typed up from. */
    written: inkSchema.optional(),
    writtenRef: z.string().max(200).optional(),
  })
  .refine(needsAddress, addressIssue)
  .refine(needsReason, reasonIssue)
  .refine(needsFreeReason, freeReasonIssue);

export const orderAmendSchema = z
  .object({
    ...orderFields,
    /** The revision the editor started from: saving over someone else's newer change is refused. */
    revision: z.number().int().min(1),
    /** Required once the order is confirmed. */
    changeNote: z.string().trim().max(500).default(""),
    /** An administrator's approval, when a confirmed order gets a price, discount or free item typed by hand. */
    approvalId: approvalIdField,
    ...discountFields,
    ...freeFields,
    billing,
    /** Left out, what the order already says is kept. */
    extras: orderExtrasSchema.optional(),
  })
  .refine(needsAddress, addressIssue)
  .refine(needsReason, reasonIssue)
  .refine(needsFreeReason, freeReasonIssue);

/** The public WhatsApp form: the channel and phone come from the link, never from the customer's browser. */
export const publicOrderSchema = z.object(orderFields).omit({ phone: true }).extend({ phone: phoneSchema }).refine(needsAddress, addressIssue);

const checklist = z.object(Object.fromEntries(CHECK_ITEMS.map((c) => [c.key, z.boolean()])) as Record<CheckKey, z.ZodBoolean>);

export const orderActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("confirm"),
    reviewedWithCustomer: z.literal(true, "Review the order with the customer first"),
    availabilityVerified: z.literal(true, "Verify availability first"),
    deliveryFeasible: z.boolean().default(false),
    approvalId: approvalIdField,
  }),
  z.object({ action: z.literal("hold"), reason: z.string().trim().min(3, "Say what is unclear").max(500) }),
  z.object({ action: z.literal("release"), resolution: z.string().trim().min(3, "Say how it was resolved").max(500) }),
  /** `refundMethod`: money already received is given back with the cancellation (those who bill). */
  z.object({ action: z.literal("cancel"), reason: z.string().trim().min(3, "Give a reason").max(500), refundMethod: z.enum(SHOP_PAYMENT_METHODS).optional() }),
  /** Money still held on a cancelled order, given back. */
  z.object({ action: z.literal("refund"), method: z.enum(SHOP_PAYMENT_METHODS), amountPaise: z.number().int().positive("Enter the amount"), reference: text(80) }),
  z.object({ action: z.literal("approve"), as: z.enum(["production", "management"]) }),
  z.object({ action: z.literal("pack"), packed: z.boolean() }),
  z.object({ action: z.literal("check"), checklist, notes: z.string().trim().max(500).default("") }),
  z.object({
    action: z.literal("payment"),
    method: z.enum(SHOP_PAYMENT_METHODS),
    amountPaise: z.number().int().positive("Enter the amount"),
    reference: text(80),
    channel: z.enum(PAYMENT_CHANNELS).default("store"),
    /** Who took the money, when it was not the person recording it. */
    collectedBy: text(80),
  }),
  /** Who delivers, and whether the balance is collected at the door. */
  z.object({
    action: z.literal("assign"),
    deliveryUserId: uuid.nullable().default(null),
    agentName: text(80),
    agentPhone: z.union([z.literal(""), phoneSchema]).default(""),
    collectOnDelivery: z.boolean().default(false),
    note: text(300),
  }),
  z.object({
    action: z.literal("delivered"),
    /** Money taken at the door, or null for none. */
    collected: z.object({ method: z.enum(SHOP_PAYMENT_METHODS), amountPaise: z.number().int().positive("Enter the amount"), reference: text(80) }).nullable().default(null),
    note: text(300),
  }),
  z.object({ action: z.literal("delivery_failed"), reason: z.string().trim().min(3, "Say what happened").max(300) }),
  /** Left out: a cash customer under the order's name, or whoever the order says to bill. */
  /** `remake`: cancel the invoice the order has and issue another, to correct the buyer or the shop's details. */
  z.object({ action: z.literal("invoice"), buyer: invoiceBuyerSchema.optional(), remake: z.boolean().optional() }),
  z.object({ action: z.literal("handover"), customerVerified: z.boolean().default(false), agent: text(80) }),
  z.object({
    action: z.literal("substitute"),
    lineId: z.string().min(1),
    fromProductId: uuid,
    toProductId: uuid,
    approvedBy: z.string().trim().min(2, "Who approved the substitution?").max(120),
    approvalId: approvalIdField,
  }),
  z.object({ action: z.literal("printed") }),
  /** Delivery contact, purchase order and payment date, at any stage: nothing is re-packed or re-billed. */
  z.object({ action: z.literal("details"), extras: orderExtrasSchema }),
  /** Own prices typed at billing: each line named gets the price given, or goes back to the shop's (null). */
  z.object({
    action: z.literal("price"),
    prices: z.array(z.object({ lineId: z.string().min(1).max(64), ownPricePaise: z.number().int().min(1, "Enter the price").max(100_000_000).nullable() })).min(1).max(60),
    approvalId: approvalIdField,
  }),
]);
export type OrderAction = z.input<typeof orderActionSchema>;

/** An authenticator's six digits, or a recovery code. */
export const mfaCodeSchema = z.object({ code: z.string().trim().min(6, "Enter the code").max(20) });
/** The password again, before a code is texted to reset an authenticator. */
export const mfaResetSendSchema = z.object({ password: z.string().min(1, "Enter your password").max(200) });
/** The code texted to reset an authenticator. */
export const mfaResetCodeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the six digits") });

export const loginSchema = z.object({
  email: z.email("Enter your e-mail").max(160),
  password: z.string().min(1, "Enter your password").max(72),
  client: z.enum(["web", "desktop"]),
});

const price = z.number().int().min(0).max(100_000_000).nullable();
export const productSchema = z.object({
  name: z.string().trim().min(2).max(80),
  category: z.enum(CATEGORIES),
  price250Paise: price,
  price500Paise: price,
  price1000Paise: price,
  price300Paise: price,
  priceEachPaise: price,
  unitLabel: z.string().trim().max(60),
  piecesPer250g: z.number().int().min(1).max(200).nullable(),
  description: z.string().trim().max(1500),
  tags: z.array(z.string().trim().min(1).max(40)).max(10),
  imageUrl: z.union([z.literal(""), z.url({ protocol: /^https$/ }).max(500)]),
  priceNote: z.string().trim().max(300),
  shelfLifeMinDays: z.number().int().min(0).max(365).nullable(),
  shelfLifeMaxDays: z.number().int().min(0).max(365).nullable(),
  ingredients: z.string().trim().max(500),
  chocolateContent: z.string().trim().max(200),
  isActive: z.boolean(),
  gstRate: z.number().min(0).max(40).nullable().optional(),
  hsn: z.string().trim().max(10).optional(),
  minStockQty: z.number().int().min(0).max(100_000_000).nullable().optional(),
  code: codeSchema.optional(),
});

/** A picture of an item: the browser sends it straight to storage, so these limits are also written into the upload's policy. */
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const photoUploadSchema = z.object({
  contentType: z.enum(PHOTO_TYPES),
  /** What a download of the picture is called: the item's name. */
  name: z.string().trim().max(120),
});

export const boxTypeSchema = z.object({
  name: z.string().trim().min(2).max(80),
  pieces: z.number().int().min(1).max(200),
  varietyCount: z.number().int().min(1).max(16).nullable(),
  piecesPerVariety: z.number().int().min(1).max(200).nullable(),
  allowedCategory: z.enum(CATEGORIES).nullable(),
  pricePaise: z.number().int().min(0).max(100_000_000),
  isActive: z.boolean(),
});

export const userSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.email().max(160),
  phone: z.union([z.literal(""), phoneSchema]),
  roles: z.array(z.enum(ROLES)).min(1, "Choose at least one role"),
  isActive: z.boolean(),
  /** Set on create, or to reset. */
  password: z.string().min(10, "At least 10 characters").max(72).optional(),
  /** Asked when changing your own mobile or password: the mobile can reset your authenticator. */
  currentPassword: z.string().max(200).optional(),
});

const optionalDate = z.union([z.literal(""), isoDate]).default("");
const optionalPhone = z.union([z.literal(""), phoneSchema]).default("");

const customerFields = z.object({
  /** For a business: the person to ask for. */
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(500),
  notes: z.string().trim().max(1000),
  /** Left out: the number stays as it is. */
  phone: phoneSchema.optional(),
  email: z.union([z.literal(""), z.email("Enter a valid e-mail").max(160)]).default(""),
  altPhone: optionalPhone,
  birthday: optionalDate,
  anniversary: optionalDate,
  gstin: z.string().trim().toUpperCase().max(20).default(""),
  /** These three left out: they stay as they are saved. */
  kind: z.enum(["person", "business"]).optional(),
  companyName: z.string().trim().max(160).optional(),
  /** GST state code, or "" for the shop's own state. */
  stateCode: z.string().regex(/^(\d{2})?$/, "Choose the state").optional(),
});

/** A business is billed under its own name; a GSTIN it gives has to be a real one, since it goes on invoices. */
function businessDetails(v: { kind?: string; companyName?: string; gstin: string }, ctx: z.RefinementCtx): void {
  if (v.kind !== "business") return;
  if ((v.companyName ?? "").length < 2) ctx.addIssue({ code: "custom", message: "Enter the company's name", path: ["companyName"] });
  if (v.gstin && !GSTIN_PATTERN.test(v.gstin)) ctx.addIssue({ code: "custom", message: "Enter the 15-character GSTIN, or leave it blank", path: ["gstin"] });
}

export const customerSchema = customerFields.superRefine(businessDetails);

export const customerCreateSchema = customerFields.extend({ phone: phoneSchema }).superRefine(businessDetails);

export const settingsSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  address: z.string().trim().max(300),
  phone: z.string().trim().max(40),
  email: z.string().trim().max(160),
  gstin: z.string().trim().max(20),
  gstRatePercent: z.number().min(0).max(40),
  deliveryFeePaise: z.number().int().min(0).max(10_000_000),
  mixed250MoreThanBoxes: z.number().int().min(0).max(1000),
  lateOrderDays: z.number().int().min(0).max(14),
  invoicePrefix: z.string().trim().max(10),
  businessHours: z.string().trim().max(200),
  checkerName: z.string().trim().max(80),
  stateCode: z.string().regex(/^\d{2}$/, "Choose the state").optional(),
  defaultHsn: z.string().trim().max(10).optional(),
  invoiceTerms: z.string().trim().max(600).optional(),
  stockCostIncludesTax: z.boolean().optional(),
  /** What each delivery platform keeps of a sale, in per cent. */
  swiggyCommissionPct: z.number().min(0).max(100).optional(),
  zomatoCommissionPct: z.number().min(0).max(100).optional(),
  /** Grams: the pack weights offered as quick choices when something is sold by weight. */
  packSizes: z.array(z.number().int().min(10).max(50_000)).max(20).optional(),
});

export const replySchema = z.object({
  title: z.string().trim().min(2).max(80),
  keywords: z.array(z.string().trim().min(1).max(40)).max(30),
  body: z.string().trim().min(1).max(2000),
  photoKeys: z.array(z.string().max(300)).max(6),
  offerOrderLink: z.boolean(),
  needsStaff: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
});

export const incomingMessageSchema = z.object({ phone: phoneSchema, name: z.string().trim().max(120).default(""), text: z.string().trim().min(1).max(1000) });

export const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(120),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  base64: z.string().min(1).max(6_000_000),
});

export type OrderCreate = z.infer<typeof orderCreateSchema>;
export type OrderAmend = z.infer<typeof orderAmendSchema>;

export const offerSchema = z
  .object({
    name: z.string().trim().min(2, "Name the offer").max(80),
    kind: z.enum(OFFER_KINDS),
    value: z.number().int().positive("Enter the discount").max(100_000_000),
    scope: z.enum(OFFER_SCOPES),
    category: z.enum(CATEGORIES).nullable().default(null),
    targetId: uuid.nullable().default(null),
    startsOn: isoDate,
    endsOn: isoDate,
    isActive: z.boolean().default(true),
    /** A coupon code: the offer then goes only on a bill or order the code is typed on. */
    code: couponSchema,
  })
  .refine((v) => v.kind !== "percent" || v.value <= 90, { message: "At most 90 percent", path: ["value"] })
  .refine((v) => v.startsOn <= v.endsOn, { message: "The end date is before the start date", path: ["endsOn"] })
  .refine((v) => v.scope !== "category" || v.category, { message: "Choose the category", path: ["category"] })
  .refine((v) => (v.scope !== "product" && v.scope !== "box") || v.targetId, { message: "Choose the item", path: ["targetId"] });

/** `POST /api/orders/{id}/promises` (permission `orders.write`): a customer's commitment to pay. */
export const promiseSchema = z.object({
  amountPaise: z.number().int().positive("Enter the amount").max(100_000_000),
  dueDate: isoDate,
  dueTime: z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/, "Choose a time")]).default(""),
  /** The person reminded. Null: the billing desk. */
  assignedTo: uuid.nullable().default(null),
  note: text(300),
});

/** `PATCH /api/promises/{id}` */
export const promiseUpdateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("kept") }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("reschedule"), dueDate: isoDate, dueTime: z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/)]).default(""), assignedTo: uuid.nullable().default(null), note: text(300) }),
]);

/** `POST /api/collections/hand-in` (permission `billing`): money from the door has reached the office. */
export const handInSchema = z.object({ paymentIds: z.array(uuid).min(1, "Choose the payments").max(200) });

export const deliveryStatusSchema = z.enum(DELIVERY_STATUSES);
export type OfferInput = z.input<typeof offerSchema>;
export type PromiseInput = z.input<typeof promiseSchema>;
export type CustomerInput = z.input<typeof customerSchema>;
