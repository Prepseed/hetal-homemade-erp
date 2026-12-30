import { refreshSession } from "@/server/auth/sessions";
import { AppError } from "@/server/http/errors";
import { REFRESH_COOKIE, route } from "@/server/http/route";

export const POST = route<{ refreshToken?: string }>(
  async ({ body, cookies, setSession }) => {
    const fromBody = body?.refreshToken;
    const token = fromBody ?? cookies[REFRESH_COOKIE];
    if (!token) throw new AppError(401, "SESSION_ENDED", "Please sign in again");
    const { tokens } = await refreshSession(token);
    if (fromBody) return { tokens };
    setSession(tokens);
    return {};
  },
  { public: true },
);
