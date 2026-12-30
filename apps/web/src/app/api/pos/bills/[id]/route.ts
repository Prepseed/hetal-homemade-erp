import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { billInvoice } from "@/server/services/pos";

export const GET = route(
  async ({ params }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That bill");
    return billInvoice(id);
  },
  { permission: "pos" },
);
