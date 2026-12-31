/** A report tab that asks for its own figures, and keeps the last ones on screen while the next are coming. */
import type { ReactNode } from "react";
import type { ReportQuery, Topic } from "@hetal/core";
import { Skeleton, SkeletonStat, Spinner, cn } from "@hetal/ui";
import { useApp, useQuery, type Query } from "../../context";
import { useSteady } from "../ReportPeriod";
import { LoadError } from "../shared";

export function Fetched<T>({ path, range: { from, to }, params, topics, children }: { path: string; range: ReportQuery; params?: Record<string, string>; topics: Topic[]; children: (report: T) => ReactNode }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<T>(path, { from, to, ...params }), [path, from, to, JSON.stringify(params)], topics);
  const { data, stale } = useSteady(query as Query<T | null>, true);
  if (query.error && !data) return <LoadError message={query.error} onRetry={query.reload} />;
  if (!data) return <ReportSkeleton />;
  return (
    <div className={cn("relative transition-opacity duration-(--motion-base)", stale && "opacity-60")} aria-busy={stale || undefined}>
      {stale ? <Spinner size="sm" className="absolute -top-7 right-0" /> : null}
      {children(data)}
    </div>
  );
}

export function ReportSkeleton() {
  return (
    <div aria-busy="true" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <SkeletonStat key={i} />
        ))}
      </div>
      <Skeleton className="h-72 w-full" />
      <Skeleton className="h-72 w-full" />
    </div>
  );
}
