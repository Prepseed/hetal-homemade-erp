/**
 * Shapes shared by purchasing, stock, BOMs, production and billing: what is stored inside a record, and what every one
 * of those screens needs to know about an item.
 */
import type { InvoiceType, StockKind } from "./constants";
import type { UnitKind } from "./units";

/** Anything that is kept in stock: a material, or an item of the catalogue. */
export interface ItemKey {
  kind: StockKind;
  itemId: string;
}

/** For pickers and tables: what an item is called, how it is measured and how much there is. */
export interface StockItem extends ItemKey {
  /** The shop's short code; "" or missing when it has none. */
  code?: string;
  name: string;
  unit: UnitKind;
  /** "Raw material", "Packaging" or the catalogue category's name. */
  group: string;
  /** Base units. Negative when more was used than had been entered. */
  onHandQty: number;
  /** Base units; null when no low-stock level is set. */
  minQty: number | null;
  /** The price of one display unit in the oldest stock still there, else the last one paid. */
  ratePaise: number;
  isActive: boolean;
}

export interface PurchaseLine extends ItemKey {
  id: string;
  name: string;
  unit: UnitKind;
  /** Base units ordered. */
  qty: number;
  /** Per display unit (kg, litre, piece), before GST. */
  ratePaise: number;
  gstRate: number;
  /** qty × rate, before GST. */
  amountPaise: number;
  /** Base units received so far. */
  receivedQty: number;
  /** What the line said before each delivery, by the batch that delivery made, so a wrong receipt can be taken back. */
  before?: Record<string, { qty: number; ratePaise: number }>;
  /** What had been ordered, kept when the order is closed short. */
  orderedQty?: number;
}

export interface BomLine extends ItemKey {
  id: string;
  /** Base units used for one batch (a recipe) or one box (packing). */
  qty: number;
}

/** A cost of a batch that is not an item: labour, gas, electricity. */
export interface OtherCost {
  label: string;
  amountPaise: number;
}

export interface RunInput extends ItemKey {
  name: string;
  unit: UnitKind;
  plannedQty: number;
  /** What actually went in; null until the batch is made. */
  usedQty: number | null;
  /** Its cost, oldest stock first. */
  costPaise: number;
}

/** Who a bill is made out to. */
export interface InvoiceBuyer {
  type: InvoiceType;
  name: string;
  /** Business buyers only. */
  company: string;
  gstin: string;
  address: string;
  /** GST state code of the place of supply. */
  stateCode: string;
}

/** An order that stock is set aside for. */
export interface BlockedFor {
  orderRef: string;
  orderNo: string;
  customerName: string;
  requiredDate: string;
  qty: number;
}

/**
 * One catalogue item's finished stock against what is owed (`GET /api/stock/availability`). Stock is set aside for
 * confirmed orders from the day they are due until they are handed over; the rest is free to sell to anyone.
 */
export interface AvailabilityRow {
  productId: string;
  code?: string;
  name: string;
  /** The category's name. */
  group: string;
  unit: UnitKind;
  onHandQty: number;
  /** Set aside for orders due today or earlier. */
  blockedQty: number;
  /** On hand less what is set aside; never below zero. */
  freeQty: number;
  /** What has to be made today: set aside, but not in stock. */
  toMakeQty: number;
  /** Confirmed orders due in the next seven days, after today. */
  upcomingQty: number;
  /** Orders in those days, or due today, that are not yet confirmed. */
  unconfirmedQty: number;
  days: { date: string; qty: number }[];
  blockedFor: BlockedFor[];
  minQty: number | null;
  /** Free stock is below the low-stock level. */
  low: boolean;
  isActive: boolean;
}

/** An item below its low-stock level, or owing. */
export interface StockAlert extends ItemKey {
  name: string;
  unit: UnitKind;
  /** "Raw material", "Packaging" or the catalogue category. */
  group: string;
  /** What is there: for finished goods, what is free to sell. */
  haveQty: number;
  minQty: number;
  /** A sensible quantity to buy or make. */
  suggestQty: number;
}

/** `GET /api/stock/alerts` */
export interface StockAlerts {
  /** Raw materials and packaging to buy. */
  materials: StockAlert[];
  /** Finished goods to make (or buy in). */
  finished: StockAlert[];
  /** Orders due today that stock does not cover. */
  toMake: { productId: string; name: string; unit: UnitKind; qty: number }[];
  /** Batches that expire within three days, or already have. */
  expiring: (ItemKey & { name: string; unit: UnitKind; qty: number; expiresOn: string })[];
}
