import { route } from "@/server/http/route";
import { parseRange, salesReport } from "@/server/services/reports";

export const GET = route(async ({ query }) => salesReport(parseRange(query)), { permission: "reports" });
