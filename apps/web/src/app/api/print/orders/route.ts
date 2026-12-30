import { isoDate } from "@hetal/core";
import { route } from "@/server/http/route";
import { getOrdersForDate } from "@/server/services/orders";

export const GET = route(async ({ query }) => getOrdersForDate(isoDate.parse(query.date)), { permission: "orders.view" });
