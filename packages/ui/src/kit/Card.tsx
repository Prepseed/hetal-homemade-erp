import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";
import type { IconComponent } from "./Button";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Inner padding (default true). Pass false for full-bleed content such as a `DataTable`; `CardHeader` then adds its
   * own padding so the title still lines up.
   */
  padded?: boolean;
  /**
   * For a card that is itself a link or a button (clickable): it lifts a hair and gets a larger soft shadow on hover, and shrinks 1 % while
   * pressed. Purely visual (add the `<a>` / `onClick` yourself); omit it for a static card.
   */
  interactive?: boolean;
}

/** The card surface: `rounded-card bg-surface shadow-md ring-1 ring-border` (a hairline plus a barely-there shadow; 12 px padding on a phone, 14 from `sm`). Server-component compatible. */
export function Card({ padded = true, interactive = false, className, ...rest }: CardProps) {
  return (
    // `group/card` + data-flush lets CardHeader react to the unpadded variant without a React context (keeps Card hook-free).
    <div
      data-flush={padded ? undefined : ""}
      className={cn("group/card rounded-card bg-surface shadow-sm ring-1 ring-border", padded && "p-3 sm:p-3.5", interactive && "card-interactive cursor-pointer", className)}
      {...rest}
    />
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Small leading icon beside the title. */
  icon?: IconComponent;
  /** Right-aligned slot (button, link, menu). */
  action?: ReactNode;
  /** Heading element for the title. Defaults to "h2". */
  as?: "h2" | "h3" | "h4";
  className?: string;
}

/** Title row for a `Card`: title (+ optional description) on the left, `action` on the right. */
export function CardHeader({ title, description, icon: Icon, action, as: Heading = "h2", className }: CardHeaderProps) {
  return (
    // The action drops under the title when the card is too narrow for both.
    <div className={cn("mb-2 flex flex-wrap items-start justify-between gap-2 group-data-[flush]/card:px-3 group-data-[flush]/card:pt-3 sm:group-data-[flush]/card:px-3.5", className)}>
      <div className="min-w-0 flex-1 basis-40">
        <Heading className="flex items-center gap-2 text-base font-semibold text-slate-900">
          {Icon ? <Icon size={16} className="shrink-0 text-slate-500" /> : null}
          {title}
        </Heading>
        {description ? <p className="text-xs text-slate-500">{description}</p> : null}
      </div>
      {action ? <div className="max-w-full shrink-0">{action}</div> : null}
    </div>
  );
}

/** Content region of a `Card`. Inside an unpadded (`padded={false}`) card it supplies its own horizontal/bottom padding. */
export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("group-data-[flush]/card:px-3 group-data-[flush]/card:pb-3 sm:group-data-[flush]/card:px-3.5 sm:group-data-[flush]/card:pb-3.5", className)} {...rest} />;
}
