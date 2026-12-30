import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { discardDraft } from "@/server/services/pos";

export const DELETE = route(
  async ({ params, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That bill");
    return discardDraft(id, user);
  },
  { permission: "pos" },
);
