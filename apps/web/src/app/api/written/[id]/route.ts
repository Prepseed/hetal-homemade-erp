import { route } from "@/server/http/route";
import { discardWaiting } from "@/server/services/written";

export const DELETE = route(async ({ params, user }) => discardWaiting(params.id ?? "", user), { permission: "orders.write" });
