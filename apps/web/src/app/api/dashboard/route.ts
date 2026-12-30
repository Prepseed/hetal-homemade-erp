import { route } from "@/server/http/route";
import { dashboard } from "@/server/services/dashboard";

export const GET = route(async () => dashboard(), { permission: "orders.view" });
