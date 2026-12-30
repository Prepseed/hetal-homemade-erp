import { startSetup } from "@/server/auth/mfa";
import { route } from "@/server/http/route";

export const POST = route(async ({ user }) => startSetup(user), { beforeMfa: true });
