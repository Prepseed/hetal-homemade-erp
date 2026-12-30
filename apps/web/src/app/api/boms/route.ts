import { bomSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { listBoms, saveBom } from "@/server/services/boms";

export const GET = route(async () => listBoms(), { permission: "production" });

export const POST = route<z.output<typeof bomSchema>>(async ({ body, user }) => saveBom(body, user), { permission: "production", body: bomSchema });
