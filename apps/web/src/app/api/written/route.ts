import { INK_MAX_BYTES, writtenSchema, type InkPage } from "@hetal/core";
import { route } from "@/server/http/route";
import { listWaiting, saveWaiting } from "@/server/services/written";

export const GET = route(async () => listWaiting(), { permission: "orders.view" });

export const POST = route<{ pages: InkPage[]; ref?: string }>(async ({ body, user }) => saveWaiting(body, user.name, user.id), {
  permission: "orders.write",
  body: writtenSchema,
  maxBytes: INK_MAX_BYTES,
});
