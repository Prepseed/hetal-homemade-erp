import { route } from "@/server/http/route";
import { finishedStock } from "@/server/services/stockBook";

export const GET = route(async () => finishedStock(), { permission: "stock" });
