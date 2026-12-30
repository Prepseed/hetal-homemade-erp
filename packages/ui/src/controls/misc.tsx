import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Minus, Plus } from "lucide-react";
import { cn } from "../lib/cn";

export function Stepper({ value, onChange, min = 0, max = 9999, invalid, "aria-label": ariaLabel }: { value: number; onChange: (v: number) => void; min?: number; max?: number; invalid?: boolean; "aria-label": string }) {
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.trunc(v) || 0));
  const button = "grid w-9 shrink-0 place-content-center text-slate-600 hover:bg-slate-100 disabled:opacity-40 pointer-coarse:w-10";
  return (
    <div className={cn("flex overflow-hidden rounded-control border bg-surface shadow-xs focus-within:border-brand-600 focus-within:ring-1 focus-within:ring-brand-600", invalid ? "border-red-600" : "border-border-control")}>
      <button type="button" tabIndex={-1} aria-label="One less" className={button} disabled={value <= min} onClick={() => onChange(clamp(value - 1))}>
        <Minus size={14} />
      </button>
      <input
        inputMode="numeric"
        aria-label={ariaLabel}
        className="w-full min-w-0 bg-transparent py-1.5 text-center text-sm font-semibold tabular-nums outline-none pointer-coarse:min-h-11 pointer-coarse:text-base"
        value={value === 0 ? "" : value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(Math.min(max, Number(e.target.value.replace(/\D/g, "")) || 0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            onChange(clamp(value + (e.key === "ArrowUp" ? 1 : -1)));
          }
        }}
      />
      <button type="button" tabIndex={-1} aria-label="One more" className={button} disabled={value >= max} onClick={() => onChange(clamp(value + 1))}>
        <Plus size={14} />
      </button>
    </div>
  );
}

/** Counts up to a number when it first shows or changes; jumps straight there for anyone who asked for less motion. */
export function useCountUp(target: number, ms = 600): number {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = target;
      setShown(target);
      return;
    }
    const start = from.current;
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - began) / ms));
      from.current = Math.round(start + (target - start) * (1 - (1 - t) ** 3));
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return shown;
}

export function StatCard({ label, value, hint, icon, tone = "plain", onClick }: { label: string; value: number | string; hint?: ReactNode; icon?: ReactNode; tone?: "plain" | "warn" | "brand"; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  // Numbers count up; text such as a weight is shown as it is.
  const counted = useCountUp(typeof value === "number" ? value : 0);
  const shown = typeof value === "number" ? counted : value;
  const waiting = value !== 0;
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn("group rounded-card bg-surface px-3 py-2 text-left shadow-sm ring-1 ring-border", onClick && "card-interactive hover:ring-brand-300")}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-xs font-medium text-slate-600">{label}</span>
        {icon ? (
          <span
            aria-hidden="true"
            className={cn(
              "grid size-5 shrink-0 place-content-center rounded-md transition-transform duration-(--motion-base) group-hover:scale-110 [&>svg]:size-3",
              !waiting ? "bg-slate-100 text-slate-400" : tone === "warn" ? "bg-status-warning-bg text-status-warning-fg" : "bg-brand-100 text-brand-700",
            )}
          >
            {icon}
          </span>
        ) : null}
      </span>
      <span className={cn("block text-stat font-semibold tabular-nums", waiting ? "text-ink" : "text-slate-300")}>{shown}</span>
      {hint ? <span className="block text-xs leading-4 text-slate-500">{hint}</span> : null}
    </Tag>
  );
}

export interface MenuItem {
  label: string;
  keys?: string;
  disabled?: boolean;
  danger?: boolean;
  run: () => void;
}

/** Right-click menu, as in any Windows program. Render `menu` once and call `openMenu` from `onContextMenu`. */
export function useContextMenu() {
  const [state, setState] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setState(null), []);

  useEffect(() => {
    if (!state) return;
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener("mousedown", away);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [state, close]);

  const openMenu = useCallback((event: MouseEvent, items: MenuItem[]) => {
    event.preventDefault();
    // Kept on screen: rows are taller under a finger.
    const row = window.matchMedia("(pointer: coarse)").matches ? 44 : 36;
    setState({ x: Math.max(8, Math.min(event.clientX, window.innerWidth - 240)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - items.length * row - 16)), items });
  }, []);

  const menu = state
    ? createPortal(
        <div
          ref={ref}
          role="menu"
          style={{ position: "fixed", left: state.x, top: state.y }}
          className="z-[80] max-h-[calc(100dvh-1rem)] w-56 overflow-y-auto rounded-control border border-border bg-surface-raised p-1 shadow-xl"
          onKeyDown={(e) => {
            const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
            const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              buttons[(at + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
            }
          }}
        >
          {state.items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                close();
                item.run();
              }}
              className={cn("flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-sm hover:bg-brand-100 focus:bg-brand-100 focus:outline-none disabled:opacity-40 pointer-coarse:min-h-11", item.danger && "text-red-700")}
            >
              {item.label}
              {item.keys ? <span className="text-xs text-slate-500 pointer-coarse:hidden">{item.keys}</span> : null}
            </button>
          ))}
        </div>,
        document.body,
      )
    : null;

  return { openMenu, menu };
}
