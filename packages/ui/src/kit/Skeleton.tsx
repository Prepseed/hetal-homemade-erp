import type { HTMLAttributes } from "react";
import { cn } from "../lib/cn";

/**
 * Placeholder block with a soft light passing over it (`.skeleton`, src/app/styles/components.css); size it with `className`
 * (`<Skeleton className="h-4 w-32" />`). Build a skeleton in the SHAPE of the content that is coming (same heights, same columns), so
 * nothing jumps when the content arrives. `aria-hidden` because it carries no content - put the "loading" announcement (`aria-busy`,
 * a `<Spinner>` label) on the surrounding region instead. Under reduced motion the light stops and a plain grey block remains.
 * Server-component compatible.
 */
export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden="true" className={cn("skeleton rounded-md", className)} {...rest} />;
}

export interface SkeletonTextProps {
  /** Number of text lines. Defaults to 3. */
  lines?: number;
  className?: string;
  /** Width class of the final, shorter line so the block reads as a paragraph. Defaults to `w-2/3`. */
  lastLineClassName?: string;
}

/** A paragraph-shaped stack of `Skeleton` lines (the last one is shorter). Server-component compatible. */
export function SkeletonText({ lines = 3, className, lastLineClassName = "w-2/3" }: SkeletonTextProps) {
  return (
    <div className={cn("space-y-2", className)} aria-hidden="true">
      {Array.from({ length: Math.max(1, lines) }, (_, i) => (
        <Skeleton key={i} className={cn("h-3.5", i === lines - 1 && lines > 1 ? lastLineClassName : "w-full")} />
      ))}
    </div>
  );
}

/** A round placeholder (an avatar). `size` is a pixel size, 40 by default. */
export function SkeletonCircle({ size = 40, className }: { size?: number; className?: string }) {
  return <Skeleton className={cn("shrink-0 rounded-full", className)} style={{ width: size, height: size }} />;
}

/** A card-shaped placeholder: the card surface with a title line and `lines` text lines inside. */
export function SkeletonCard({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("rounded-card bg-surface p-5 shadow-md ring-1 ring-border", className)}>
      <Skeleton className="mb-4 h-5 w-40" />
      <SkeletonText lines={lines} />
    </div>
  );
}

/** One table / list row: an avatar, two stacked lines and a trailing pill. Rows are 56 px, like a `DataTable` row. */
export function SkeletonRow({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex h-14 items-center gap-3 px-4", className)}>
      <SkeletonCircle size={32} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-1/3" />
        <Skeleton className="h-3 w-1/5" />
      </div>
      <Skeleton className="hidden h-5 w-20 rounded-full sm:block" />
      <Skeleton className="hidden h-3.5 w-24 md:block" />
    </div>
  );
}

/** A table-shaped placeholder: a head row and `rows` body rows inside one card (what `DataTable` in a `Card padded={false}` looks like). */
export function SkeletonTable({ rows = 8, className }: { rows?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("overflow-hidden rounded-card bg-surface shadow-md ring-1 ring-border", className)}>
      <div className="flex h-11 items-center gap-6 border-b border-slate-200 bg-slate-50 px-4">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-16" />
        <Skeleton className="hidden h-3 w-20 sm:block" />
        <Skeleton className="ml-auto hidden h-3 w-16 md:block" />
      </div>
      <div className="divide-y divide-slate-100">
        {Array.from({ length: Math.max(1, rows) }, (_, i) => (
          <SkeletonRow key={i} />
        ))}
      </div>
    </div>
  );
}

/** A statistic tile: a small label, a 28 px figure and a hint line. */
export function SkeletonStat({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("rounded-card bg-surface p-5 shadow-md ring-1 ring-border", className)}>
      <Skeleton className="h-3.5 w-24" />
      <Skeleton className="mt-3 h-8 w-20" />
      <Skeleton className="mt-3 h-3 w-32" />
    </div>
  );
}
