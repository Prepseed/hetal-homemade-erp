import { stockLevelsSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { setStockLevels } from "@/server/services/stockBook";

export const PATCH = route<z.output<typeof stockLevelsSchema>>(async ({ body, user }) => setStockLevels(body.levels, user), { permission: "stock", body: stockLevelsSchema });
