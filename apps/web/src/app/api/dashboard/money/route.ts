import { route } from "@/server/http/route";
import { salesSnapshot } from "@/server/services/dashboard";
import { parseRange } from "@/server/services/reports";

export const GET = route(async ({ query }) => salesSnapshot(parseRange(query)), { permission: "reports" });
