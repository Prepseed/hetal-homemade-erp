import { replySchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { listReplies, saveReply } from "@/server/services/whatsapp";

export const GET = route(async () => listReplies(), { permission: "whatsapp" });

export const POST = route<z.output<typeof replySchema>>(async ({ body }) => saveReply(body), { permission: "whatsapp", body: replySchema });
