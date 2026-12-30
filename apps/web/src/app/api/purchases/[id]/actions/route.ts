import { purchaseActionSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { purchaseAction } from "@/server/services/purchasing";

/** Order, receive, close, cancel and pay: each changes one locked purchase. */
export const POST = route<z.output<typeof purchaseActionSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That purchase");
    return purchaseAction(id, body, user);
  },
  { permission: "purchase", body: purchaseActionSchema },
);
