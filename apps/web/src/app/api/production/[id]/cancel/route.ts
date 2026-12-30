import { runCancelSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { cancelRun } from "@/server/services/production";

export const POST = route<z.output<typeof runCancelSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That batch");
    return cancelRun(id, body.reason, user);
  },
  { permission: "production", body: runCancelSchema },
);
