import { boxTypeSchema, type BoxType } from "@hetal/core";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { saveBoxType } from "@/server/services/catalogue";
import { itemDetail } from "@/server/services/insights";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That box type");
  return id;
};

export const GET = route(async ({ params }) => itemDetail("box", idOf(params.id)), { permission: "catalogue" });

export const PATCH = route<Omit<BoxType, "id">>(async ({ params, body, user }) => saveBoxType(body, user, idOf(params.id)), { permission: "catalogue", body: boxTypeSchema });
