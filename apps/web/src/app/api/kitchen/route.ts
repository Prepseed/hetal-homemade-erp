import { isoDate } from "@hetal/core";
import { z } from "zod";
import { route } from "@/server/http/route";
import { markSheetPrinted, productionSheet } from "@/server/services/kitchen";

export const GET = route(async ({ query }) => productionSheet(isoDate.parse(query.date)), { permission: "orders.view" });

/** Records that the sheet was printed, so a later change is flagged. */
export const POST = route<{ date: string }>(
  async ({ body, user }) => {
    await markSheetPrinted(body.date, user.name);
    return productionSheet(body.date);
  },
  { permission: "orders.view", body: z.object({ date: isoDate }) },
);
