import { route } from "@/server/http/route";
import { quickBooks } from "@/server/services/accountsEntries";

/** What the everyday actions are filled in from. */
export const GET = route(() => quickBooks(), { permission: "accounts" });
