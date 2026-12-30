import { customerCreateSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { createCustomer, searchCustomers } from "@/server/services/customers";

export const GET = route(async ({ query }) => searchCustomers((query.search ?? "").trim()), { permission: "customers" });

export const POST = route<z.output<typeof customerCreateSchema>>(async ({ body, user }) => createCustomer(body, user), { permission: "customers", body: customerCreateSchema });
