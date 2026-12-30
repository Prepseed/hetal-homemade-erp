import { posHoldSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { holdBill, listDrafts } from "@/server/services/pos";

export const GET = route(async () => listDrafts(), { permission: "pos" });

export const POST = route<z.output<typeof posHoldSchema>>(async ({ body, user }) => holdBill(body, user), { permission: "pos", body: posHoldSchema });
