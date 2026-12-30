import { normalisePhone } from "@hetal/core";
import { handleIncoming, verifyInteraktSignature } from "@/server/services/whatsapp";

export const dynamic = "force-dynamic";

interface InteraktEvent {
  type?: string;
  data?: {
    customer?: { channel_phone_number?: string; traits?: { name?: string } };
    message?: { id?: string; message?: string; message_content_type?: string };
  };
}

/**
 * Called by Interakt, so it is neither encrypted nor signed in: the HMAC signature is what proves the sender.
 * Interakt wants 200 within 3 seconds, does not retry, and switches a webhook off after 5 failures in 10 minutes.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 100_000 || !verifyInteraktSignature(raw, req.headers.get("interakt-signature"))) {
    return new Response("unauthorised", { status: 401 });
  }
  try {
    const event = JSON.parse(raw) as InteraktEvent;
    const phone = normalisePhone(event.data?.customer?.channel_phone_number ?? "");
    const message = event.data?.message;
    if (event.type === "message_received" && phone.length === 10 && message?.message) {
      // Answer in the background so Interakt is not kept waiting.
      void handleIncoming(
        { phone, name: event.data?.customer?.traits?.name ?? "", text: message.message.slice(0, 1000), externalId: message.id },
        true,
      ).catch((err) => console.error("webhook handling failed", err));
    }
  } catch (err) {
    console.error("webhook not understood", err);
  }
  return Response.json({ ok: true });
}
