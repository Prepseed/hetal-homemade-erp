import { purchaseSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { createPurchase, listPurchases } from "@/server/services/purchasing";

export const GET = route(async ({ query }) => listPurchases(query), { permission: "purchase" });

export const POST = route<z.output<typeof purchaseSchema>>(async ({ body, user }) => createPurchase(body, user), { permission: "purchase", body: purchaseSchema });
