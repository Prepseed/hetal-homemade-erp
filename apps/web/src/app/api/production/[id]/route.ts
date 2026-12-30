import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getRun } from "@/server/services/production";

export const GET = route(
  async ({ params }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That batch");
    return getRun(id);
  },
  { permission: "production" },
);
