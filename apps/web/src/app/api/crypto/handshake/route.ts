import { rateLimit } from "@/server/auth/rateLimit";
import { clientIp } from "@/server/http/route";
import { issueTicket } from "@/server/http/ticket";

export const dynamic = "force-dynamic";

/** The one API call that is not encrypted: it is how the encryption key is agreed. */
export async function POST(req: Request) {
  if (!rateLimit(`handshake:${clientIp(req)}`, 120, 60_000)) {
    return Response.json({ success: false, error: { message: "Too many requests", code: "RATE_LIMITED" } }, { status: 429 });
  }
  try {
    const { publicKey } = (await req.json()) as { publicKey: string };
    return Response.json({ success: true, data: await issueTicket(publicKey) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ success: false, error: { message: "Bad handshake", code: "BAD_HANDSHAKE" } }, { status: 400 });
  }
}
