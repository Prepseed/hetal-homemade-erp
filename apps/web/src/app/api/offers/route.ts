import { offerSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { createOffer, listOffers } from "@/server/services/offers";

export const GET = route(async () => listOffers(), { permission: "discounts" });

export const POST = route<z.output<typeof offerSchema>>(async ({ body, user }) => createOffer(body, user), { permission: "discounts", body: offerSchema });
