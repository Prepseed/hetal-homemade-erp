import { supplierSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getSupplier, saveSupplier } from "@/server/services/purchasingSuppliers";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That supplier");
  return id;
};

export const GET = route(async ({ params }) => getSupplier(idOf(params.id)), { permission: "purchase" });

export const PATCH = route<z.output<typeof supplierSchema>>(async ({ params, body, user }) => saveSupplier(body, user, idOf(params.id)), { permission: "purchase", body: supplierSchema });
