import { supplierSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { listSuppliers, saveSupplier } from "@/server/services/purchasingSuppliers";

export const GET = route(async () => listSuppliers(), { permission: "purchase" });

export const POST = route<z.output<typeof supplierSchema>>(async ({ body, user }) => saveSupplier(body, user), { permission: "purchase", body: supplierSchema });
