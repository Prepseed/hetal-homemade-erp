import { repeatSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { saveRepeat, stopRepeat } from "@/server/services/accountsEntries";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That repeating expense");
  return id;
};

export const PATCH = route<z.output<typeof repeatSchema>>(async ({ params, body, user }) => saveRepeat(idOf(params.id), body, user), { permission: "accounts", body: repeatSchema });

/** Stops it: what it has already booked stays. */
export const DELETE = route(async ({ params, user }) => stopRepeat(idOf(params.id), user), { permission: "accounts" });
