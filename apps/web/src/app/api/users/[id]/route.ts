import { userSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { saveUser } from "@/server/services/users";

export const PATCH = route<z.output<typeof userSchema>>(
  async ({ params, body, user }) => {
    const id = resolveId(params.id ?? "");
    if (!id) throw notFound("That person");
    return saveUser(body, user, id);
  },
  { permission: "users", body: userSchema },
);
