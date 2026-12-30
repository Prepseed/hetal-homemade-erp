import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { removeOrderFile } from "@/server/services/orderFiles";
import { staff } from "@/server/services/orders";

export const DELETE = route(
  async ({ params, user }) => {
    const orderId = resolveId(params.id ?? "");
    const fileId = resolveId(params.fileId ?? "");
    if (!orderId || !fileId) throw notFound("That file");
    return removeOrderFile(orderId, fileId, { id: user.id, name: staff(user).name });
  },
  { permission: "orders.write" },
);
