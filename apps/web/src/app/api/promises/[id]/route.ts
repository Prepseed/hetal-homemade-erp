import { promiseUpdateSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { updatePromise } from "@/server/services/promises";

/** The service lets through the person reminded, or anyone with `billing`. */
export const PATCH = route<z.output<typeof promiseUpdateSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That commitment");
    return updatePromise(id, body, user);
  },
  { permission: "orders.view", body: promiseUpdateSchema },
);
