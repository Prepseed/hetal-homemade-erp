import { route } from "@/server/http/route";
import { purchaseOptions } from "@/server/services/purchasing";

export const GET = route(async () => purchaseOptions(), { permission: "purchase" });
