import { route } from "@/server/http/route";

export const GET = route(async ({ user: { sessionId: _sessionId, ...user } }) => ({ user }), { beforeMfa: true });
