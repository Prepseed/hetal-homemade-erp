import { STOCK_KINDS, type StockKind } from "@hetal/core";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { stockLedger } from "@/server/services/stockBook";

export const GET = route(
  async ({ query }) => {
    const kind = STOCK_KINDS.find((k) => k === query.kind) as StockKind | undefined;
    const id = resolveId(query.ref ?? "");
    if (!kind || !id) throw notFound("That item");
    return stockLedger(kind, id);
  },
  { permission: "stock" },
);
