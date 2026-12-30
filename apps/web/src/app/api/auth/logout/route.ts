import { authenticate, signOut } from "@/server/auth/sessions";
import { ACCESS_COOKIE, REFRESH_COOKIE, route } from "@/server/http/route";

export const POST = route<{ refreshToken?: string }>(
  async ({ body, cookies, setSession }) => {
    const user = await authenticate(cookies[ACCESS_COOKIE]);
    await signOut(body?.refreshToken ?? cookies[REFRESH_COOKIE], user?.sessionId);
    setSession(null);
    return {};
  },
  { public: true },
);
