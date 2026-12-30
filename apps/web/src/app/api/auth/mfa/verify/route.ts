import { mfaCodeSchema } from "@hetal/core";
import { verifyCode } from "@/server/auth/mfa";
import { route } from "@/server/http/route";

export const POST = route<{ code: string }>(async ({ user, body }) => verifyCode(user, body.code), { beforeMfa: true, body: mfaCodeSchema });
