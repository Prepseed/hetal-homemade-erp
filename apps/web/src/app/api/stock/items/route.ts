import { route } from "@/server/http/route";
import { stockItems } from "@/server/services/stock";

export const GET = route(async () => stockItems(), { permission: "stock" });
