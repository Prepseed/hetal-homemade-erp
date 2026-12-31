/**
 * An administrator's approval for money typed by hand: an item's own price, an item given free, or a one-off discount.
 * The server refuses the sale or the change with `APPROVAL_NEEDED`, saying what needs approving; an administrator gives
 * a six-digit code (texted to their mobile, or from their authenticator) and the same request is sent again with the
 * approval's id. Offers and coupons were set up beforehand and need none.
 */
import { z } from "zod";

export const APPROVAL_NEEDED = "APPROVAL_NEEDED";
export const APPROVAL_METHODS = ["app", "sms"] as const;
export type ApprovalMethod = (typeof APPROVAL_METHODS)[number];
export const APPROVAL_METHOD_LABELS: Record<ApprovalMethod, string> = { app: "Authenticator app", sms: "Text message" };

/** On a request that may need approval: the approval that was given for it. */
export const approvalIdField = z.uuid().optional();

/** `POST /api/approvals`: who is being asked, and how their code comes. */
export const approvalAskSchema = z.object({
  /** The server's own account of what needs approving, sent back as it came. */
  challenge: z.string().min(1).max(20_000),
  approverId: z.uuid(),
  method: z.enum(APPROVAL_METHODS),
});

/** `POST /api/approvals/verify` */
export const approvalVerifySchema = z.object({ id: z.uuid(), code: z.string().trim().regex(/^\d{6}$/, "Enter the six digits") });

/** `GET /api/approvals`: the administrators, and the ways each can give a code. */
export interface Approver {
  id: string;
  name: string;
  app: boolean;
  sms: boolean;
  /** The last four digits of the mobile a code would be texted to. */
  mobileEnding: string;
}

export interface ApprovalAsked {
  id: string;
  method: ApprovalMethod;
  minutes: number;
  /** Seconds before another text may be sent. */
  resendSeconds: number;
  /** A development server without text messages prints the code in its terminal. */
  shownOnServer: boolean;
}

/** What a refused request says needs approving. */
export interface ApprovalNeeded {
  message: string;
  challenge: string;
  summary: string[];
  totalPaise: number;
}

/** What of an order's typed prices has been approved, kept with the order. */
export interface PriceOk {
  /** One key for each line approved: what is on it, how many, and at what price. */
  lines: string[];
  discountPaise: number;
  /** The items total the discount was approved against: it does not stretch over fewer goods. */
  itemsPaise: number;
}
