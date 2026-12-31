import { route } from "@/server/http/route";
import { givenAway } from "@/server/services/givenAway";
import { parseRange } from "@/server/services/reports";

export const GET = route(async ({ query }) => givenAway(parseRange(query)), { permission: "discounts" });
