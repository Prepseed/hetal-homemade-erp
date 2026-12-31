import { approvalAskSchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { askApproval, listApprovers } from "@/server/services/approvals";

/** Who may ask is checked inside: whoever bills, books or confirms. */
export const GET = route(async ({ user }) => listApprovers(user));

export const POST = route<z.output<typeof approvalAskSchema>>(async ({ body, user }) => askApproval(user, body), { body: approvalAskSchema });
