import { route } from "@/server/http/route";
import { listPromises } from "@/server/services/promises";

export const GET = route(async ({ query, user }) => listPromises(query, user), { permission: "orders.view" });
