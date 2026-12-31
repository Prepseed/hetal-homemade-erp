import { EXPORT_KINDS, type ExportKind, type Permission } from "@hetal/core";
import { can } from "@/server/auth/sessions";
import { db } from "@/server/db/client";
import { forbidden, notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { audit } from "@/server/services/audit";
import { buildExport } from "@/server/services/exports";

const PERMISSION: Record<ExportKind, Permission> = {
  sales: "reports",
  orders: "reports",
  items: "reports",
  payments: "reports",
  invoices: "reports",
  customers: "customers",
  production: "orders.view",
  collections: "billing",
  dues: "billing",
  discounts: "discounts",
  audit: "audit",
  purchases: "reports",
  stock: "reports",
  batches: "reports",
  gst: "reports",
  advance: "reports",
  packs: "reports",
  monthly: "reports",
  platforms: "reports",
  // The same people who see the two lists.
  creditnotes: "billing",
  debitnotes: "purchase",
  daybook: "accounts",
  statement: "accounts",
  trialbalance: "accounts",
  profitloss: "accounts",
  balancesheet: "accounts",
  partydues: "accounts",
};

/** What each workbook is called in the audit trail. */
const NAME: Record<ExportKind, string> = {
  sales: "Sales summary",
  orders: "Orders",
  items: "Order items",
  payments: "Payments",
  invoices: "GST invoice register",
  customers: "Customer list",
  production: "Production sheet",
  collections: "Collections",
  dues: "Payments due",
  discounts: "Discounts",
  audit: "Audit trail",
  purchases: "Purchases",
  stock: "Stock",
  batches: "Production batches",
  gst: "GST return sheets",
  advance: "Advance and pending",
  packs: "Pack sizes",
  monthly: "Sales and purchases by month",
  platforms: "Swiggy and Zomato sales",
  creditnotes: "Credit notes",
  debitnotes: "Debit notes",
  daybook: "Day book",
  statement: "Ledger statement",
  trialbalance: "Trial balance",
  profitloss: "Profit and loss",
  balancesheet: "Balance sheet",
  partydues: "Receivable and payable",
};

// The permission depends on the kind, so it is checked here rather than by route().
export const GET = route(async ({ params, query, user }) => {
  const kind = EXPORT_KINDS.find((k) => k === params.kind);
  if (!kind) throw notFound("That export");
  if (!can(user, PERMISSION[kind])) throw forbidden();
  const file = await buildExport(kind, query);
  // Data leaving the system is recorded like a change to it: who took which file.
  await audit(
    db(),
    { name: user.name, id: user.id },
    {
      module: "export",
      label: NAME[kind],
      action: "Downloaded",
      changes: [
        { field: "File", from: "", to: file.fileName },
        { field: "Rows", from: "", to: String(file.rows) },
      ],
    },
  );
  return file;
});
