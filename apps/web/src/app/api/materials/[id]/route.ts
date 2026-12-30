import { materialSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { updateMaterial } from "@/server/services/materials";

export const PATCH = route<z.output<typeof materialSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That material");
    return updateMaterial(id, body, user);
  },
  { permission: "stock", body: materialSchema },
);
