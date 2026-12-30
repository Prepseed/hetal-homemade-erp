import { todayIso } from "@hetal/core";
import { route } from "@/server/http/route";
import { listDeliveries } from "@/server/services/deliveries";
import { parseRange } from "@/server/services/reports";

/** `?from&to&mine=1`, by required date; today when no period is given. */
export const GET = route(
  async ({ query, user }) => {
    const from = query.from || todayIso();
    const mine = query.mine === "1" || query.mine === "true";
    return listDeliveries(parseRange({ from, to: query.to || from }), mine ? user.id : undefined);
  },
  { permission: "delivery" },
);
