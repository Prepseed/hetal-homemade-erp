import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { listPurchaseReturns } from "@/server/services/returns";

export const GET = route(
  async ({ query }) => {
    const { from, to } = parseRange(query);
    return listPurchaseReturns(from, to);
  },
  { permission: "purchase" },
);
