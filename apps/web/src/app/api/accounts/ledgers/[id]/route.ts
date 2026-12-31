import { ledgerSchema } from "@hetal/core";
import type { z } from "zod";
import { resolveId } from "@/server/crypto/idParam";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { deleteLedger, saveLedger } from "@/server/services/accounts";

const idOf = (value: string | undefined) => {
  const id = resolveId(value ?? "");
  if (!id) throw notFound("That ledger");
  return id;
};

export const PATCH = route<z.output<typeof ledgerSchema>>(async ({ params, body, user }) => saveLedger(idOf(params.id), body, user), { permission: "accounts", body: ledgerSchema });

export const DELETE = route(async ({ params, user }) => deleteLedger(idOf(params.id), user), { permission: "accounts" });
