import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { stockReport } from "@/server/services/reportsStock";

export const GET = route(async ({ query }) => stockReport(parseRange(query)), { permission: "reports" });
