import { booksSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { saveBooks } from "@/server/services/accounts";
import { getSetup } from "@/server/services/accountsReports";

export const GET = route(async () => getSetup(), { permission: "accounts" });

export const POST = route<z.output<typeof booksSchema>>(
  async ({ body, user }) => {
    await saveBooks(body, user);
    return getSetup();
  },
  { permission: "accounts", body: booksSchema },
);
