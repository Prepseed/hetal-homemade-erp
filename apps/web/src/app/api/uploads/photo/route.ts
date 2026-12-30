import { photoUploadSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { itemPictureUpload } from "@/server/services/files";

/** The permission to send one item picture straight to storage. The picture itself never passes through here. */
export const POST = route<z.infer<typeof photoUploadSchema>>(({ body }) => itemPictureUpload(body.contentType, body.name), { permission: "catalogue", body: photoUploadSchema });
