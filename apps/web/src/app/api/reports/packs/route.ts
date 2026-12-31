import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { packReport } from "@/server/services/reportsSales";

export const GET = route(async ({ query }) => packReport(parseRange(query)), { permission: "reports" });
