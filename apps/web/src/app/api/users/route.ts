import { userSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { listUsers, saveUser } from "@/server/services/users";

export const GET = route(async () => listUsers(), { permission: "users" });

export const POST = route<z.output<typeof userSchema>>(async ({ body, user }) => saveUser(body, user), { permission: "users", body: userSchema });
