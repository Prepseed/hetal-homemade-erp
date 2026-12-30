import { uploadSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { uploadPhoto } from "@/server/services/files";

export const POST = route<z.output<typeof uploadSchema>>(async ({ body }) => uploadPhoto(body.contentType, body.base64), {
  permission: "whatsapp",
  body: uploadSchema,
  maxBytes: 9_000_000,
});
