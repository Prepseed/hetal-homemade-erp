import { posCustomerSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { addCustomer, findCustomers } from "@/server/services/pos";

export const GET = route(async ({ query }) => findCustomers(query.search ?? ""), { permission: "pos" });

export const POST = route<z.output<typeof posCustomerSchema>>(async ({ body, user }) => addCustomer(body, user), { permission: "pos", body: posCustomerSchema });
