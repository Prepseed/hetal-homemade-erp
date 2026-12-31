import { route } from "@/server/http/route";
import { monthlyReport, parseFinancialYear } from "@/server/services/reportsSales";

export const GET = route(async ({ query }) => monthlyReport(parseFinancialYear(query)), { permission: "reports" });
