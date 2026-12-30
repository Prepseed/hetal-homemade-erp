import { fileUploadSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { startFileUpload } from "@/server/services/orderFiles";

/** The permission to send one photo or document straight to storage, and the sealed note to keep it with. */
export const POST = route<z.infer<typeof fileUploadSchema>>(({ body, user }) => startFileUpload(body.name, user.id), { permission: "orders.write", body: fileUploadSchema });
