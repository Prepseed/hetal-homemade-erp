import { route } from "@/server/http/route";
import { getCatalogue } from "@/server/services/catalogue";

export const GET = route(async () => getCatalogue(), { permission: "orders.view" });
