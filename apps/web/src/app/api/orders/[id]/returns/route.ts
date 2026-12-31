import { salesReturnSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { createSalesReturn, salesReturnable } from "@/server/services/returns";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That order");
  return id;
};

export const GET = route(async ({ params }) => salesReturnable(idOf(params.id)), { permission: "orders.view" });

// Who may take goods back depends on where the bill was made, so the service decides between billing and the counter.
export const POST = route<z.output<typeof salesReturnSchema>>(async ({ params, body, user }) => createSalesReturn(idOf(params.id), body, user), {
  permission: "orders.view",
  body: salesReturnSchema,
});
