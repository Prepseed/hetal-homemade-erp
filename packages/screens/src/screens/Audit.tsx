/** Who changed what, everywhere, newest first. */
import { useRef, useState } from "react";
import { ScrollText } from "lucide-react";
import { AUDIT_MODULES, AUDIT_MODULE_LABELS, type AuditModule, type AuditPage } from "@hetal/core";
import { Button, Card, Combobox, EmptyState, Kbd, Notice, SearchInput, Spinner, cn, useShortcuts } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { ExportButton } from "../parts/ExportControls";
import { AuditList } from "../parts/History";
import { PeriodBar, useListPeriod } from "../parts/ListPeriod";
import { plural } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";

const STEP = 200;
/** The most the server hands over at once. */
const MOST = 1000;

export function AuditScreen() {
  const { client } = useApp();
  const period = useListPeriod("audit", "all");
  const [module, setModule] = useRemembered<"all" | AuditModule>("audit-module", "all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(STEP);

  const filter = { module: module === "all" ? undefined : module, from: period.from || undefined, to: period.to || undefined, search: search.trim() || undefined };
  const filterKey = `${module}|${period.from}|${period.to}|${search.trim()}`;
  // A new filter starts from the first page again.
  const [seen, setSeen] = useState(filterKey);
  if (seen !== filterKey) {
    setSeen(filterKey);
    setLimit(STEP);
  }

  const query = useQuery(() => (period.problem ? Promise.resolve(null) : client.get<AuditPage>("/api/audit", { ...filter, limit })), [filterKey, limit], ["orders", "catalogue", "settings", "users"]);
  // While more (or other) entries load, the last ones stay on screen: the page does not jump back to the top.
  const last = useRef<AuditPage | null>(null);
  if (query.data) last.current = query.data;
  const page = period.problem ? null : (query.data ?? (query.error ? null : last.current));
  const stale = Boolean(page) && !query.data;
  const canLoad = Boolean(page?.more) && limit < MOST && !stale;
  const loadMore = () => setLimit((n) => Math.min(MOST, n + STEP));

  useShortcuts([
    { keys: "/", label: "Search the trail", group: "Audit trail", bar: true, run: () => document.querySelector<HTMLInputElement>('input[type="search"]')?.focus() },
    { keys: "m", label: "Load more", group: "Audit trail", bar: true, disabled: !canLoad, run: loadMore },
  ]);

  return (
    <Page
      title="Audit trail"
      description="Every change, with who made it and when. History starts from the day it was switched on."
      actions={<ExportButton kind="audit" group="Audit trail" params={filter} disabled={Boolean(period.problem)} />}
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <PeriodBar period={period} withAll group="Audit trail" />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Combobox
          aria-label="Module"
          className="w-full sm:w-52"
          value={module}
          options={[{ value: "all", label: "All modules" }, ...AUDIT_MODULES.map((m) => ({ value: m, label: AUDIT_MODULE_LABELS[m] }))]}
          onChange={(value) => setModule(value as "all" | AuditModule)}
        />
        <SearchInput className="w-full sm:w-80" label="Search the trail" placeholder="Name, order number, person or value" value={search} onChange={setSearch} />
        {stale ? <Spinner size="sm" /> : null}
      </div>

      {period.problem ? <Notice tone="warning">{period.problem}</Notice> : null}
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {page ? (
        page.entries.length ? (
          <div className={cn("space-y-3 transition-opacity duration-(--motion-base)", stale && "opacity-60")} aria-busy={stale || undefined}>
            <p className="text-sm text-slate-500">
              {page.more ? `The newest ${page.entries.length}` : plural(page.entries.length, "entry", "entries")} · {period.label}
            </p>
            <Card>
              <AuditList entries={page.entries} showRecord />
            </Card>
            {page.more ? (
              limit < MOST ? (
                <div className="flex justify-center">
                  <Button variant="secondary" loading={stale} onClick={loadMore}>
                    Load more
                    <Kbd className="hidden lg:inline-block">M</Kbd>
                  </Button>
                </div>
              ) : (
                <Notice tone="info">Only the newest {MOST} are shown. Narrow the dates or search to see older ones.</Notice>
              )
            ) : null}
          </div>
        ) : (
          <EmptyState className="panel" icon={ScrollText} title="Nothing recorded" description={search || module !== "all" || period.span !== "all" ? "Change the module, the dates or the search." : "Changes appear here as people make them."} />
        )
      ) : period.problem || query.error ? null : (
        <Loading />
      )}
    </Page>
  );
}
