import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { salesReturnDoc } from "@/server/services/returns";

export const GET = route(
  async ({ params }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That credit note");
    return salesReturnDoc(id);
  },
  { permission: "orders.view" },
);
