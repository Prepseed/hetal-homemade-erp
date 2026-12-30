import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { productionReport } from "@/server/services/reportsStock";

export const GET = route(async ({ query }) => productionReport(parseRange(query)), { permission: "reports" });
