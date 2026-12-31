import { openingsSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { saveOpenings } from "@/server/services/accounts";

export const POST = route<z.output<typeof openingsSchema>>(async ({ body, user }) => saveOpenings(body, user), { permission: "accounts", body: openingsSchema });
