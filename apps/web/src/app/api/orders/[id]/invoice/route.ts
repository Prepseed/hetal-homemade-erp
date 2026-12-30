import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getInvoice } from "@/server/services/invoicing";

export const GET = route(
  async ({ params }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That order");
    return getInvoice(id);
  },
  { permission: "orders.view" },
);
