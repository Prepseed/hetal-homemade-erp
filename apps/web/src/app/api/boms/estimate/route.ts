import { estimateSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { estimate } from "@/server/services/boms";

/** A question, not a change: it is a POST only because the list of items does not fit an address. */
export const POST = route<z.output<typeof estimateSchema>>(async ({ body }) => estimate(body), { permission: "production", body: estimateSchema });
