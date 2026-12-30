import { runUndoSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { undoRun } from "@/server/services/production";

export const POST = route<z.output<typeof runUndoSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That batch");
    return undoRun(id, body, user);
  },
  { permission: "production", body: runUndoSchema },
);
