import { productSchema, type Product } from "@hetal/core";
import { route } from "@/server/http/route";
import { saveProduct } from "@/server/services/catalogue";
import { stockChanged } from "@/server/services/stockAlerts";

export const POST = route<Omit<Product, "id">>(
  async ({ body, user }) => {
    const saved = await saveProduct(body, user);
    // Its low-stock level is part of what is running low.
    stockChanged();
    return saved;
  },
  { permission: "catalogue", body: productSchema },
);
