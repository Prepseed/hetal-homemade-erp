import type { ReactNode } from "react";
import Link from "./link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../lib/cn";

export interface Breadcrumb {
  label: string;
  /** Omit for the current page (rendered as plain text with `aria-current="page"`). */
  href?: string;
}

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons/menus aligned right on desktop; wrap under the title on mobile. */
  actions?: ReactNode;
  /**
   * The trail above the title. Shown only when there is more than one crumb (a lone crumb is just the page's own name). From `md` up it is the full trail; on a
   * phone it collapses into ONE quiet "Back to <parent>" link: the nearest earlier crumb that has an `href`.
   */
  breadcrumbs?: Breadcrumb[];
  /** `aria-label` of the breadcrumb `<nav>`. Defaults to "Breadcrumb". */
  breadcrumbLabel?: string;
  className?: string;
}

/**
 * Page title block: optional breadcrumbs, `<h1>` title (the one page-title style: 24/32 semibold, -0.01em; `DetailShell` uses the same), description and an actions slot.
 * Server-component compatible (only `next/link`, no handlers).
 */
export function PageHeader({ title, description, actions, breadcrumbs, breadcrumbLabel = "Breadcrumb", className }: PageHeaderProps) {
  const trail = breadcrumbs && breadcrumbs.length > 1 ? breadcrumbs : null;
  const parent = trail ? trail.slice(0, -1).reverse().find((crumb) => crumb.href) : undefined;
  return (
    <header className={cn("mb-3", className)}>
      {trail && parent?.href ? (
        // Phone: one quiet link instead of the whole trail (it would wrap over two lines of a 360 px screen).
        <nav aria-label={breadcrumbLabel} className="mb-1 md:hidden">
          <Link href={parent.href} className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded px-1 text-sm text-slate-600 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none">
            <ChevronLeft size={16} aria-hidden="true" />
            Back to {parent.label}
          </Link>
        </nav>
      ) : null}
      {trail ? (
        <nav aria-label={breadcrumbLabel} className={cn("mb-2", parent?.href && "max-md:hidden")}>
          {/* slate-600, not 500: this text sits straight on the page background (bg-canvas), where slate-500 only reaches 4.4:1. */}
          <ol className="flex flex-wrap items-center gap-1 text-sm text-slate-600">
            {trail.map((crumb, index) => {
              const isLast = index === trail.length - 1;
              return (
                <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
                  {crumb.href && !isLast ? (
                    <Link href={crumb.href} className="rounded hover:text-slate-900 hover:underline focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none">
                      {crumb.label}
                    </Link>
                  ) : (
                    <span aria-current={isLast ? "page" : undefined} className={isLast ? "font-medium text-slate-700" : undefined}>
                      {crumb.label}
                    </span>
                  )}
                  {!isLast ? <ChevronRight size={16} aria-hidden="true" className="text-slate-400" /> : null}
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      {/* Wraps: a long action row drops under the title instead of squeezing it. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* The line under the title sits beside it where there is room, so the list starts a line higher. */}
        <div className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-3 break-words">
          <h1 className="text-page font-semibold text-ink">{title}</h1>
          {description ? <p className="min-w-0 text-sm text-slate-500">{description}</p> : null}
        </div>
        {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
