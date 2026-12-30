import { loginSchema } from "@hetal/core";
import { rateLimit } from "@/server/auth/rateLimit";
import { signIn } from "@/server/auth/sessions";
import { AppError } from "@/server/http/errors";
import { route } from "@/server/http/route";

export const POST = route(
  async ({ body, ip, setSession }) => {
    if (!rateLimit(`login:${ip}`, 30, 60_000)) throw new AppError(429, "RATE_LIMITED", "Too many attempts. Wait a minute.");
    const { user, tokens } = await signIn(body.email, body.password, body.client);
    // The web app gets httpOnly cookies; the desktop app gets the tokens to store itself.
    if (body.client === "desktop") return { user, tokens };
    setSession(tokens);
    return { user };
  },
  { public: true, body: loginSchema },
);
