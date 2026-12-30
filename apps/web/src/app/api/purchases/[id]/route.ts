import { purchaseSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getPurchase, updatePurchase } from "@/server/services/purchasing";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That purchase");
  return id;
};

export const GET = route(async ({ params }) => getPurchase(idOf(params.id)), { permission: "purchase" });

export const PATCH = route<z.output<typeof purchaseSchema>>(async ({ params, body, user }) => updatePurchase(idOf(params.id), body, user), { permission: "purchase", body: purchaseSchema });
