import { handInSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { handIn } from "@/server/services/collections";

export const POST = route<z.output<typeof handInSchema>>(async ({ body, user }) => handIn(body.paymentIds, user), { permission: "billing", body: handInSchema });
