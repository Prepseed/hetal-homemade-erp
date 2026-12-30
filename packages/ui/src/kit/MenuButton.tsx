import { forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../lib/cn";
import { Button, type ButtonVariant } from "./Button";
import { FloatingPanel, useFloatingPanel } from "./FloatingPanel";

export interface MenuButtonItem {
  key: string;
  label: string;
  /** A second line saying what is in it. */
  description?: string;
  run: () => void;
}

export interface MenuButtonProps {
  label: ReactNode;
  items: readonly MenuButtonItem[];
  variant?: ButtonVariant;
  loading?: boolean;
}

export interface MenuButtonHandle {
  /** Opens the menu (for a keyboard shortcut). */
  open(): void;
}

/**
 * A button that drops down a short list of actions. Arrows move, Enter or the number beside a row picks it, Esc closes. While it is open
 * it owns the keyboard, so the screen's single-key shortcuts do not fire behind it.
 */
export const MenuButton = forwardRef<MenuButtonHandle, MenuButtonProps>(function MenuButton({ label, items, variant = "secondary", loading }, ref) {
  const floating = useFloatingPanel<HTMLDivElement>({ width: 300, align: "end", preferredHeight: items.length * 52 + 8, mayCover: true });
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => ({ open: floating.show }), [floating.show]);

  const buttons = () => [...(floating.panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
  useEffect(() => {
    if (floating.open) buttons()[0]?.focus();
  }, [floating.open]);

  const close = () => {
    floating.hide();
    trigger.current?.focus();
  };
  const pick = (item: MenuButtonItem | undefined) => {
    if (!item) return;
    close();
    item.run();
  };

  return (
    <div ref={floating.anchorRef} className="inline-block">
      <Button ref={trigger} variant={variant} loading={loading} aria-haspopup="menu" aria-expanded={floating.open} onClick={floating.toggle}>
        {label}
        <ChevronDown size={16} aria-hidden="true" />
      </Button>
      <FloatingPanel
        floating={floating}
        role="menu"
        className="p-1"
        onEscape={close}
        onKeyDown={(e) => {
          if (e.key === "Tab") return floating.hide();
          if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Enter" || e.key === " ") return;
          e.preventDefault();
          const all = buttons();
          const at = all.indexOf(document.activeElement as HTMLButtonElement);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
          else if (e.key === "Home") all[0]?.focus();
          else if (e.key === "End") all[all.length - 1]?.focus();
          else if (/^[1-9]$/.test(e.key)) pick(items[Number(e.key) - 1]);
        }}
      >
        {items.map((item, i) => (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            onClick={() => pick(item)}
            className={cn("flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-brand-100 focus:bg-brand-100 focus:outline-none pointer-coarse:min-h-11")}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-slate-900">{item.label}</span>
              {item.description ? <span className="block text-xs text-slate-600">{item.description}</span> : null}
            </span>
            {i < 9 ? <kbd className="mt-0.5 rounded border border-slate-300 bg-surface px-1.5 font-mono text-[11px] leading-5 text-slate-600 pointer-coarse:hidden">{i + 1}</kbd> : null}
          </button>
        ))}
      </FloatingPanel>
    </div>
  );
});
