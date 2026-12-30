import { runMadeSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { madeNow } from "@/server/services/production";

export const POST = route<z.output<typeof runMadeSchema>>(async ({ body, user }) => madeNow(body, user), { permission: "production", body: runMadeSchema });
