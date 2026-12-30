import { complianceActionSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { actOnCompliance, orderCompliance } from "@/server/services/compliance";

const orderId = (value = "") => {
  const id = resolveId(value);
  if (!id) throw notFound("That order");
  return id;
};

/** The order's invoices and where each stands with the e-invoice and e-way bill portals. */
export const GET = route(async ({ params }) => orderCompliance(orderId(params.id)), { permission: "orders.view" });

export const POST = route<z.output<typeof complianceActionSchema>>(async ({ params, body, user }) => actOnCompliance(orderId(params.id), body, user), { permission: "billing", body: complianceActionSchema });
