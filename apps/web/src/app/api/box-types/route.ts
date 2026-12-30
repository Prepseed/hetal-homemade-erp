import { boxTypeSchema, type BoxType } from "@hetal/core";
import { route } from "@/server/http/route";
import { saveBoxType } from "@/server/services/catalogue";

export const POST = route<Omit<BoxType, "id">>(async ({ body, user }) => saveBoxType(body, user), { permission: "catalogue", body: boxTypeSchema });
