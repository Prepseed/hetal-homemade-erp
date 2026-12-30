import { mfaResetCodeSchema } from "@hetal/core";
import { resetWithCode } from "@/server/auth/mfaReset";
import { route } from "@/server/http/route";

export const POST = route<{ code: string }>(async ({ user, body }) => ({ user: await resetWithCode(user, body.code) }), { beforeMfa: true, body: mfaResetCodeSchema });
