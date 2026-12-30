import { incomingMessageSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { handleIncoming } from "@/server/services/whatsapp";

/** What a customer would get back for a message. Nothing is sent or stored. */
export const POST = route<z.output<typeof incomingMessageSchema>>(async ({ body }) => handleIncoming(body, false), {
  permission: "whatsapp",
  body: incomingMessageSchema,
});
