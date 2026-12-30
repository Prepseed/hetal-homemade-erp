import { route } from "@/server/http/route";
import { findByPhone } from "@/server/services/customers";

export const GET = route(async ({ query }) => findByPhone(query.phone ?? ""), { permission: "orders.write" });
