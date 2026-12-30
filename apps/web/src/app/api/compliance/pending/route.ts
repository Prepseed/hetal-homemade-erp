import { route } from "@/server/http/route";
import { portalQueue } from "@/server/services/compliance";
import { parseRange } from "@/server/services/reports";

export const GET = route(async ({ query }) => portalQueue(parseRange(query)), { permission: "billing" });
