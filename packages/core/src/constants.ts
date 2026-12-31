/** Vocabulary shared by the server and both apps. */

export const ROLES = ["admin", "manager", "sales", "kitchen", "packer", "checker", "billing", "delivery"] as const;
export type Role = (typeof ROLES)[number];

/** Administrators pass a second step (an authenticator code) at sign-in, and again after this long. */
export const MFA_HOURS = 24;
export const mfaRequired = (roles: readonly string[]): boolean => roles.includes("admin");

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrator",
  manager: "Manager",
  sales: "Sales / Counter",
  kitchen: "Kitchen lead",
  packer: "Packer",
  checker: "Final checker",
  billing: "Billing",
  delivery: "Delivery",
};

export const PERMISSIONS = [
  "orders.view",
  "orders.write",
  "orders.confirm",
  "orders.cancel",
  "approve.production",
  "approve.management",
  "packing",
  "check",
  "billing",
  "kitchen",
  "catalogue",
  "customers",
  "whatsapp",
  "users",
  "settings",
  "reports",
  "discounts",
  "audit",
  "delivery",
  /** Billing at the counter. */
  "pos",
  /** Seeing and correcting stock of materials and finished goods. */
  "stock",
  /** Suppliers, purchase orders and goods received. */
  "purchase",
  /** BOMs and production. */
  "production",
  /** Bringing lists in from Excel: customers, items, stock. */
  "import",
  /** The books of account: vouchers, opening balances and the statements. */
  "accounts",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  manager: PERMISSIONS.filter((p) => p !== "users" && p !== "import"),
  sales: ["orders.view", "orders.write", "orders.confirm", "orders.cancel", "customers", "whatsapp", "pos"],
  kitchen: ["orders.view", "kitchen", "approve.production", "packing", "stock", "production"],
  packer: ["orders.view", "packing"],
  checker: ["orders.view", "check"],
  billing: ["orders.view", "billing", "customers", "reports", "delivery", "pos", "stock", "purchase"],
  delivery: ["orders.view", "delivery"],
};

export function permissionsFor(roles: readonly Role[]): Permission[] {
  const set = new Set<Permission>();
  for (const role of roles) for (const p of ROLE_PERMISSIONS[role] ?? []) set.add(p);
  return [...set];
}

/** The channels staff choose between when booking an order. A platform sale is billed at the counter, not booked. */
export const STAFF_ORDER_SOURCES = ["counter", "phone", "whatsapp", "online"] as const;
export const ORDER_SOURCES = [...STAFF_ORDER_SOURCES, "swiggy", "zomato"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

/** A booked order goes through the kitchen; a counter bill is sold from stock there and then. */
export const ORDER_CHANNELS = ["order", "pos"] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

/** The customer a counter sale without a name is filed under. No real mobile number starts with 0. */
export const WALK_IN_PHONE = "0000000000";
export const WALK_IN_NAME = "Walk-in customer";

/** What is bought to make or pack with. Bought-in finished goods are catalogue items, not materials. */
export const MATERIAL_KINDS = ["raw", "packaging"] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];
export const MATERIAL_KIND_LABELS: Record<MaterialKind, string> = { raw: "Raw material", packaging: "Packaging" };

export const STOCK_KINDS = ["material", "product"] as const;
export type StockKind = (typeof STOCK_KINDS)[number];

export const STOCK_REASONS = ["opening", "purchase", "made", "used", "sold", "packed", "adjusted", "wasted", "returned", "sent_back"] as const;
export type StockReason = (typeof STOCK_REASONS)[number];
export const STOCK_REASON_LABELS: Record<StockReason, string> = {
  opening: "Opening stock",
  purchase: "Purchased",
  made: "Made",
  used: "Used in production",
  sold: "Sold",
  packed: "Used in packing",
  adjusted: "Count corrected",
  wasted: "Wastage",
  returned: "Came back",
  sent_back: "Sent back to supplier",
};

export const PURCHASE_STATUSES = ["draft", "ordered", "part_received", "received", "cancelled"] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];
export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = { draft: "Draft", ordered: "Ordered", part_received: "Part received", received: "Received", cancelled: "Cancelled" };

export const PRODUCTION_STATUSES = ["planned", "done", "cancelled"] as const;
export type ProductionStatus = (typeof PRODUCTION_STATUSES)[number];
export const PRODUCTION_STATUS_LABELS: Record<ProductionStatus, string> = { planned: "Planned", done: "Made", cancelled: "Cancelled" };

/** A tax invoice with the buyer's GST details, or a bill to a cash customer. Both carry the tax inside the price. */
export const INVOICE_TYPES = ["cash", "gst"] as const;
export type InvoiceType = (typeof INVOICE_TYPES)[number];
export const INVOICE_TYPE_LABELS: Record<InvoiceType, string> = { cash: "Cash customer", gst: "GST invoice (business)" };

/** GST state codes: the first two digits of a GSTIN. */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi",
  "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh",
  "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana",
  "37": "Andhra Pradesh", "38": "Ladakh",
};

export const ORDER_STATUSES = ["draft", "on_hold", "awaiting_approval", "confirmed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const FULFILMENTS = ["pickup", "delivery"] as const;
export type Fulfilment = (typeof FULFILMENTS)[number];

export const PAYMENT_METHODS = ["cash", "card", "paytm", "upi", "cheque", "bank", "swiggy", "zomato"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = { cash: "Cash", card: "Card", paytm: "Paytm", upi: "UPI", cheque: "Cheque", bank: "Bank transfer", swiggy: "Swiggy", zomato: "Zomato" };

/** Paid at the shop before a delivery leaves. Cash is taken for a delivery only when it is collected at the door. */
export const DELIVERY_PAYMENT_METHODS: readonly ShopPaymentMethod[] = ["paytm", "upi", "card", "cheque", "bank"];

/**
 * Delivery platforms. A sale through one is paid to the platform, which keeps its commission and settles the rest into
 * the bank later. Their names are payment methods too, so the bill reads as paid, but nobody at the shop picks them.
 */
export const PLATFORMS = ["swiggy", "zomato"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABELS: Record<Platform, string> = { swiggy: "Swiggy", zomato: "Zomato" };

/** The ways of paying a person can choose. */
export const SHOP_PAYMENT_METHODS = ["cash", "card", "paytm", "upi", "cheque", "bank"] as const;
/** What staff can choose by hand: a platform's money is only ever written by its own sale. */
export type ShopPaymentMethod = (typeof SHOP_PAYMENT_METHODS)[number];

/** What can be taken at the door. */
export const DOOR_PAYMENT_METHODS: readonly ShopPaymentMethod[] = ["cash", "upi", "card", "paytm", "cheque"];

/** A day's takings, one figure for each way of paying: `cashPaise`, `upiPaise` and so on. */
export type MethodTotals = Record<`${PaymentMethod}Paise`, number>;

/**
 * A credit note is entered against an order, and a debit note against a purchase, in the same place as a payment, so
 * that what is due comes down. No money moves: reports of money paid or received leave these rows out.
 */
export const CREDIT_NOTE = "credit_note";
export const DEBIT_NOTE = "debit_note";
export const emptyMethodTotals = (): MethodTotals => Object.fromEntries(PAYMENT_METHODS.map((m) => [`${m}Paise`, 0])) as MethodTotals;

/** Where the money changed hands. */
export const PAYMENT_CHANNELS = ["store", "delivery"] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];
export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = { store: "At the shop", delivery: "On delivery" };

/** A local delivery, from booking to the door. A failed attempt can be assigned and sent out again. */
export const DELIVERY_STATUSES = ["unassigned", "assigned", "out", "delivered", "failed"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  unassigned: "Not assigned",
  assigned: "Assigned",
  out: "Out for delivery",
  delivered: "Delivered",
  failed: "Not delivered",
};

/** A customer's commitment to pay by a date. "Due" and "overdue" are an open one read against today. */
export const PROMISE_STATUSES = ["open", "kept", "cancelled"] as const;
export type PromiseStatus = (typeof PROMISE_STATUSES)[number];

export const OFFER_KINDS = ["percent", "amount"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];
export const OFFER_SCOPES = ["all", "category", "product", "box"] as const;
export type OfferScope = (typeof OFFER_SCOPES)[number];

export const AUDIT_MODULES = ["order", "payment", "product", "box", "customer", "offer", "staff", "settings", "reply", "account", "export", "material", "supplier", "purchase", "bom", "production", "stock", "bill", "books"] as const;
export type AuditModule = (typeof AUDIT_MODULES)[number];
export const AUDIT_MODULE_LABELS: Record<AuditModule, string> = {
  order: "Orders",
  payment: "Payments",
  product: "Sweets",
  box: "Boxes",
  customer: "Customers",
  offer: "Offers",
  staff: "Staff",
  settings: "Settings",
  reply: "Replies",
  account: "Sign-ins",
  export: "Exports",
  material: "Materials",
  supplier: "Suppliers",
  purchase: "Purchases",
  bom: "BOMs",
  production: "Production",
  stock: "Stock",
  bill: "Counter bills",
  books: "Accounts",
};

export const CATEGORIES = ["katli", "nougat", "fudge", "crackle", "chocolate", "ganache", "traditional", "classic", "coffee", "mocktail", "sharbat", "mix", "gifting", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  katli: "Katli",
  nougat: "Nougat",
  fudge: "Fudge",
  crackle: "Crackle (marzipan)",
  chocolate: "Truffle",
  ganache: "Ganache",
  traditional: "Traditional",
  classic: "Classic",
  coffee: "Coffee",
  mocktail: "Mocktail mixer",
  sharbat: "Sharbat",
  mix: "Drink mix & breakfast",
  gifting: "Combos & gifting",
  other: "Other",
};

/** Only these go into mixed and special boxes. */
export const SWEET_CATEGORIES: readonly Category[] = ["katli", "nougat", "fudge", "crackle", "chocolate", "ganache", "traditional", "classic"];

export const WEIGHT_PACKS = [250, 300, 500, 1000] as const;
/** The brief's mixing rules are written for these. */
export const MIXED_PACKS = [250, 500, 1000] as const;
/** An item sold by the piece (bottle, combo, hamper): it has no pack weight. */
export const EACH = 0;
export const PACK_SIZES = [EACH, ...WEIGHT_PACKS] as const;
export type PackGrams = (typeof PACK_SIZES)[number];

export const CHECK_ITEMS = [
  { key: "customer", label: "Customer name and phone" },
  { key: "items", label: "Sweets and varieties" },
  { key: "quantities", label: "Box count and pieces" },
  { key: "packaging", label: "Packaging, sleeves, bags, stickers" },
  { key: "condition", label: "Condition of the sweets and boxes" },
  { key: "instructions", label: "Special instructions" },
] as const;
export type CheckKey = (typeof CHECK_ITEMS)[number]["key"];

/** Realtime topics. Events carry no data: a screen that cares simply re-reads through the API. */
export const TOPICS = ["orders", "catalogue", "inbox", "settings", "users", "stock", "purchases", "production", "accounts"] as const;
export type Topic = (typeof TOPICS)[number];
