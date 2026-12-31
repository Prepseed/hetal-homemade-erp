import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { platformReport } from "@/server/services/reportsPlatforms";

export const GET = route(async ({ query }) => platformReport(parseRange(query)), { permission: "reports" });
