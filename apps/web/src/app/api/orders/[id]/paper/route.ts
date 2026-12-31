import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getOrderPaper } from "@/server/services/invoicing";

/** The figures for a quotation, proforma invoice or delivery challan. Reading only: nothing is numbered or stored. */
export const GET = route(
  async ({ params }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That order");
    return getOrderPaper(id);
  },
  { permission: "orders.view" },
);
