import { replySchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { saveReply } from "@/server/services/whatsapp";

export const PATCH = route<z.output<typeof replySchema>>(
  async ({ params, body }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That reply");
    return saveReply(body, id);
  },
  { permission: "whatsapp", body: replySchema },
);
