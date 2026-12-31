import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { advanceReport, parseBasis } from "@/server/services/reportsSales";

export const GET = route(async ({ query }) => advanceReport(parseRange(query), parseBasis(query)), { permission: "reports" });
