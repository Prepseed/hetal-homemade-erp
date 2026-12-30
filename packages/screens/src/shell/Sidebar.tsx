/**
 * The menu from 640 px up: a narrow rail of icons with captions on a tablet, the full sidebar with its keys from 1280 px.
 * A screen with little height (`short:`, `shorter:`) gets tighter rows, so the whole menu fits a 1366x768 laptop;
 * on a phone held sideways (`squat:`) the logo makes way for the menu.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { LogOut, Menu as MenuIcon, Plus, Search, ShieldCheck } from "lucide-react";
import { Button, IconButton, Kbd, Link, cn, keyLabel } from "@hetal/ui";
import { useApp } from "../context";
import { Mark } from "../parts/Logo";
import { isActive, type Badges, type NavItem } from "./nav";

/** The menu entries, with one highlight that glides to wherever you are. */
function SideNav({ items, badges }: { items: NavItem[]; badges: Badges }) {
  const { nav } = useApp();
  const list = useRef<HTMLElement>(null);
  const [mark, setMark] = useState<{ y: number; h: number } | null>(null);
  /** Whether entries are scrolled out of sight above or below. */
  const [more, setMore] = useState({ above: false, below: false });
  const here = items.find((n) => isActive(nav.path, n.to))?.to;

  useLayoutEffect(() => {
    const root = list.current;
    if (!root) return;
    const edges = () => {
      const above = root.scrollTop > 2;
      const below = root.scrollTop + root.clientHeight < root.scrollHeight - 2;
      setMore((was) => (was.above === above && was.below === below ? was : { above, below }));
    };
    const measure = () => {
      const link = root.querySelector<HTMLElement>('[aria-current="page"]');
      setMark(link ? { y: link.offsetTop, h: link.offsetHeight } : null);
      edges();
    };
    // Where the menu scrolls, the current entry is brought into it (this list only, never the page).
    const link = root.querySelector<HTMLElement>('[aria-current="page"]');
    if (link && link.offsetTop < root.scrollTop) root.scrollTop = link.offsetTop - 8;
    else if (link && link.offsetTop + link.offsetHeight > root.scrollTop + root.clientHeight) root.scrollTop = link.offsetTop + link.offsetHeight - root.clientHeight + 8;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    root.addEventListener("scroll", edges, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", edges);
    };
  }, [here, items.length]);

  // A soft edge says there is more to scroll to.
  const fade = more.above || more.below ? `linear-gradient(to bottom, ${more.above ? "transparent, #000 1.5rem" : "#000"}, ${more.below ? "#000 calc(100% - 1.5rem), transparent" : "#000"})` : undefined;

  return (
    <nav ref={list} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 [scrollbar-width:none] xl:px-2.5" style={{ maskImage: fade }} aria-label="Main">
      {mark ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-2 left-2 rounded-lg bg-surface shadow-sm ring-1 ring-border transition-[transform,height] duration-(--motion-slow) ease-(--ease-emphasized) xl:right-2.5 xl:left-2.5"
          style={{ transform: `translateY(${mark.y}px)`, height: mark.h }}
        >
          <span className="absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-brand-500" />
        </span>
      ) : null}
      {items.map((n, i) => (
        <div key={n.to}>
          {items[i - 1]?.group !== n.group ? (
            <>
              {/* A hairline where there is no room for the group's name. */}
              {i ? <div aria-hidden="true" className="mx-2 my-1 border-t border-border xl:hidden xl:shorter:my-0.5 xl:shorter:block" /> : null}
              <p className="hidden px-3 pt-2 pb-0.5 text-overline font-semibold text-slate-400 uppercase xl:block xl:short:pt-1 xl:short:pb-0 xl:shorter:hidden">{n.group}</p>
            </>
          ) : null}
          <Link
            href={n.to}
            title={`${n.label} (${keyLabel(n.keys)})`}
            aria-current={isActive(nav.path, n.to) ? "page" : undefined}
            className={cn(
              "group relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 font-medium transition-colors max-xl:short:gap-0 max-xl:short:py-1",
              // A finger still needs a full row, however short the screen.
              "xl:h-8 xl:flex-row xl:justify-start xl:gap-2 xl:px-2.5 xl:py-0 xl:text-sm xl:short:h-6.5 xl:shorter:h-6 xl:pointer-coarse:h-10 xl:short:pointer-coarse:h-10",
              isActive(nav.path, n.to) ? "text-ink" : "text-slate-600 hover:bg-slate-200/60 hover:text-ink",
            )}
          >
            <n.icon size={17} strokeWidth={1.75} className={cn("shrink-0 transition-transform duration-(--motion-base) group-hover:scale-110", isActive(nav.path, n.to) && "text-brand-700")} />
            <span className="max-w-full truncate text-[10px] leading-3 xl:hidden">{n.short}</span>
            <span className="hidden flex-1 truncate xl:inline">{n.label}</span>
            {badges[n.to] ? (
              <span className="rise-in absolute top-0.5 right-0.5 min-w-4 rounded-full bg-brand-500 px-1 text-center text-[10px] leading-4 font-semibold text-ink tabular-nums xl:static xl:min-w-5">{badges[n.to]}</span>
            ) : null}
            {/* The menu is where the keys are learnt: on show wherever there is a keyboard. */}
            <Kbd className="hidden min-w-10 shrink-0 text-center xl:inline-block xl:pointer-coarse:hidden">{keyLabel(n.keys)}</Kbd>
          </Link>
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({
  items,
  badges,
  initials,
  roles,
  canOrder,
  onNewOrder,
  onSearch,
  onMenu,
  onSignOut,
  onResetAuthenticator,
}: {
  items: NavItem[];
  badges: Badges;
  initials: string;
  roles: string;
  canOrder: boolean;
  onNewOrder: () => void;
  onSearch: () => void;
  /** The rail has no room for names: this opens every entry, spelled out, with the account. */
  onMenu: () => void;
  onSignOut: () => void;
  /** Absent for those who have no authenticator. */
  onResetAuthenticator?: () => void;
}) {
  const { user } = useApp();
  return (
    <aside className="no-print hidden w-[4.5rem] shrink-0 flex-col sm:flex xl:w-60">
      <div className="flex shrink-0 items-center justify-center gap-2 px-3 pt-3 pb-2 short:pt-2 shorter:pt-1.5 shorter:pb-1 squat:hidden xl:justify-start">
        <Mark size={28} />
        <span className="hidden min-w-0 leading-tight xl:block">
          <span className="block truncate font-semibold tracking-tight">Hetal's Homemade</span>
          <span className="block text-[11px] text-slate-500">Order desk</span>
        </span>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 px-2.5 pb-1 squat:gap-1 squat:pt-2 xl:flex-row">
        {canOrder ? (
          <Button className="xl:flex-1" onClick={onNewOrder} aria-label="New order" title={`New order (${keyLabel("f2")})`}>
            <Plus size={16} />
            <span className="hidden xl:inline">New order</span>
            <span className="hidden rounded bg-white/45 px-1 text-[10px] font-medium xl:inline xl:pointer-coarse:hidden">{keyLabel("f2")}</span>
          </Button>
        ) : null}
        <Button variant="secondary" className={cn("px-3", !canOrder && "xl:flex-1")} onClick={onSearch} aria-label="Search" title={`Search (${keyLabel("ctrl+k")})`}>
          <Search size={16} />
          {canOrder ? null : <span className="hidden xl:inline">Search</span>}
        </Button>
      </div>
      <SideNav items={items} badges={badges} />
      <div className="flex shrink-0 justify-center p-2 squat:p-0.5 xl:hidden">
        <IconButton icon={<MenuIcon size={18} />} label="Full menu and account" onClick={onMenu} />
      </div>
      <div className="hidden shrink-0 items-center gap-2 p-3 short:py-1.5 shorter:py-1 xl:flex">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-content-center rounded-full bg-ink text-xs font-semibold text-white">
          {initials}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-sm font-semibold">{user?.name}</span>
          <span className="block truncate text-[11px] text-slate-500">{roles}</span>
        </span>
        {/* Side by side with no gap, so the name keeps its room. */}
        <span className="-mr-1.5 flex shrink-0">
          {onResetAuthenticator ? <IconButton icon={<ShieldCheck size={16} />} label="Reset authenticator" variant="ghost" onClick={onResetAuthenticator} /> : null}
          <IconButton icon={<LogOut size={16} />} label="Sign out" variant="ghost" onClick={onSignOut} />
        </span>
      </div>
    </aside>
  );
}
