import { offerSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getOffer, updateOffer } from "@/server/services/offers";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That offer");
  return id;
};

export const GET = route(async ({ params }) => getOffer(idOf(params.id)), { permission: "discounts" });

export const PATCH = route<z.output<typeof offerSchema>>(async ({ params, body, user }) => updateOffer(idOf(params.id), body, user), { permission: "discounts", body: offerSchema });
