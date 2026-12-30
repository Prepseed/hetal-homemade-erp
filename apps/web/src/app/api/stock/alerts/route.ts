import { route } from "@/server/http/route";
import { stockAlerts } from "@/server/services/stockAlerts";

export const GET = route(async () => stockAlerts(), { permission: "orders.view" });
