import { portalFilesSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { portalFile } from "@/server/services/compliance";

/** A POST: making a file is noted against each invoice in it. */
export const POST = route<z.output<typeof portalFilesSchema>>(async ({ body, user }) => portalFile(body.kind, body.invoiceIds, user), { permission: "billing", body: portalFilesSchema });
