import { route } from "@/server/http/route";
import { moneyReport, parseRange } from "@/server/services/reports";

export const GET = route(async ({ query }) => moneyReport(parseRange(query)), { permission: "reports" });
