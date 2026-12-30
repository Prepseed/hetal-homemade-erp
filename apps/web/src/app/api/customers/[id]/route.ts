import { customerSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getCustomer, updateCustomer } from "@/server/services/customers";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That customer");
  return id;
};

export const GET = route(async ({ params }) => getCustomer(idOf(params.id)), { permission: "customers" });

export const PATCH = route<z.output<typeof customerSchema>>(async ({ params, body, user }) => updateCustomer(idOf(params.id), body, user), { permission: "customers", body: customerSchema });
