import { stockEntrySchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { enterStock } from "@/server/services/stockBook";

export const POST = route<z.output<typeof stockEntrySchema>>(async ({ body, user }) => enterStock(body, user), { permission: "stock", body: stockEntrySchema });
