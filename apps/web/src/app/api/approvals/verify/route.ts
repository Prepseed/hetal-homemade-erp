import { approvalVerifySchema } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { verifyApproval } from "@/server/services/approvals";

export const POST = route<z.output<typeof approvalVerifySchema>>(async ({ body, user }) => verifyApproval(user, body), { body: approvalVerifySchema });
