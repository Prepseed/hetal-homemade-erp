import { route } from "@/server/http/route";
import { gstFor } from "@/server/services/accountsEntries";

/** `?period=YYYY-MM`: what is due up to the end of that month. */
export const GET = route(({ query }) => gstFor(query.period ?? ""), { permission: "accounts" });
