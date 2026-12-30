import { phoneSchema } from "@hetal/core";
import { z } from "zod";
import { route } from "@/server/http/route";
import { createOrderLink } from "@/server/services/whatsapp";

export const POST = route<{ phone: string; name: string }>(async ({ body }) => ({ url: await createOrderLink(body.phone, body.name) }), {
  permission: "whatsapp",
  body: z.object({ phone: phoneSchema, name: z.string().trim().max(120).default("") }),
});
