import { mfaResetSendSchema } from "@hetal/core";
import { sendResetCode } from "@/server/auth/mfaReset";
import { route } from "@/server/http/route";

export const POST = route<{ password: string }>(async ({ user, body }) => sendResetCode(user, body.password), { beforeMfa: true, body: mfaResetSendSchema });
