import { AUDIT_MODULES } from "@hetal/core";
import { resolveId } from "@/server/crypto/idParam";
import { invalid, notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { listAudit } from "@/server/services/audit";
import { parseDate } from "@/server/services/reports";

export const GET = route(
  async ({ query }) => {
    const area = AUDIT_MODULES.find((m) => m === query.module);
    if (query.module && !area) throw invalid("Choose a module", { module: "Choose a module" });
    // Entries carry the plain id, record pages the encrypted one: either will do.
    const recordId = query.recordId ? resolveId(query.recordId) : undefined;
    if (recordId === null) throw notFound();
    return listAudit({
      module: area,
      recordId,
      from: query.from ? parseDate(query.from, "from") : undefined,
      to: query.to ? parseDate(query.to, "to") : undefined,
      search: query.search?.trim() || undefined,
      limit: Number(query.limit) || undefined,
    });
  },
  { permission: "audit" },
);
