import { INK_MAX_BYTES, orderCreateSchema, type OrderCreate } from "@hetal/core";
import { route } from "@/server/http/route";
import { createOrder, listOrders, staff } from "@/server/services/orders";

export const GET = route(async ({ query }) => listOrders(query), { permission: "orders.view" });

export const POST = route<OrderCreate>(async ({ body, user }) => createOrder(body, staff(user)), { permission: "orders.write", body: orderCreateSchema, maxBytes: INK_MAX_BYTES });
