import { route } from "@/server/http/route";
import { availability } from "@/server/services/availability";

export const GET = route(async () => availability(), { permission: "orders.view" });
