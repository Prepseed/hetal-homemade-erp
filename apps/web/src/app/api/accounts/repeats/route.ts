import { repeatSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { saveRepeat } from "@/server/services/accountsEntries";

/** Sets up an expense that books itself every month. */
export const POST = route<z.output<typeof repeatSchema>>(({ body, user }) => saveRepeat(null, body, user), { permission: "accounts", body: repeatSchema });
