import { route } from "@/server/http/route";
import { parseRange } from "@/server/services/reports";
import { listSalesReturns } from "@/server/services/returns";

export const GET = route(
  async ({ query }) => {
    const { from, to } = parseRange(query);
    return listSalesReturns(from, to);
  },
  { permission: "billing" },
);
