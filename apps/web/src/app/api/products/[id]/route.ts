import { productSchema, type Product } from "@hetal/core";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { saveProduct } from "@/server/services/catalogue";
import { itemDetail } from "@/server/services/insights";
import { stockChanged } from "@/server/services/stockAlerts";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That sweet");
  return id;
};

export const GET = route(async ({ params }) => itemDetail("product", idOf(params.id)), { permission: "catalogue" });

export const PATCH = route<Omit<Product, "id">>(
  async ({ params, body, user }) => {
    const saved = await saveProduct(body, user, idOf(params.id));
    // Its low-stock level is part of what is running low.
    stockChanged();
    return saved;
  },
  { permission: "catalogue", body: productSchema },
);
