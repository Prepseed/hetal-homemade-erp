import { ledgerSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { saveLedger } from "@/server/services/accounts";

export const POST = route<z.output<typeof ledgerSchema>>(async ({ body, user }) => saveLedger(null, body, user), { permission: "accounts", body: ledgerSchema });
