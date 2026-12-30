/**
 * The frame on a phone (below 640 px): a slim bar on top, and at the bottom, under the thumb, the two screens used most,
 * New order, Search and More. More is a sheet holding every menu entry and the account.
 */
import { ChevronLeft, LogOut, Menu as MenuIcon, Plus, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { Button, IconButton, Link, Modal, cn } from "@hetal/ui";
import { useApp } from "../context";
import { Mark } from "../parts/Logo";
import { NAV_GROUPS, isActive, type Badges, type NavItem } from "./nav";

export function PhoneTopBar({ items, initials, onMenu }: { items: NavItem[]; initials: string; onMenu: () => void }) {
  const { nav } = useApp();
  const section = items.find((n) => isActive(nav.path, n.to));
  // A record opened from a list ("/orders/ab12"): the way back to the list, where the thumb of a browser's Back is not.
  const inside = section && section.to !== "/" && nav.path !== section.to ? section : undefined;
  return (
    <header className="no-print shrink-0 border-b border-border bg-surface pt-[env(safe-area-inset-top)] sm:hidden">
      <div className="flex h-12 items-center gap-2 px-3">
        {inside ? <IconButton className="-ml-2" icon={<ChevronLeft size={20} />} label={`Back to ${inside.label}`} onClick={() => nav.push(inside.to)} /> : <Mark size={28} />}
        <p className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{inside ? inside.label : "Hetal's Homemade"}</p>
        <button type="button" aria-label="Menu and account" onClick={onMenu} className="-mr-1.5 grid size-11 shrink-0 place-content-center rounded-full">
          <span className="grid size-8 place-content-center rounded-full bg-ink text-xs font-semibold text-white">{initials}</span>
        </button>
      </div>
    </header>
  );
}

const TAB = "relative flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-medium";

function Count({ value }: { value: number }) {
  return value ? <span className="absolute top-1 left-[calc(50%+0.25rem)] min-w-4 rounded-full bg-brand-500 px-1 text-center text-[10px] leading-4 font-semibold text-ink tabular-nums">{value}</span> : null;
}

export function PhoneTabBar({
  tabs,
  badges,
  moreCount,
  menuOpen,
  canOrder,
  onNewOrder,
  onSearch,
  onMenu,
}: {
  /** The screens given their own tab, in order. */
  tabs: NavItem[];
  badges: Badges;
  /** What is waiting behind "More". */
  moreCount: number;
  menuOpen: boolean;
  canOrder: boolean;
  onNewOrder: () => void;
  onSearch: () => void;
  onMenu: () => void;
}) {
  const { nav } = useApp();
  const onTab = tabs.some((n) => isActive(nav.path, n.to)) || (canOrder && nav.path.startsWith("/orders/new"));
  return (
    <nav data-tabbar aria-label="Main" className="no-print grid shrink-0 auto-cols-fr grid-flow-col border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] sm:hidden">
      {tabs.map((n) => {
        // A blank order belongs to "New", not to the order book.
        const active = isActive(nav.path, n.to) && !nav.path.startsWith("/orders/new");
        return (
          <Link key={n.to} href={n.to} aria-current={active ? "page" : undefined} className={cn(TAB, active ? "text-ink" : "text-slate-500")}>
            <span className={cn("grid h-6 w-12 place-content-center rounded-full transition-colors", active && "bg-brand-100 text-brand-800")}>
              <n.icon size={19} strokeWidth={1.75} />
            </span>
            <span className="max-w-full truncate">{n.short}</span>
            <Count value={badges[n.to] ?? 0} />
          </Link>
        );
      })}
      {canOrder ? (
        <button type="button" aria-label="New order" onClick={onNewOrder} className={cn(TAB, "text-ink")}>
          <span className="grid size-9 place-content-center rounded-full bg-brand-500 shadow-md">
            <Plus size={22} />
          </span>
          <span>New</span>
        </button>
      ) : null}
      <button type="button" aria-label="Search" onClick={onSearch} className={cn(TAB, "text-slate-500")}>
        <span className="grid h-6 place-content-center">
          <Search size={19} strokeWidth={1.75} />
        </span>
        <span>Search</span>
      </button>
      <button type="button" aria-label="More menus" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={onMenu} className={cn(TAB, onTab ? "text-slate-500" : "text-ink")}>
        <span className={cn("grid h-6 w-12 place-content-center rounded-full", !onTab && "bg-brand-100 text-brand-800")}>
          <MenuIcon size={19} strokeWidth={1.75} />
        </span>
        <span>More</span>
        <Count value={moreCount} />
      </button>
    </nav>
  );
}

/** Every menu entry, spelled out: the phone's "More", and the menu button of the tablet rail. */
export function MenuSheet({
  open,
  onClose,
  items,
  badges,
  initials,
  roles,
  onRefresh,
  onSignOut,
  onResetAuthenticator,
}: {
  open: boolean;
  onClose: () => void;
  items: NavItem[];
  badges: Badges;
  initials: string;
  roles: string;
  onRefresh: () => void;
  onSignOut: () => void;
  onResetAuthenticator?: () => void;
}) {
  const { nav, user, platform } = useApp();
  return (
    <Modal open={open} onClose={onClose} title="Menu" size="md">
      {NAV_GROUPS.map((group) => {
        const list = items.filter((n) => n.group === group);
        if (!list.length) return null;
        return (
          <section key={group} className="mb-3">
            <h3 className="mb-1.5 text-overline font-semibold text-slate-500 uppercase">{group}</h3>
            <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
              {list.map((n) => {
                const active = isActive(nav.path, n.to);
                return (
                  <Link
                    key={n.to}
                    href={n.to}
                    onClick={onClose}
                    aria-current={active ? "page" : undefined}
                    className={cn("relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-0.5 py-1.5 text-center text-[11px] leading-tight font-medium sm:text-xs", active ? "border-brand-300 bg-brand-50 text-ink" : "border-border text-slate-700 hover:bg-slate-50")}
                  >
                    <n.icon size={20} strokeWidth={1.75} className={active ? "text-brand-700" : "text-slate-500"} />
                    <span className="max-w-full">{n.label}</span>
                    {badges[n.to] ? <span className="absolute top-1 right-1 min-w-4 rounded-full bg-brand-500 px-1 text-center text-[10px] leading-4 font-semibold text-ink tabular-nums">{badges[n.to]}</span> : null}
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
      <div className="flex flex-wrap items-center gap-2.5 border-t border-border pt-4">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-content-center rounded-full bg-ink text-xs font-semibold text-white">
          {initials}
        </span>
        <span className="min-w-0 flex-1 basis-32 leading-tight">
          <span className="block truncate text-sm font-semibold">{user?.name}</span>
          <span className="block truncate text-[11px] text-slate-500">{roles}</span>
        </span>
        <IconButton
          icon={<RefreshCw size={16} />}
          label="Refresh"
          variant="secondary"
          onClick={() => {
            onClose();
            onRefresh();
          }}
        />
        {onResetAuthenticator ? <IconButton icon={<ShieldCheck size={16} />} label="Reset authenticator" variant="secondary" onClick={onResetAuthenticator} /> : null}
        <Button variant="secondary" size="sm" onClick={onSignOut}>
          <LogOut size={14} /> Sign out
        </Button>
      </div>
    </Modal>
  );
}
