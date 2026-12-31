import { entrySchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { enter } from "@/server/services/accountsEntries";

/** One everyday action: an expense, cash to the bank, a platform's payout, GST paid and the like. */
export const POST = route<z.output<typeof entrySchema>>(({ body, user }) => enter(body, user), { permission: "accounts", body: entrySchema });
