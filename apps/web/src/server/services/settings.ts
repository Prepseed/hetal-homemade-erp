import { GST_STATES, type Settings } from "@hetal/core";
import { eq } from "drizzle-orm";
import { db, type Executor } from "../db/client";
import { settings } from "../db/schema";
import { changed } from "../realtime";
import { audit, diff, showMoney, showYesNo, type By, type FieldSpec } from "./audit";

export const DEFAULT_SETTINGS: Settings = {
  businessName: "Hetal's Homemade Pvt. Ltd.",
  address: "2 Vrundavan Apartment, Panchvati First Lane, Opp. Central Mall, Ambawadi, Ahmedabad 380006",
  phone: "079-26441252",
  email: "connect@hetalshomemade.com",
  gstin: "",
  gstRatePercent: 5,
  deliveryFeePaise: 8000,
  mixed250MoreThanBoxes: 20,
  lateOrderDays: 1,
  invoicePrefix: "HH",
  businessHours: "",
  checkerName: "Sant Lal",
  stateCode: "24",
  defaultHsn: "210690",
  invoiceTerms: "",
  stockCostIncludesTax: false,
  swiggyCommissionPct: 28,
  zomatoCommissionPct: 28,
  packSizes: [125, 150, 175, 250, 350, 400, 500, 750, 1000],
  city: "",
  pincode: "",
  einvoiceEnabled: false,
  ewayThresholdPaise: 50_000_00,
};

const FIELDS: Record<keyof Settings, FieldSpec> = {
  businessName: { label: "Business name" },
  address: { label: "Address" },
  phone: { label: "Phone" },
  email: { label: "E-mail" },
  gstin: { label: "GSTIN" },
  gstRatePercent: { label: "GST rate (%)" },
  deliveryFeePaise: { label: "Delivery charge", show: showMoney },
  mixed250MoreThanBoxes: { label: "Mixed 250 g boxes need more than" },
  lateOrderDays: { label: "Late order within (days)" },
  invoicePrefix: { label: "Invoice prefix" },
  businessHours: { label: "Business hours" },
  checkerName: { label: "Final checker" },
  stateCode: { label: "State", show: (value) => GST_STATES[String(value)] ?? String(value ?? "") },
  defaultHsn: { label: "Usual HSN code" },
  invoiceTerms: { label: "Invoice terms" },
  stockCostIncludesTax: { label: "Stock cost includes GST", show: showYesNo },
  swiggyCommissionPct: { label: "Swiggy commission (%)" },
  zomatoCommissionPct: { label: "Zomato commission (%)" },
  packSizes: { label: "Usual pack sizes (g)", show: (value) => ((value as number[] | undefined) ?? []).join(", ") },
  city: { label: "City" },
  pincode: { label: "Pincode" },
  einvoiceEnabled: { label: "E-invoicing", show: showYesNo },
  ewayThresholdPaise: { label: "E-way bill above", show: showMoney },
};

export async function getSettings(executor: Executor = db()): Promise<Settings> {
  const [row] = await executor.select().from(settings).where(eq(settings.id, 1));
  return { ...DEFAULT_SETTINGS, ...row?.data };
}

export async function saveSettings(input: Partial<Settings>, by: By): Promise<Settings> {
  const saved = await db().transaction(async (tx) => {
    const before = await getSettings(tx);
    // A form need not send every setting: what it leaves out stays as it is.
    const next: Settings = { ...before, ...input };
    next.packSizes = [...new Set(next.packSizes)].sort((a, b) => a - b);
    await tx.insert(settings).values({ id: 1, data: next }).onConflictDoUpdate({ target: settings.id, set: { data: next } });
    const changes = diff(before, next, FIELDS);
    if (changes.length) await audit(tx, by, { module: "settings", label: "Settings", action: "Details changed", changes });
    return next;
  });
  changed("settings");
  // The quick choices travel with the catalogue.
  if (input.packSizes) changed("catalogue");
  return saved;
}
