import { voucherSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { createVoucher, listVouchers } from "@/server/services/accounts";
import { booksRange } from "@/server/services/accountsReports";

export const GET = route(
  async ({ query }) => {
    const { from, to } = booksRange(query);
    return listVouchers(from, to);
  },
  { permission: "accounts" },
);

export const POST = route<z.output<typeof voucherSchema>>(async ({ body, user }) => createVoucher(body, user), { permission: "accounts", body: voucherSchema });
