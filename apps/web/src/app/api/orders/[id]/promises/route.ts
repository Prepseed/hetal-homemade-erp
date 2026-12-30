import { promiseSchema } from "@hetal/core";
import type { z } from "zod";
import { can } from "@/server/auth/sessions";
import { resolveId } from "@/server/crypto/idParam";
import { forbidden, notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getOrder } from "@/server/services/orders";
import { createPromise } from "@/server/services/promises";

export const POST = route<z.output<typeof promiseSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That order");
    // Either of the two: the people who book orders, and the people who collect for them.
    if (!can(user, "orders.write") && !can(user, "billing")) throw forbidden();
    await createPromise(id, body, user);
    return getOrder(id);
  },
  { permission: "orders.view", body: promiseSchema },
);
