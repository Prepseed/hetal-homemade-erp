import { route } from "@/server/http/route";
import { searchAccounts } from "@/server/services/accounts";

/** Accounts to choose from: ledgers, and with something typed, customers and suppliers too. */
export const GET = route(async ({ query }) => searchAccounts(query.search ?? "", query.money === "1"), { permission: "accounts" });
