/** What an entry of the menu is, shared by the sidebar, the rail and the phone's tab bar and menu sheet. */
import type { LucideIcon } from "lucide-react";
import type { Permission } from "@hetal/core";

export type NavGroup = "Orders" | "Stock" | "Shop" | "Manage";

export interface NavItem {
  to: string;
  label: string;
  /** Fits under an icon in the narrow rail and in the phone's tab bar. */
  short: string;
  keys: string;
  icon: LucideIcon;
  need: Permission;
  group: NavGroup;
}

/** The number beside each menu entry, by its address. */
export type Badges = Record<string, number>;

export const NAV_GROUPS: NavGroup[] = ["Orders", "Stock", "Shop", "Manage"];

/** The entry a path belongs to: `/orders/ab12` is the order book's. */
export const isActive = (path: string, to: string) => (to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`));
