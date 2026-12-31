/** The whole application, hosted unchanged by the Next web app and by Electron. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BarChart3, BookOpen, Boxes, Landmark, CalendarDays, ChefHat, CookingPot, FilePenLine, IndianRupee, LayoutGrid, ListTree, MessageCircle, PackageCheck, ReceiptText, ScrollText, Settings as SettingsIcon, ShoppingCart, Tag, Truck, UserCog, Users, Wheat, Undo2 } from "lucide-react";
import { errorMessage, type ApiClient } from "@hetal/core/client";
import { ROLE_LABELS, formatMoney, mfaRequired, type Dashboard, type OrderSummary, type Permission, type SessionUser, type StockAlerts } from "@hetal/core";
import { Button, CommandPalette, ConfirmProvider, LinkProvider, Notice, PrintContext, ShortcutBar, ShortcutHelp, ShortcutProvider, Spinner, ToastProvider, keyLabel, refuseStrayFiles, useActiveShortcuts, useShortcuts, useToast, type Command } from "@hetal/ui";
import { AppContext, REFRESH_EVENT, useApp, useCan, type Nav, type Platform } from "./context";
import { ApprovalGate } from "./parts/Approval";
import { newDraftId, unfinished, useUnfinished } from "./drafts";
import { Mark } from "./parts/Logo";
import { MfaResetDialog } from "./parts/MfaReset";
import { AccountsScreen } from "./screens/Accounts";
import { AuditScreen } from "./screens/Audit";
import { CatalogueScreen } from "./screens/Catalogue";
import { BomsScreen } from "./screens/Boms";
import { CollectionsScreen } from "./screens/Collections";
import { CounterScreen } from "./screens/Counter";
import { FinishedStockScreen } from "./screens/FinishedStock";
import { MaterialsScreen } from "./screens/Materials";
import { ProductionScreen } from "./screens/Production";
import { PurchasesScreen } from "./screens/Purchases";
import { CustomerDetailScreen } from "./screens/CustomerDetail";
import { DeliveriesScreen } from "./screens/Deliveries";
import { ItemDetailScreen } from "./screens/ItemDetail";
import { OffersScreen } from "./screens/Offers";
import { CustomersScreen } from "./screens/Customers";
import { DraftsScreen } from "./screens/Drafts";
import { FloorScreen } from "./screens/Floor";
import { KitchenScreen } from "./screens/Kitchen";
import { LoginScreen } from "./screens/Login";
import { MfaScreen } from "./screens/Mfa";
import { OrderBookScreen } from "./screens/OrderBook";
import { OrderDetailScreen } from "./screens/OrderDetail";
import { OrderFormScreen } from "./screens/OrderForm";
import { PublicOrderScreen } from "./screens/PublicOrder";
import { ReturnsScreen } from "./screens/Returns";
import { ReportsScreen } from "./screens/Reports";
import { SettingsScreen, StaffScreen } from "./screens/Admin";
import { ImportScreen } from "./screens/Import";
import { TodayScreen } from "./screens/Today";
import { WhatsAppScreen } from "./screens/WhatsApp";
import { MenuSheet, PhoneTabBar, PhoneTopBar } from "./shell/PhoneNav";
import { Sidebar } from "./shell/Sidebar";
import { type Badges, type NavItem } from "./shell/nav";

const NAV: NavItem[] = [
  { to: "/", label: "Dashboard", short: "Dashboard", keys: "alt+h", icon: LayoutGrid, need: "orders.view", group: "Orders" },
  { to: "/counter", label: "Counter", short: "Counter", keys: "alt+b", icon: ShoppingCart, need: "pos", group: "Orders" },
  { to: "/orders", label: "Order book", short: "Orders", keys: "f4", icon: CalendarDays, need: "orders.view", group: "Orders" },
  { to: "/drafts", label: "Drafts", short: "Drafts", keys: "alt+t", icon: FilePenLine, need: "orders.view", group: "Orders" },
  { to: "/floor", label: "Packing & dispatch", short: "Packing", keys: "f7", icon: PackageCheck, need: "orders.view", group: "Orders" },
  { to: "/kitchen", label: "Kitchen sheet", short: "Kitchen", keys: "f6", icon: ChefHat, need: "orders.view", group: "Orders" },
  { to: "/deliveries", label: "Deliveries", short: "Delivery", keys: "alt+v", icon: Truck, need: "delivery", group: "Orders" },
  { to: "/collections", label: "Collections", short: "Collect", keys: "alt+m", icon: IndianRupee, need: "billing", group: "Orders" },
  { to: "/returns", label: "Returns", short: "Returns", keys: "alt+z", icon: Undo2, need: "billing", group: "Orders" },
  { to: "/materials", label: "Materials", short: "Materials", keys: "alt+i", icon: Wheat, need: "stock", group: "Stock" },
  { to: "/finished", label: "Finished stock", short: "Stock", keys: "alt+g", icon: Boxes, need: "stock", group: "Stock" },
  { to: "/purchases", label: "Purchases", short: "Buying", keys: "alt+p", icon: ReceiptText, need: "purchase", group: "Stock" },
  { to: "/boms", label: "BOMs", short: "BOMs", keys: "alt+k", icon: ListTree, need: "production", group: "Stock" },
  { to: "/production", label: "Production", short: "Making", keys: "alt+j", icon: CookingPot, need: "production", group: "Stock" },
  { to: "/customers", label: "Customers", short: "Customers", keys: "f8", icon: Users, need: "customers", group: "Shop" },
  { to: "/whatsapp", label: "WhatsApp", short: "WhatsApp", keys: "f9", icon: MessageCircle, need: "whatsapp", group: "Shop" },
  { to: "/catalogue", label: "Catalogue", short: "Catalogue", keys: "alt+c", icon: BookOpen, need: "catalogue", group: "Shop" },
  { to: "/offers", label: "Offers", short: "Offers", keys: "alt+o", icon: Tag, need: "discounts", group: "Shop" },
  { to: "/reports", label: "Reports", short: "Reports", keys: "alt+r", icon: BarChart3, need: "reports", group: "Manage" },
  { to: "/accounts", label: "Accounts", short: "Accounts", keys: "alt+e", icon: Landmark, need: "accounts", group: "Manage" },
  { to: "/audit", label: "Audit trail", short: "Audit", keys: "alt+l", icon: ScrollText, need: "audit", group: "Manage" },
  { to: "/staff", label: "Staff", short: "Staff", keys: "alt+u", icon: UserCog, need: "users", group: "Manage" },
  { to: "/settings", label: "Settings", short: "Settings", keys: "alt+s", icon: SettingsIcon, need: "settings", group: "Manage" },
];

function route(path: string): { element: ReactNode; need: Permission } {
  const [first, second, third] = path.split("/").filter(Boolean);
  if (first === "orders") {
    if (!second) return { element: <OrderBookScreen />, need: "orders.view" };
    if (second === "new") return { element: <OrderFormScreen draftId={third} />, need: "orders.write" };
    if (third === "edit") return { element: <OrderFormScreen orderRef={second} />, need: "orders.write" };
    return { element: <OrderDetailScreen orderRef={second} />, need: "orders.view" };
  }
  if (first === "catalogue" && second) {
    return { element: second === "box" ? <ItemDetailScreen kind="box" itemRef={third ?? ""} /> : <ItemDetailScreen kind="product" itemRef={second} />, need: "catalogue" };
  }
  // Reached from Settings, and open to fewer people than it.
  if (first === "settings" && second === "import") return { element: <ImportScreen />, need: "import" };
  if (first === "customers" && second) return { element: <CustomerDetailScreen customerRef={second} />, need: "customers" };
  const item = NAV.find((n) => n.to === `/${first ?? ""}`);
  const screens: Record<string, ReactNode> = {
    "/": <TodayScreen />,
    "/drafts": <DraftsScreen />,
    "/counter": <CounterScreen />,
    "/materials": <MaterialsScreen />,
    "/finished": <FinishedStockScreen />,
    "/purchases": <PurchasesScreen />,
    "/boms": <BomsScreen />,
    "/production": <ProductionScreen />,
    "/floor": <FloorScreen />,
    "/kitchen": <KitchenScreen />,
    "/customers": <CustomersScreen />,
    "/deliveries": <DeliveriesScreen />,
    "/collections": <CollectionsScreen />,
    "/returns": <ReturnsScreen />,
    "/offers": <OffersScreen />,
    "/accounts": <AccountsScreen />,
    "/audit": <AuditScreen />,
    "/whatsapp": <WhatsAppScreen />,
    "/reports": <ReportsScreen />,
    "/catalogue": <CatalogueScreen />,
    "/staff": <StaffScreen />,
    "/settings": <SettingsScreen />,
  };
  return item ? { element: screens[item.to], need: item.need } : { element: <TodayScreen />, need: "orders.view" };
}

/** The numbers beside the menu. */
function useWaiting(): Dashboard["outstanding"] | null {
  const { client } = useApp();
  const can = useCan();
  const [waiting, setWaiting] = useState<Dashboard["outstanding"] | null>(null);
  const allowed = can("orders.view");
  useEffect(() => {
    if (!allowed) return;
    const check = () =>
      void client
        .get<Dashboard>("/api/dashboard")
        .then(({ outstanding }) => setWaiting(outstanding))
        .catch(() => {});
    check();
    return client.onChanged(check);
  }, [client, allowed]);
  return waiting;
}

/** Beside the stock screens: materials running low, and sweets to make today or running low. */
function useStockBadges(): Badges {
  const { client } = useApp();
  const can = useCan();
  const [badges, setBadges] = useState<Badges>({});
  const allowed = can("stock") && can("orders.view");
  useEffect(() => {
    if (!allowed) return;
    const check = () =>
      void client
        .get<StockAlerts>("/api/stock/alerts")
        .then(({ materials, finished, toMake }) => setBadges({ "/materials": materials.length, "/finished": new Set([...finished.map((a) => a.itemId), ...toMake.map((t) => t.productId)]).size }))
        .catch(() => {});
    check();
    return client.onChanged((topics) => {
      if (topics.some((t) => t === "stock" || t === "orders" || t === "catalogue")) check();
    });
  }, [client, allowed]);
  return badges;
}

/** How many reminders stay on screen together: a computer left alone for a day must not fill up with them. */
const REMINDERS_KEPT = 4;

/**
 * Notices pushed by the server: a message that opens the screen that deals with it, and a system notification on the
 * desktop. A reminder stays until closed; news of something that just happened leaves by itself.
 */
function useNotices() {
  const { client, nav, platform } = useApp();
  const toast = useToast();
  const open = useRef(new Map<string, string>());
  useEffect(
    () =>
      client.onNotice(({ title, body, path, brief }) => {
        // The same reminder again replaces the one still on screen.
        const key = `${title}|${body}`;
        const earlier = open.current.get(key);
        if (earlier) toast.dismiss(earlier);
        const id: string = toast.info(
          <div>
            <p className="font-semibold">{title}</p>
            <p className="font-normal whitespace-pre-line">{body}</p>
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={() => {
                toast.dismiss(id);
                nav.push(path);
              }}
            >
              Open
            </Button>
          </div>,
          { duration: brief ? 10_000 : 0 },
        );
        open.current.delete(key);
        if (!brief) open.current.set(key, id);
        for (const [old, oldId] of [...open.current].slice(0, -REMINDERS_KEPT)) {
          toast.dismiss(oldId);
          open.current.delete(old);
        }
        platform.notify?.(title, body, path);
      }),
    [client, nav, platform, toast],
  );
}

/** The screens with a tab of their own on a phone: what this person opens most. Everything else is under "More". */
function phoneTabs(can: (permission: Permission) => boolean): string[] {
  if (can("orders.write")) return ["/", "/orders"];
  if (can("billing")) return ["/", "/collections", "/orders"];
  if (can("delivery")) return ["/deliveries", "/", "/orders"];
  if (can("kitchen")) return ["/", "/kitchen", "/floor"];
  return ["/", "/floor", "/orders"];
}

function Shell() {
  const { client, nav, platform, user, setUser } = useApp();
  const can = useCan();
  const toast = useToast();
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [menu, setMenu] = useState(false);
  const [resetting, setResetting] = useState(false);
  /** Only those who are asked for a code have an authenticator to reset. */
  const resetAuthenticator = user && mfaRequired(user.roles) ? () => (setMenu(false), setResetting(true)) : undefined;
  const main = useRef<HTMLElement>(null);
  const items = useMemo(() => NAV.filter((n) => can(n.need)), [can]);
  const current = route(nav.path);
  const waiting = useWaiting();
  const shelves = useStockBadges();
  const parked = useUnfinished(user?.id);
  useNotices();

  useEffect(() => {
    // Braces matter: scrollTo returns a promise in current Chromium, which React would try to call as a cleanup.
    main.current?.scrollTo(0, 0);
    setMenu(false);
  }, [nav.path]);

  const refresh = () => {
    window.dispatchEvent(new Event(REFRESH_EVENT));
    toast.info("Refreshed", { duration: 1500 });
  };
  /** Always a blank order: anything half typed stays in Drafts. */
  const newOrder = () => can("orders.write") && nav.push(`/orders/new/${newDraftId()}`);
  /** "Add an item" from anywhere: to the order being typed, or to a new one. Screens with their own list override this key. */
  const addItem = () => {
    if (can("orders.write")) nav.push(`/orders/new/${unfinished.latest(user!.id)?.id ?? newDraftId()}?add=1`);
  };
  const signOut = () => void client.logout().then(() => setUser(null));
  // The list's "Add item" does what Alt+A does on an order: a line on the one in front of you.
  const listed = useActiveShortcuts();
  const onScreen = useRef(listed);
  onScreen.current = listed;
  const addToOrder = () => {
    const own = onScreen.current.find((s) => s.keys === "alt+a" && (s.group === "Order form" || s.group === "This order" || s.group === "Counter"));
    if (own) own.run(new KeyboardEvent("keydown"));
    else addItem();
  };

  useEffect(() => platform.onCommand?.((path) => (path === "/orders/new" ? newOrder() : nav.push(path))), [platform, nav]);

  useShortcuts([
    { keys: "f1", label: "Help", group: "Anywhere", bar: true, run: () => setHelp(true) },
    { keys: "?", label: "Help", group: "Anywhere", run: () => setHelp(true) },
    { keys: "f2", label: "New order", group: "Anywhere", bar: true, disabled: !can("orders.write"), run: newOrder },
    { keys: "ctrl+n", label: "New order", group: "Anywhere", disabled: !can("orders.write"), run: newOrder },
    { keys: "alt+a", label: "Add item", group: "Anywhere", bar: true, fallback: true, disabled: !can("orders.write"), run: addItem },
    { keys: "f3", label: "Find", group: "Anywhere", bar: true, run: () => setPalette(true) },
    { keys: "ctrl+k", label: "Find", group: "Anywhere", run: () => setPalette(true) },
    { keys: "ctrl+f", label: "Find", group: "Anywhere", run: () => setPalette(true) },
    { keys: "f5", label: "Refresh", group: "Anywhere", run: refresh },
    ...items.map((n) => ({ keys: n.keys, label: n.label, group: "Go to", run: () => nav.push(n.to) })),
  ]);

  const commands: Command[] = useMemo(
    () => [
      ...(can("orders.write")
        ? [
            { id: "new", label: "New order", keys: "f2", run: newOrder },
            { id: "add", label: "Add item to the order being typed", keys: "alt+a", run: addToOrder },
          ]
        : []),
      ...items.map((n) => ({ id: n.to, label: `Go to ${n.label}`, keys: n.keys, run: () => nav.push(n.to) })),
      { id: "help", label: "Show keyboard shortcuts", keys: "f1", run: () => setHelp(true) },
      { id: "refresh", label: "Refresh", keys: "f5", run: refresh },
      ...(resetAuthenticator ? [{ id: "mfa-reset", label: "Reset authenticator", run: resetAuthenticator }] : []),
      { id: "logout", label: "Sign out", run: signOut },
    ],
    [nav, user, platform],
  );

  const search = useCallback(
    async (term: string): Promise<Command[]> => {
      const orders = await client.get<OrderSummary[]>("/api/orders", { search: term });
      return orders.slice(0, 12).map((o) => ({
        id: o.id,
        label: `${o.orderNo} · ${o.customerName}`,
        detail: `${o.requiredDate} · ${o.summary} · ${formatMoney(o.totalPaise)}`,
        run: () => nav.push(`/orders/${o.ref}`),
      }));
    },
    [client, nav],
  );

  const badges: Badges = { "/drafts": (waiting?.toConfirm ?? 0) + (waiting?.written ?? 0) + parked.length, "/whatsapp": waiting?.enquiries ?? 0, ...shelves };
  const initials = (user?.name ?? "").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const roles = user?.roles.map((r) => ROLE_LABELS[r]).join(", ") ?? "";
  const tabs = phoneTabs(can).flatMap((to) => items.filter((n) => n.to === to));
  const moreCount = items.reduce((sum, n) => sum + (tabs.includes(n) ? 0 : (badges[n.to] ?? 0)), 0);
  const openSearch = () => setPalette(true);
  const openMenu = () => setMenu(true);

  return (
    // Phone: bar, screen, tabs from top to bottom. From 640 px: the menu beside the screen. The padding keeps clear of notches.
    <div className="flex h-full flex-col bg-canvas pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] sm:flex-row sm:pt-[env(safe-area-inset-top)] sm:pb-[env(safe-area-inset-bottom)]">
      <PhoneTopBar items={items} initials={initials} onMenu={openMenu} />
      <Sidebar items={items} badges={badges} initials={initials} roles={roles} canOrder={can("orders.write")} onNewOrder={newOrder} onSearch={openSearch} onMenu={openMenu} onSignOut={signOut} onResetAuthenticator={resetAuthenticator} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#fbfbfc] sm:border-l sm:border-border lg:my-1 lg:mr-1 lg:rounded-xl lg:border lg:shadow-sm">
        <main id="main-content" ref={main} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {/* Screens set their own width; this only stops the few that do not from stretching across a very wide monitor. */}
          <div className="mx-auto w-full max-w-[120rem]">
            {can(current.need) ? (
              <div key={nav.path}>{current.element}</div>
            ) : (
              <div className="p-6">
                <Notice tone="warning">Your role does not include this screen.</Notice>
              </div>
            )}
          </div>
        </main>
        {/* Search is F3 here and a button in the menu, so the whole width is for the keys. */}
        <ShortcutBar />
      </div>

      <PhoneTabBar tabs={tabs} badges={badges} moreCount={moreCount} menuOpen={menu} canOrder={can("orders.write")} onNewOrder={newOrder} onSearch={openSearch} onMenu={openMenu} />

      <MenuSheet open={menu} onClose={() => setMenu(false)} items={items} badges={badges} initials={initials} roles={roles} onRefresh={refresh} onSignOut={signOut} onResetAuthenticator={resetAuthenticator} />
      <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} search={can("orders.view") ? search : undefined} />
      <ShortcutHelp open={help} onClose={() => setHelp(false)} />
      <ApprovalGate />
      {resetting ? (
        <MfaResetDialog
          onClose={() => setResetting(false)}
          onReset={(next) => {
            setResetting(false);
            // The new authenticator is set up straight away, over the app.
            setUser(next);
          }}
        />
      ) : null}
    </div>
  );
}

function Root() {
  const { client, nav, platform, user, setUser } = useApp();
  const [state, setState] = useState<"loading" | "ready" | "offline">("loading");
  const [problem, setProblem] = useState("");
  const publicToken = /^\/order\/([^/]+)$/.exec(nav.path)?.[1];

  const restore = useCallback(() => {
    setState("loading");
    client
      .me()
      .then((me) => {
        setUser(me);
        setState("ready");
        // Started with the computer and nobody signed in: say so, or the notifications are missed without a word.
        if (!me) platform.notify?.("Sign in to get notifications", "Hetal Homemade's ERP is running, but nobody is signed in.", undefined, true);
      })
      .catch((err) => {
        setProblem(errorMessage(err));
        setState("offline");
      });
  }, [client, setUser, platform]);

  useEffect(() => {
    if (!publicToken) restore();
  }, [restore, publicToken]);
  // The network or the server may come later than the app, especially at Windows start-up.
  useEffect(() => {
    if (state !== "offline") return;
    const timer = setTimeout(restore, 15_000);
    return () => clearTimeout(timer);
  }, [state, restore]);
  useEffect(
    () =>
      client.onSignedOut(() => {
        setUser(null);
        platform.notify?.("Signed out", "Sign in again to keep getting notifications.", undefined, true);
      }),
    [client, setUser, platform],
  );

  /** The app has been open for this sign-in: a code falling due locks it where it is, rather than closing it. */
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!user) setEntered(false);
    else if (user.mfa === "ok") setEntered(true);
  }, [user]);
  // The server decides when the code is due. It is asked when it refuses something, and when the clock here says so.
  const recheck = useCallback(() => void client.me().then((me) => me && setUser(me), () => {}), [client, setUser]);
  useEffect(() => client.onMfaNeeded(recheck), [client, recheck]);
  useEffect(() => {
    if (user?.mfa !== "ok" || !user.mfaUntil) return;
    const due = () => {
      if (Date.now() >= Date.parse(user.mfaUntil!)) recheck();
    };
    const timer = setInterval(due, 30_000);
    window.addEventListener("focus", due);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", due);
    };
  }, [user, recheck]);
  // While a code is owed the server sends nothing, so whoever is away is told.
  const owed = Boolean(user) && user?.mfa !== "ok";
  useEffect(() => {
    if (owed) platform.notify?.("Enter your code", "Notifications are paused until you do.", undefined, true);
  }, [owed, platform]);
  const passed = useCallback(
    (me: SessionUser) => {
      setUser(me);
      // Whatever was refused while locked is read again.
      window.dispatchEvent(new Event(REFRESH_EVENT));
    },
    [setUser],
  );

  if (publicToken) {
    // Opened on a customer's phone: kept clear of the notch and the home indicator.
    return (
      <div className="h-full pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
        <PublicOrderScreen token={publicToken} />
      </div>
    );
  }
  if (state === "loading") {
    return (
      <div className="grid h-full place-items-center">
        <span className="rise-in flex flex-col items-center gap-4">
          <Mark size={52} />
          <Spinner size="md" />
        </span>
      </div>
    );
  }
  if (state === "offline") {
    return (
      <div className="grid h-full place-items-center p-4">
        <div className="rise-in max-w-sm space-y-3 text-center">
          <Notice tone="error">{problem}</Notice>
          <Button onClick={restore}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!user) return <LoginScreen />;
  return (
    <>
      {user.mfa === "ok" || entered ? <Shell /> : null}
      {user.mfa === "ok" ? null : <MfaScreen onDone={passed} />}
    </>
  );
}

export function HetalApp({ client, nav, platform }: { client: ApiClient; nav: Nav; platform: Platform }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const state = useMemo(() => ({ client, nav, platform, user, setUser }), [client, nav, platform, user]);
  const links = useMemo(() => ({ href: platform.href, navigate: nav.push }), [platform, nav]);
  useEffect(() => refuseStrayFiles(), []);
  return (
    <AppContext.Provider value={state}>
      <LinkProvider adapter={links}>
        <ToastProvider>
          <ConfirmProvider>
            <ShortcutProvider>
              <PrintContext.Provider value={platform.print ?? null}>
                <Root />
              </PrintContext.Provider>
            </ShortcutProvider>
          </ConfirmProvider>
        </ToastProvider>
      </LinkProvider>
    </AppContext.Provider>
  );
}
