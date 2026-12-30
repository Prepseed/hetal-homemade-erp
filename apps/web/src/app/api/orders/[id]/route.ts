import { orderAmendSchema, type OrderAmend } from "@hetal/core";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { amendOrder, getOrder, staff } from "@/server/services/orders";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That order");
  return id;
};

export const GET = route(async ({ params }) => getOrder(idOf(params.id)), { permission: "orders.view" });

export const PATCH = route<OrderAmend>(async ({ params, body, user }) => amendOrder(idOf(params.id), body, staff(user)), {
  permission: "orders.write",
  body: orderAmendSchema,
});
