/**
 * One-time codes by text message, through MSG91's Flow API, sent the way PrepDesk sends them. The code is made and
 * checked here; MSG91 only delivers it. Without its key, a development machine prints the code in the server's terminal
 * instead, and a production server sends nothing and says so.
 */
import { env } from "./env";
import { AppError } from "./http/errors";

const FLOW_URL = "https://control.msg91.com/api/v5/flow";
/** What the message calls us. A DLT template variable holds 30 characters at most. */
const APP_NAME = "Hetal Homemade";

/** How a code would go out from this server: null means it cannot. */
export function smsMode(): "msg91" | "log" | null {
  const e = env();
  if (e.SMS_TRANSPORT === "log") return "log";
  if (e.MSG91_AUTH_KEY && e.MSG91_OTP_SENDING_TEMPLATE) return "msg91";
  return e.SMS_TRANSPORT === "msg91" || e.NODE_ENV === "production" ? null : "log";
}

export const smsNotSetUp = () => new AppError(503, "SMS_NOT_CONFIGURED", "Text messages are not set up on this server yet");

/** `mobile` is the ten digits. Throws if the message was not accepted; neither the number nor the code is logged. */
export async function sendCodeSms(mobile: string, code: string): Promise<void> {
  const e = env();
  const mode = smsMode();
  if (!mode) throw smsNotSetUp();
  if (mode === "log") {
    console.log(`> Text message not sent (no MSG91 key). To +91 ${mobile}: your code is ${code}`);
    return;
  }
  try {
    const res = await fetch(FLOW_URL, {
      method: "POST",
      headers: { authkey: e.MSG91_AUTH_KEY!, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        template_id: e.MSG91_OTP_SENDING_TEMPLATE,
        short_url: "0",
        realTimeResponse: "1",
        recipients: [{ mobiles: `91${mobile}`, [e.MSG91_VAR_CLIENT ?? "var1"]: e.MSG91_CLIENT_NAME ?? APP_NAME, [e.MSG91_VAR_OTP ?? "var2"]: code }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // It answers 200 for refusals too, as `{ "type": "error" }`.
    const answer = (await res.json().catch(() => null)) as { type?: string; message?: string } | null;
    if (res.ok && answer?.type !== "error") return;
    // Its own words, with any run of six or more digits (a code, a number) taken out before they reach a log.
    console.error(`MSG91 did not accept the message (HTTP ${res.status}): ${String(answer?.message ?? "no reason given").replace(/\d{6,}/g, "***").slice(0, 120)}`);
  } catch (err) {
    console.error(`MSG91 could not be reached: ${err instanceof Error ? err.message : String(err)}`);
  }
  throw new AppError(503, "SMS_FAILED", "The text message could not be sent. Please try again in a moment.");
}
