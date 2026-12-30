import { orderActionSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { actOnOrder, staff } from "@/server/services/orders";

/** Each action checks its own permission in the service. */
export const POST = route<z.output<typeof orderActionSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That order");
    return actOnOrder(id, body, staff(user));
  },
  { permission: "orders.view", body: orderActionSchema },
);
