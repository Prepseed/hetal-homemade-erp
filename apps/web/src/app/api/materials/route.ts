import { materialSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { createMaterial, listMaterials } from "@/server/services/materials";

export const GET = route(async () => listMaterials(), { permission: "stock" });

export const POST = route<z.output<typeof materialSchema>>(async ({ body, user }) => createMaterial(body, user), { permission: "stock", body: materialSchema });
