import { attachFilesSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { attachOrderFiles, listOrderFiles } from "@/server/services/orderFiles";
import { staff } from "@/server/services/orders";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That order");
  return id;
};

export const GET = route(async ({ params }) => listOrderFiles(idOf(params.id)), { permission: "orders.view" });

export const POST = route<z.infer<typeof attachFilesSchema>>(
  async ({ params, body, user }) => attachOrderFiles(idOf(params.id), body.uploads, { id: user.id, name: staff(user).name }),
  { permission: "orders.write", body: attachFilesSchema },
);
