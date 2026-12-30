import { openingStockSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { enterOpeningStock } from "@/server/services/stockBook";

/** The whole opening-stock sheet in one go. */
export const POST = route<z.output<typeof openingStockSchema>>(async ({ body, user }) => enterOpeningStock(body, user), { permission: "stock", body: openingStockSchema });
