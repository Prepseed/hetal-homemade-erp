import { isoDate, posFinaliseSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { finaliseBill, listBills } from "@/server/services/pos";

/** The bills of a day, today unless `?date=` says otherwise. */
export const GET = route(async ({ query }) => listBills(query.date ? isoDate.parse(query.date) : undefined), { permission: "pos" });

export const POST = route<z.output<typeof posFinaliseSchema>>(async ({ body, user }) => finaliseBill(body, user), { permission: "pos", body: posFinaliseSchema });
