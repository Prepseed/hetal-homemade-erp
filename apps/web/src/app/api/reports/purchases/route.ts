import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { purchaseReport } from "@/server/services/reportsStock";

export const GET = route(async ({ query }) => purchaseReport(parseRange(query)), { permission: "reports" });
