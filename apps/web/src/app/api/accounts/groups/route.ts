import { accountGroupSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { createGroup } from "@/server/services/accounts";

export const POST = route<z.output<typeof accountGroupSchema>>(async ({ body, user }) => createGroup(body, user), { permission: "accounts", body: accountGroupSchema });
