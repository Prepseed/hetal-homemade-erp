import { voucherCancelSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { cancelVoucher, getVoucher } from "@/server/services/accounts";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That voucher");
  return id;
};

export const GET = route(async ({ params }) => getVoucher(idOf(params.id)), { permission: "accounts" });

/** A voucher is cancelled, never deleted. */
export const POST = route<z.output<typeof voucherCancelSchema>>(async ({ params, body, user }) => cancelVoucher(idOf(params.id), body.reason, user), { permission: "accounts", body: voucherCancelSchema });
