import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { markHandled } from "@/server/services/whatsapp";

export const PATCH = route(
  async ({ params, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That message");
    await markHandled(id, user.name);
  },
  { permission: "whatsapp" },
);
