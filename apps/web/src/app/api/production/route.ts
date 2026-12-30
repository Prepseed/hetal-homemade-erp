import { PRODUCTION_STATUSES, runPlanSchema, type ProductionStatus } from "@hetal/core";
import type { z } from "zod";
import { route } from "@/server/http/route";
import { listRuns, planRun } from "@/server/services/production";
import { isRealDate } from "@/server/services/util";

const day = (value: string | undefined) => (value && isRealDate(value) ? value : undefined);

export const GET = route(
  async ({ query }) => listRuns({ status: PRODUCTION_STATUSES.find((s): s is ProductionStatus => s === query.status), from: day(query.from), to: day(query.to) }),
  { permission: "production" },
);

export const POST = route<z.output<typeof runPlanSchema>>(async ({ body, user }) => planRun(body, user), { permission: "production", body: runPlanSchema });
