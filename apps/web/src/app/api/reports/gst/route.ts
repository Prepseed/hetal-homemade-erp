import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { gstReport } from "@/server/services/reportsStock";

export const GET = route(async ({ query }) => gstReport(parseRange(query)), { permission: "reports" });
