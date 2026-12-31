import { purchaseReturnSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { createPurchaseReturn, purchaseReturnable } from "@/server/services/returns";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That purchase");
  return id;
};

export const GET = route(async ({ params }) => purchaseReturnable(idOf(params.id)), { permission: "purchase" });

export const POST = route<z.output<typeof purchaseReturnSchema>>(async ({ params, body, user }) => createPurchaseReturn(idOf(params.id), body, user), {
  permission: "purchase",
  body: purchaseReturnSchema,
});
