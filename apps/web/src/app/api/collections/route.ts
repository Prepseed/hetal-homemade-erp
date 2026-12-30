import { todayIso } from "@hetal/core";
import { route } from "@/server/http/route";
import { collections } from "@/server/services/collections";
import { parseRange } from "@/server/services/reports";

/** `?from&to`: payment dates, today when no period is given. */
export const GET = route(
  async ({ query }) => {
    const from = query.from || todayIso();
    return collections(parseRange({ from, to: query.to || from }));
  },
  { permission: "billing" },
);
