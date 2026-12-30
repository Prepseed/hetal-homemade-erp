import { route } from "@/server/http/route";
import { listPeople } from "@/server/services/people";

export const GET = route(async () => listPeople(), { permission: "orders.view" });
