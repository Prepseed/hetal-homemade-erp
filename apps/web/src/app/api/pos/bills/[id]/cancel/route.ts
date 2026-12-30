import { posCancelSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { cancelBill } from "@/server/services/pos";

export const POST = route<z.output<typeof posCancelSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That bill");
    return cancelBill(id, body.reason, user);
  },
  { permission: "pos", body: posCancelSchema },
);
