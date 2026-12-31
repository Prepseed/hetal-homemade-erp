/**
 * The ONE way both apps call the API. It runs the key handshake, encrypts query strings and bodies, decrypts
 * answers, renews an expired session once, and turns every failure into an `ApiError`.
 */
import { io, type Socket } from "socket.io-client";
import { ENCRYPTED_HEADER, TICKET_HEADER, additionalData, createKeyPair, deriveKeyBytes, importAesKey, open, seal } from "../transport";
import { APPROVAL_NEEDED, type ApprovalNeeded } from "../approvals";
import { TOPICS, type Topic } from "../constants";
import type { ChangedEvent, MfaResetSent, MfaSetup, NoticeEvent, SessionUser } from "../types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function errorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** Web keeps the session in httpOnly cookies; the desktop app holds bearer tokens. */
export interface SessionStore {
  mode: "web" | "desktop";
  accessToken(): string | null;
  refreshToken(): Promise<string | null>;
  save(tokens: { accessToken: string; refreshToken: string } | null): Promise<void>;
}

export const cookieSession: SessionStore = {
  mode: "web",
  accessToken: () => null,
  refreshToken: async () => null,
  save: async () => {},
};

type Method = "GET" | "POST" | "PATCH" | "DELETE";
export type Params = Record<string, string | number | boolean | null | undefined>;

interface Envelope {
  success?: boolean;
  data?: unknown;
  error?: { message?: string; code?: string; fields?: Record<string, string> };
  d?: string;
}

interface Channel {
  key: CryptoKey;
  ticket: string;
  expiresAt: number;
}

export interface ApiClient {
  readonly session: SessionStore;
  readonly baseUrl: string;
  get<T>(path: string, params?: Params): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
  login(email: string, password: string): Promise<SessionUser>;
  logout(): Promise<void>;
  /** Restores a session at start-up. `null` = show the sign-in screen. */
  me(): Promise<SessionUser | null>;
  /** The second step for administrators: set up an authenticator, then give its code. */
  mfaSetup(): Promise<MfaSetup>;
  verifyMfa(code: string): Promise<{ user: SessionUser; recoveryCodes?: string[] }>;
  /** Texts a code to the account's mobile, to reset the authenticator. */
  sendMfaReset(password: string): Promise<MfaResetSent>;
  /** With that code: the authenticator is removed and a new one has to be set up. */
  resetMfa(code: string): Promise<SessionUser>;
  /** A request was refused until the second step is done (again). The session itself is still good. */
  onMfaNeeded(listener: () => void): () => void;
  onSignedOut(listener: () => void): () => void;
  onChanged(listener: (topics: Topic[]) => void): () => void;
  /** Reminders from the server's scheduled jobs. */
  onNotice(listener: (notice: NoticeEvent) => void): () => void;
  /**
   * Answers a `post` or `patch` refused until an administrator approves it: the id of the approval given, and the request
   * is sent again with it, or null to give up. With no handler the refusal is thrown like any other.
   */
  onApprovalNeeded(handler: (needed: ApprovalNeeded) => Promise<string | null>): () => void;
}

export function createApiClient(options: { baseUrl: string; session: SessionStore }): ApiClient {
  const { session } = options;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const signedOut = new Set<() => void>();
  const changed = new Set<(topics: Topic[]) => void>();
  const noticed = new Set<(notice: NoticeEvent) => void>();
  const mfaNeeded = new Set<() => void>();
  let approver: ((needed: ApprovalNeeded) => Promise<string | null>) | null = null;
  /** The approval last given for a request, sent again if that request is repeated ("sell this stock anyway?"). */
  const approvals = new Map<string, string>();
  let channel: Promise<Channel> | null = null;
  let refreshing: Promise<boolean> | null = null;
  let socket: Socket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;

  const headersBase = (): Record<string, string> => {
    const token = session.accessToken();
    return token ? { authorization: `Bearer ${token}` } : {};
  };

  async function send(url: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
    try {
      return await fetch(url, { ...init, credentials: session.mode === "web" ? "include" : "omit", signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new ApiError(0, "NETWORK_ERROR", "Could not reach the server. Check the connection and try again.");
    }
  }

  async function handshake(): Promise<Channel> {
    const mine = await createKeyPair();
    const res = await send(`${baseUrl}/api/crypto/handshake`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publicKey: mine.publicKey }),
    });
    const body = (await res.json().catch(() => null)) as Envelope | null;
    const data = body?.data as { publicKey: string; ticket: string; expiresAt: number } | undefined;
    if (!res.ok || !data) throw new ApiError(res.status, "HANDSHAKE_FAILED", "Could not set up a secure connection to the server.");
    const raw = await deriveKeyBytes(mine.privateKey, data.publicKey, mine.publicKey, data.publicKey);
    return { key: await importAesKey(raw), ticket: data.ticket, expiresAt: data.expiresAt };
  }

  async function getChannel(): Promise<Channel> {
    const current = channel;
    if (current) {
      const value = await current;
      if (value.expiresAt - 60_000 > Date.now()) return value;
      if (channel === current) channel = null;
    }
    channel ??= handshake().catch((err) => {
      channel = null;
      throw err;
    });
    return channel;
  }

  async function raw<T>(method: Method, path: string, body: unknown, params: Params | undefined): Promise<T> {
    const { key, ticket } = await getChannel();
    const url = new URL(baseUrl + path, typeof window === "undefined" ? "http://localhost" : window.location.href);
    const clean = Object.fromEntries(Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
    if (Object.keys(clean).length) url.searchParams.set("q", await seal(key, clean, additionalData("qry", method, url.pathname)));

    const headers: Record<string, string> = { ...headersBase(), [TICKET_HEADER]: ticket };
    let payload: string | undefined;
    if (method !== "GET") {
      headers["content-type"] = "application/json";
      payload = JSON.stringify({ d: await seal(key, body ?? {}, additionalData("req", method, url.pathname)) });
    }

    // An import writes a whole file of rows in one go, so it is given longer.
    const res = await send(url.toString(), { method, headers, body: payload }, path.startsWith("/api/import/") ? 300_000 : undefined);
    let answer = (await res.json().catch(() => null)) as Envelope | null;
    if (answer?.d && res.headers.get(ENCRYPTED_HEADER) === "1") answer = await open<Envelope>(key, answer.d, additionalData("res", method, url.pathname));
    if (res.ok && answer?.success) return answer.data as T;

    const error = answer?.error;
    throw new ApiError(res.status, error?.code ?? "REQUEST_FAILED", error?.message ?? "Something went wrong. Please try again.", error?.fields ?? {});
  }

  /** False when the server refuses the session. Any other failure is thrown: it must not sign anyone out. */
  function refresh(): Promise<boolean> {
    refreshing ??= (async () => {
      try {
        const refreshToken = session.mode === "desktop" ? await session.refreshToken() : null;
        if (session.mode === "desktop" && !refreshToken) return false;
        // Through request(), which renews an expired secure connection: that is a 401 too, and not a refusal.
        const out = await request<{ tokens?: { accessToken: string; refreshToken: string } }>("POST", "/api/auth/refresh", refreshToken ? { refreshToken } : {});
        if (out.tokens) await session.save(out.tokens);
        return true;
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 401)) throw err;
        await session.save(null);
        return false;
      }
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function request<T>(method: Method, path: string, body?: unknown, params?: Params, attempt = 0): Promise<T> {
    try {
      return await raw<T>(method, path, body, params);
    } catch (err) {
      if (!(err instanceof ApiError) || attempt >= 2) throw err;
      if (err.code === "KEY_EXPIRED") {
        channel = null;
        return request<T>(method, path, body, params, attempt + 1);
      }
      if (err.status === 403 && (err.code === "MFA_REQUIRED" || err.code === "MFA_SETUP")) for (const listener of mfaNeeded) listener();
      if (err.status === 401 && err.code === "UNAUTHENTICATED") {
        if (await refresh()) return request<T>(method, path, body, params, attempt + 1);
        closeSocket();
        for (const listener of signedOut) listener();
      }
      throw err;
    }
  }

  async function write<T>(method: "POST" | "PATCH", path: string, body: unknown): Promise<T> {
    const fields = body && typeof body === "object" ? (body as { billId?: string }) : null;
    // Every counter bill goes to one address, so each keeps its own.
    const slot = `${path} ${fields?.billId ?? ""}`;
    let approvalId = approvals.get(slot);
    for (;;) {
      try {
        const out = await request<T>(method, path, approvalId && fields ? { ...fields, approvalId } : body);
        approvals.delete(slot);
        return out;
      } catch (err) {
        if (!(err instanceof ApiError && err.code === APPROVAL_NEEDED && approver && fields)) throw err;
        const { challenge = "", summary = "", total } = err.fields;
        const given = await approver({ message: err.message, challenge, summary: summary.split("\n"), totalPaise: Number(total) });
        if (!given) throw new ApiError(err.status, "APPROVAL_DECLINED", "Not saved: it needs an administrator's approval.");
        approvalId = given;
        approvals.set(slot, given);
      }
    }
  }

  function closeSocket(): void {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    retries = 0;
    socket?.disconnect();
    socket = null;
  }

  /**
   * The server turned the live connection down, or closed it: socket.io does not try again by itself, and the desktop
   * app may sit unattended for days waiting for notifications.
   */
  function reconnectLater(): void {
    if (retryTimer) return;
    retryTimer = setTimeout(async () => {
      retryTimer = undefined;
      const mine = socket;
      if (!mine || mine.active) return;
      try {
        // Renews the tokens if they have run out, and says whether the second step is owed.
        const { user } = await request<{ user: SessionUser }>("GET", "/api/auth/me");
        if (user.mfa !== "ok") {
          for (const listener of mfaNeeded) listener();
          return reconnectLater();
        }
      } catch {
        // Being signed out closes the socket, which ends this. Anything else is tried again.
        return reconnectLater();
      }
      if (socket === mine && !mine.active) mine.connect();
    }, Math.min(60_000, 2_000 * 2 ** retries++));
  }

  function openSocket(): void {
    if (typeof window === "undefined") return;
    if (socket) {
      // Closed by the server (the second step fell due, say): it does not come back by itself.
      if (!socket.active) socket.connect();
      return;
    }
    socket = io(baseUrl || window.location.origin, {
      path: "/socket.io",
      withCredentials: session.mode === "web",
      auth: (cb) => cb({ token: session.accessToken() }),
    });
    let connected = false;
    socket.on("connect", () => {
      retries = 0;
      // Back after a gap: whatever changed meanwhile was not heard.
      if (connected) for (const listener of changed) listener([...TOPICS]);
      connected = true;
    });
    socket.on("changed", (event: ChangedEvent) => {
      for (const listener of changed) listener(event.topics);
    });
    socket.on("notice", (notice: NoticeEvent) => {
      for (const listener of noticed) listener(notice);
    });
    // Refused (an expired token, the second step) or closed by the server. A lost network it retries by itself.
    socket.on("connect_error", () => {
      if (!socket?.active) reconnectLater();
    });
    socket.on("disconnect", (reason) => {
      if (reason === "io server disconnect") reconnectLater();
    });
  }

  return {
    session,
    baseUrl,
    get: (path, params) => request("GET", path, undefined, params),
    post: (path, body) => write("POST", path, body),
    patch: (path, body) => write("PATCH", path, body),
    delete: (path) => request("DELETE", path),
    async login(email, password) {
      const out = await request<{ user: SessionUser; tokens?: { accessToken: string; refreshToken: string } }>("POST", "/api/auth/login", {
        email,
        password,
        client: session.mode,
      });
      if (out.tokens) await session.save(out.tokens);
      closeSocket();
      // The server takes no connection until the second step is done.
      if (out.user.mfa === "ok") openSocket();
      return out.user;
    },
    async logout() {
      closeSocket();
      const refreshToken = session.mode === "desktop" ? await session.refreshToken() : null;
      await request("POST", "/api/auth/logout", refreshToken ? { refreshToken } : {}).catch(() => {});
      await session.save(null);
    },
    async me() {
      try {
        if (session.mode === "desktop" && !session.accessToken() && !(await refresh())) return null;
        const out = await request<{ user: SessionUser }>("GET", "/api/auth/me");
        if (out.user.mfa === "ok") openSocket();
        return out.user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    mfaSetup: () => request("POST", "/api/auth/mfa/setup"),
    async verifyMfa(code) {
      const out = await request<{ user: SessionUser; recoveryCodes?: string[] }>("POST", "/api/auth/mfa/verify", { code });
      closeSocket();
      openSocket();
      return out;
    },
    sendMfaReset: (password) => request("POST", "/api/auth/mfa/reset/send", { password }),
    async resetMfa(code) {
      const { user } = await request<{ user: SessionUser }>("POST", "/api/auth/mfa/reset/confirm", { code });
      // No live connection until the new authenticator is set up.
      closeSocket();
      return user;
    },
    onMfaNeeded(listener) {
      mfaNeeded.add(listener);
      return () => mfaNeeded.delete(listener);
    },
    onSignedOut(listener) {
      signedOut.add(listener);
      return () => signedOut.delete(listener);
    },
    onChanged(listener) {
      changed.add(listener);
      return () => changed.delete(listener);
    },
    onNotice(listener) {
      noticed.add(listener);
      return () => noticed.delete(listener);
    },
    onApprovalNeeded(handler) {
      approver = handler;
      return () => {
        if (approver === handler) approver = null;
      };
    },
  };
}
