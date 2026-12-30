/**
 * Every API route goes through here: transport decryption, CSRF origin check, authentication, permission,
 * zod validation, and one encrypted envelope for success and failure. Handlers hold only business logic.
 */
import { ENCRYPTED_HEADER, TICKET_HEADER, additionalData, importAesKey, open, seal } from "@hetal/core/transport";
import type { Permission } from "@hetal/core";
import { parseCookie, stringifySetCookie } from "cookie";
import { ZodError, type z } from "zod";
import { authenticate, can, type AuthUser, type Tokens } from "../auth/sessions";
import { desktopOrigins, env } from "../env";
import { AppError, forbidden } from "./errors";
import { openTicket } from "./ticket";

export const ACCESS_COOKIE = "hh_at";
export const REFRESH_COOKIE = "hh_rt";

export interface Context<B> {
  user: AuthUser;
  body: B;
  query: Record<string, string>;
  params: Record<string, string>;
  ip: string;
  cookies: Record<string, string | undefined>;
  /** Set or clear the web session cookies on the response. */
  setSession(tokens: Tokens | null): void;
}

interface Options<B> {
  /** No session needed. `ctx.user` must not be read. */
  public?: boolean;
  /** Open to someone who has signed in but not yet passed the second step. Nothing else is. */
  beforeMfa?: boolean;
  permission?: Permission | Permission[];
  body?: z.ZodType<B>;
  maxBytes?: number;
}

type NextContext = { params: Promise<Record<string, string>> };

export function clientIp(req: Request): string {
  const forwarded = env().TRUST_PROXY ? req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() : null;
  return forwarded || "direct";
}

/** Cookie sessions only: a state-changing request must come from this site's own pages. */
function sameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = new URL(origin).host;
  return host === req.headers.get("host") || host === new URL(env().APP_URL).host;
}

function sessionCookies(tokens: Tokens | null): string[] {
  const e = env();
  const base = { httpOnly: true, sameSite: "lax" as const, secure: e.APP_URL.startsWith("https:") };
  return [
    stringifySetCookie({ ...base, name: ACCESS_COOKIE, value: tokens?.accessToken ?? "", path: "/", maxAge: tokens ? e.ACCESS_TOKEN_TTL_MINUTES * 60 : 0 }),
    stringifySetCookie({ ...base, name: REFRESH_COOKIE, value: tokens?.refreshToken ?? "", path: "/api/auth", maxAge: tokens ? e.REFRESH_DAYS * 86_400 : 0 }),
  ];
}

function describe(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of err.issues) fields[issue.path.join(".")] ??= issue.message;
    return new AppError(422, "INVALID", err.issues[0]?.message ?? "Check the highlighted fields", fields);
  }
  console.error("unhandled API error", err);
  return new AppError(500, "SERVER_ERROR", "Something went wrong on the server. Please try again.");
}

export function route<B = undefined>(handler: (ctx: Context<B>) => Promise<unknown>, options: Options<B> = {}) {
  return async (req: Request, next: NextContext): Promise<Response> => {
    const url = new URL(req.url);
    const headers = new Headers({ "cache-control": "private, no-store", "content-type": "application/json" });
    let key: CryptoKey | null = null;
    let status = 200;
    let envelope: unknown;

    try {
      const raw = openTicket(req.headers.get(TICKET_HEADER));
      if (!raw) throw new AppError(401, "KEY_EXPIRED", "The secure connection expired");
      key = await importAesKey(raw);

      // The desktop app is bearer-only: cookies are ignored for its origin, so another page has nothing to ride on.
      const fromDesktop = desktopOrigins().has(req.headers.get("origin") ?? "");
      const cookies = fromDesktop ? {} : parseCookie(req.headers.get("cookie") ?? "");
      const authorization = req.headers.get("authorization");
      const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
      if (!bearer && !fromDesktop && req.method !== "GET" && !sameOrigin(req)) throw forbidden("This request did not come from this site");

      let user: AuthUser | null = null;
      if (!options.public) {
        user = await authenticate(bearer ?? cookies[ACCESS_COOKIE]);
        if (!user) throw new AppError(401, "UNAUTHENTICATED", "Please sign in again");
        if (user.mfa !== "ok" && !options.beforeMfa) throw new AppError(403, user.mfa === "setup" ? "MFA_SETUP" : "MFA_REQUIRED", "Enter the code from your authenticator app to continue");
        for (const permission of [options.permission ?? []].flat()) if (!can(user, permission)) throw forbidden();
      }

      let body: unknown;
      if (req.method !== "GET") {
        const max = options.maxBytes ?? 256 * 1024;
        if (Number(req.headers.get("content-length") ?? 0) > max) throw new AppError(413, "TOO_LARGE", "The request is too large");
        const text = await req.text();
        if (text.length > max) throw new AppError(413, "TOO_LARGE", "The request is too large");
        try {
          const wrapped = JSON.parse(text) as { d: string };
          body = await open(key, wrapped.d, additionalData("req", req.method, url.pathname));
        } catch {
          throw new AppError(400, "BAD_PAYLOAD", "The request could not be read");
        }
      }

      let query: Record<string, string> = {};
      const q = url.searchParams.get("q");
      if (q) {
        try {
          const decoded = await open<Record<string, unknown>>(key, q, additionalData("qry", req.method, url.pathname));
          query = Object.fromEntries(Object.entries(decoded).map(([k, v]) => [k, String(v)]));
        } catch {
          throw new AppError(400, "BAD_PAYLOAD", "The request could not be read");
        }
      }

      const data = await handler({
        user: user as AuthUser,
        body: (options.body ? options.body.parse(body) : body) as B,
        query,
        params: await next.params,
        ip: clientIp(req),
        cookies,
        setSession: (tokens) => {
          for (const cookie of sessionCookies(tokens)) headers.append("set-cookie", cookie);
        },
      });
      envelope = { success: true, data: data ?? null };
    } catch (err) {
      const error = describe(err);
      status = error.status;
      envelope = { success: false, error: { message: error.message, code: error.code, fields: error.fields } };
    }

    if (!key) return new Response(JSON.stringify(envelope), { status, headers });
    headers.set(ENCRYPTED_HEADER, "1");
    return new Response(JSON.stringify({ d: await seal(key, envelope, additionalData("res", req.method, url.pathname)) }), { status, headers });
  };
}
