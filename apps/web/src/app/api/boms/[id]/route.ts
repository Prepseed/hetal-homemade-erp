import { bomSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getBom, saveBom } from "@/server/services/boms";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That BOM");
  return id;
};

export const GET = route(async ({ params }) => getBom(idOf(params.id)), { permission: "production" });

export const PATCH = route<z.output<typeof bomSchema>>(async ({ params, body, user }) => saveBom(body, user, idOf(params.id)), { permission: "production", body: bomSchema });
