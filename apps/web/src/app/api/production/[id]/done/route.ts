import { runDoneSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { completeRun } from "@/server/services/production";

export const POST = route<z.output<typeof runDoneSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That batch");
    return completeRun(id, body, user);
  },
  { permission: "production", body: runDoneSchema },
);
