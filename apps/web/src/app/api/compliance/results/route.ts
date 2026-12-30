import { portalResultSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { importPortalResult } from "@/server/services/compliance";

/** The signed invoices a portal gives back are long, and the encrypted envelope adds a third again. */
export const POST = route<z.output<typeof portalResultSchema>>(async ({ body, user }) => importPortalResult(body.content, user), { permission: "billing", body: portalResultSchema, maxBytes: 4 * 1024 * 1024 });
