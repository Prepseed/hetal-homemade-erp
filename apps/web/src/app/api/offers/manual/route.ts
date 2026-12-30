import { route } from "@/server/http/route";
import { manualDiscounts } from "@/server/services/offers";
import { parseRange } from "@/server/services/reports";

export const GET = route(async ({ query }) => manualDiscounts(parseRange(query)), { permission: "discounts" });
