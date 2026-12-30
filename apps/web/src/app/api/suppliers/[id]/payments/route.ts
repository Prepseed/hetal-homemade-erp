import { supplierPaymentSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { paySupplier } from "@/server/services/purchasingSuppliers";

export const POST = route<z.output<typeof supplierPaymentSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That supplier");
    return paySupplier(id, body, user);
  },
  { permission: "purchase", body: supplierPaymentSchema },
);
