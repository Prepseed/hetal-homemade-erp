/**
 * The Windows and macOS shell around the shared screens: windows, menu, tray (Windows) or Dock menu (Mac), global
 * hotkey, jump list, notifications and the encrypted session token. All business logic is on the server; nothing here
 * reads or changes an order.
 *
 * Closing the last window hides it: the page stays connected, so notifications keep coming until the app is quit.
 */
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  clipboard,
  globalShortcut,
  ipcMain,
  nativeImage,
  net,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { registerPrinting } from "./print";

/** Built into the app (see scripts/build-main.mjs). Nobody using it is asked for this, or can change it. */
declare const __SERVER__: string;

const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";
/** A copy run from source has its own identity: Windows takes an app's name and icon from the shortcut that carries it. */
const APP_ID = app.isPackaged ? "com.hetalshomemade.erp" : "com.hetalshomemade.erp.dev";
/** Fixed, so a click on an old notification still finds the app. */
const TOAST_ACTIVATOR = app.isPackaged ? "{33D129AA-A32C-4757-A4A2-50CEAB230FB6}" : "{2D1552B6-E88D-4BF9-BDAE-2A3898DFFDA6}";
const APP_ORIGIN = "app://hetal";
const DEV_URL = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
const ICON = path.join(__dirname, "../build/icon.png");
/** Windows picks the size it needs out of the .ico, sharper than shrinking one picture. */
const WINDOW_ICON = isWindows ? path.join(__dirname, "../build/icon.ico") : ICON;

interface Config {
  window?: { x: number; y: number; width: number; height: number; maximized: boolean };
  /** On unless switched off from the tray or About. */
  startAtLogin?: boolean;
  toldAboutBackground?: boolean;
}

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
app.setName("Hetal Homemade's ERP");
app.setAppUserModelId(APP_ID);
if (isWindows) app.setToastActivatorCLSID(TOAST_ACTIVATOR);
// Its own folder too, or an installed copy running in the background would stop this one from starting.
if (!app.isPackaged) {
  const folder = path.join(app.getPath("appData"), "Hetal Homemade's ERP (dev)");
  fs.mkdirSync(folder, { recursive: true });
  app.setPath("userData", folder);
}

let config: Config = {};
let tray: Tray | null = null;
let quitting = false;

const dataFile = (name: string) => path.join(app.getPath("userData"), name);

function loadConfig(): void {
  try {
    config = JSON.parse(fs.readFileSync(dataFile("config.json"), "utf8")) as Config;
  } catch {
    config = {};
  }
}

function saveConfig(): void {
  fs.writeFileSync(dataFile("config.json"), JSON.stringify(config, null, 2));
}

/* ---------------------------------------------------------------- session token (Windows DPAPI, macOS Keychain) */

let memoryToken: string | null = null;

function readToken(): string | null {
  if (!safeStorage.isEncryptionAvailable()) return memoryToken;
  try {
    return safeStorage.decryptString(fs.readFileSync(dataFile("session.bin")));
  } catch {
    return null;
  }
}

function writeToken(value: string | null): void {
  memoryToken = value;
  if (!value) fs.rmSync(dataFile("session.bin"), { force: true });
  else if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(dataFile("session.bin"), safeStorage.encryptString(value));
}

/* ---------------------------------------------------------------- the app:// files */

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

function contentSecurityPolicy(): string {
  const server = __SERVER__;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    // Item photos go from the page straight to S3.
    `connect-src 'self' ${server} ${server.replace(/^http/, "ws")} https://*.amazonaws.com`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
}

function serveFiles(): void {
  const root = path.join(__dirname, "../dist");
  protocol.handle("app", async (request) => {
    const url = new URL(request.url);
    const file = path.resolve(root, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
    if (url.host !== "hetal" || !file.startsWith(root + path.sep) || !fs.existsSync(file)) return new Response("Not found", { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers({ "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    if (file.endsWith(".html")) headers.set("content-security-policy", contentSecurityPolicy());
    return new Response(response.body, { headers });
  });
}

/* ---------------------------------------------------------------- windows */

const ours = (url: string) => url.startsWith(`${APP_ORIGIN}/`) || Boolean(DEV_URL && url.startsWith(`${DEV_URL}/`));
const validPath = (value: unknown): value is string => typeof value === "string" && /^\/(?!\/)[\w\-/?=&.]*$/.test(value);

function onScreen(bounds: { x: number; y: number }): boolean {
  return screen.getAllDisplays().some(({ workArea: a }) => bounds.x >= a.x - 50 && bounds.x < a.x + a.width && bounds.y >= a.y - 50 && bounds.y < a.y + a.height);
}

const WIDTH = 1360;
const HEIGHT = 860;

function createWindow(route = "/", hidden = false): BrowserWindow {
  const first = BrowserWindow.getAllWindows().length === 0;
  const saved = config.window;
  const kept = saved && onScreen(saved) ? saved : undefined;
  // A 1366x768 laptop at 125% has about 1093x574 to give, so neither the starting nor the smallest size may assume more.
  const area = (kept ? screen.getDisplayMatching(kept) : screen.getPrimaryDisplay()).workAreaSize;
  const place = kept ? { x: kept.x + (first ? 0 : 30), y: kept.y + (first ? 0 : 30) } : {};
  const win = new BrowserWindow({
    width: Math.min(saved?.width ?? WIDTH, area.width),
    height: Math.min(saved?.height ?? HEIGHT, area.height),
    ...place,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: "Hetal Homemade's ERP",
    icon: WINDOW_ICON,
    backgroundColor: "#f4f4f6",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      devTools: false,
      // The page keeps the live connection and its timers while the window is out of sight.
      backgroundThrottling: false,
    },
  });
  // Run from source, the taskbar button (and pinning it) would otherwise go by electron.exe.
  if (isWindows && !app.isPackaged)
    win.setAppDetails({
      appId: APP_ID,
      appIconPath: WINDOW_ICON,
      appIconIndex: 0,
      relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`,
      relaunchDisplayName: "Hetal Homemade's ERP (dev)",
    });
  // On a screen too small for the usual size, the first start fills it.
  const fill = first && (saved ? saved.maximized : area.width < WIDTH || area.height < HEIGHT);
  if (hidden) {
    // Started with the computer: nothing on screen until asked for. (Maximising now would show it.)
    if (fill) win.once("show", () => win.maximize());
  } else {
    if (fill) win.maximize();
    win.once("ready-to-show", () => win.show());
  }
  win.on("close", (event) => {
    config.window = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    saveConfig();
    if (quitting || BrowserWindow.getAllWindows().length > 1) return;
    event.preventDefault();
    win.hide();
    sayStillRunning();
  });
  // Nobody is there to reload a page that died in the background.
  win.webContents.on("render-process-gone", (_event, details) => {
    if (details.reason !== "clean-exit" && !quitting) setTimeout(() => !win.isDestroyed() && win.reload(), 5000);
  });
  void win.loadURL(`${DEV_URL ?? APP_ORIGIN}/index.html#${route}`);
  return win;
}

function frontWindow(): BrowserWindow {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.moveTop();
  // The global hotkey and the Dock menu are used while another app is in front.
  if (isMac) app.focus({ steal: true });
  win.focus();
  return win;
}

/** To a window that may only just have been opened. */
function send(channel: string, ...args: unknown[]): void {
  const { webContents } = frontWindow();
  if (webContents.isLoading()) webContents.once("did-finish-load", () => webContents.send(channel, ...args));
  else webContents.send(channel, ...args);
}

function goTo(route: string): void {
  // On a Mac the app stays running with every window closed: open one straight on the screen asked for.
  if (BrowserWindow.getAllWindows().length === 0) createWindow(route);
  else send("navigate", route);
}

/** Menu items that mirror an in-app key press it, so there is one implementation of each command. */
function press(keyCode: string): () => void {
  return () => {
    const contents = frontWindow().webContents;
    contents.sendInputEvent({ type: "keyDown", keyCode });
    contents.sendInputEvent({ type: "keyUp", keyCode });
  };
}

/* ---------------------------------------------------------------- notifications */

/** What a click on a notification does: open a screen, or a saved file. */
interface Target {
  route?: string;
  file?: string;
}

/** Held on to: a Mac loses the click of a notification that has been garbage-collected. */
const showing = new Set<Notification>();

const xml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Windows reads the picture itself, so it needs a real file: the packaged one is inside the app's archive. */
function toastIcon(): string {
  const file = dataFile("notification-icon.png");
  if (!fs.existsSync(file)) fs.writeFileSync(file, fs.readFileSync(ICON));
  return pathToFileURL(file).toString();
}

function follow(wanted: string): void {
  const target = new URLSearchParams(wanted);
  const file = target.get("file");
  if (file) {
    if (/\.(xlsx|pdf)$/i.test(file) && fs.existsSync(file)) void shell.openPath(file);
    return;
  }
  const route = target.get("route");
  if (validPath(route)) goTo(route);
  else frontWindow();
}

function pop(title: string, body: string, target: Target = {}): void {
  if (!Notification.isSupported()) return;
  const wanted = new URLSearchParams({ ...target }).toString();
  // On Windows the destination travels inside the notification (`launch`), so a click still knows it when the app that
  // raised the notification has since been closed, and the click is what starts it again.
  const notice = new Notification(
    isWindows
      ? {
          toastXml: `<toast launch="${xml(wanted)}"><visual><binding template="ToastGeneric"><text>${xml(title)}</text><text>${xml(body)}</text><image placement="appLogoOverride" src="${xml(toastIcon())}"/></binding></visual></toast>`,
        }
      : { title, body, icon: ICON },
  );
  if (!isWindows) notice.on("click", () => follow(wanted));
  showing.add(notice);
  if (showing.size > 50) showing.delete(showing.values().next().value!);
  notice.show();
  keepNotificationsPointingHere();
}

/**
 * Run from source, Windows has only the program on file and not the app: clicking a notification left by a copy that has
 * stopped would start a bare Electron. Electron rewrites that entry when it registers, so the app is put back on it.
 * The shortcut also gets its icon spelled out: left to electron.exe, the taskbar shows whichever picture Windows first
 * saw inside it.
 */
function pointNotificationsHere(run: typeof execFileSync | typeof execFile): void {
  const app_ = `"${app.getAppPath()}"`;
  run("reg", ["add", `HKCU\\Software\\Classes\\CLSID\\${TOAST_ACTIVATOR}\\LocalServer32`, "/ve", "/d", `"${process.execPath}" ${app_}`, "/f"], { windowsHide: true });
  const shortcut = path.join(app.getPath("appData"), "Microsoft/Windows/Start Menu/Programs", "Hetal Homemade's ERP (dev).lnk");
  if (fs.existsSync(shortcut)) shell.writeShortcutLink(shortcut, "update", { target: process.execPath, args: app_, icon: WINDOW_ICON, iconIndex: 0 });
}

let pointing: ReturnType<typeof setTimeout> | undefined;

function keepNotificationsPointingHere(): void {
  if (!isWindows || app.isPackaged) return;
  clearTimeout(pointing);
  // After Electron's own registration, which happens in the background.
  pointing = setTimeout(() => pointNotificationsHere(execFile), 4000);
}

/** Said once, the first time the window is closed, so nobody wonders where the app went. */
function sayStillRunning(): void {
  if (config.toldAboutBackground) return;
  config.toldAboutBackground = true;
  saveConfig();
  pop(
    "Hetal Homemade's ERP is still running",
    isMac ? "Notifications keep coming. Quit from the menu to stop them." : "It stays by the clock so notifications keep coming. Right-click its icon to quit.",
  );
}

/* ---------------------------------------------------------------- start with the computer */

const startsAtLogin = () => config.startAtLogin !== false;

/** Installed copies start with the computer, out of sight, so notifications arrive without anyone opening the app. */
function applyStartAtLogin(): void {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: startsAtLogin(), args: ["--hidden"] });
}

function setStartAtLogin(on: boolean): void {
  config.startAtLogin = on;
  saveConfig();
  applyStartAtLogin();
  tray?.setContextMenu(trayMenu());
}

/* ---------------------------------------------------------------- downloads */

/**
 * Excel exports, photos, order files and the MFA recovery codes: ask where to save (the system's own dialog). An export is then
 * announced with an offer to open it; nothing is announced about the codes, which are a secret.
 */
function handleDownloads(): void {
  session.defaultSession.on("will-download", (_event, item) => {
    const excel = item.getFilename().toLowerCase().endsWith(".xlsx");
    const codes = item.getFilename() === "hetal-recovery-codes.txt";
    const extension = path.extname(item.getFilename()).slice(1).toLowerCase();
    const title = excel ? "Save to Excel" : codes ? "Save recovery codes" : "Save file";
    item.setSaveDialogOptions({
      // Without this Windows shows the internal blob: address as the title. A Mac shows `message`, not the title.
      title,
      message: title,
      defaultPath: path.join(app.getPath("downloads"), item.getFilename()),
      filters: excel ? [{ name: "Excel workbook", extensions: ["xlsx"] }] : extension ? [{ name: `${extension.toUpperCase()} file`, extensions: [extension] }] : [],
    });
    item.once("done", (_done, state) => {
      if (!excel || state !== "completed") return;
      const saved = item.getSavePath();
      pop("Excel file saved", `${path.basename(saved)}\nClick to open it.`, { file: saved });
    });
  });
}

/* ---------------------------------------------------------------- menu, tray, Dock, hotkey */

const EDIT_COMMANDS = ["undo", "redo", "cut", "copy", "paste", "selectAll"] as const;

async function enableEditCommands(can: Partial<Record<(typeof EDIT_COMMANDS)[number], boolean>>): Promise<void> {
  if (isMac) return;
  const menu = Menu.getApplicationMenu();
  // Only whether there is text to paste is looked at, never what it is.
  const hasText = can.paste === true && (await clipboard.has("text/plain"));
  for (const id of EDIT_COMMANDS) {
    const item = menu?.getMenuItemById(id);
    if (item) item.enabled = can[id] === true && (id !== "paste" || hasText);
  }
}

function buildMenu(): void {
  /**
   * The page handles these keys itself; the menu only shows them. Windows can be told not to register them. A Mac cannot,
   * but it offers each key to the page first: what still reaches the menu while a window is in front (a dialog is open,
   * or the person's role lacks that screen) is left alone.
   */
  const shown = (label: string, accelerator: string, run: () => void): MenuItemConstructorOptions => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: (_item, _window, event) => {
      if (isMac && event.triggeredByAccelerator && BrowserWindow.getFocusedWindow()) return;
      run();
    },
  });
  const to = (label: string, accelerator: string, route: string) => shown(label, accelerator, () => goTo(route));

  const newOrder = to("New order", isMac ? "Cmd+N" : "F2", "/orders/new");
  const newWindow: MenuItemConstructorOptions = { label: "New window", accelerator: "CmdOrCtrl+Shift+N", click: () => void createWindow() };
  const about: MenuItemConstructorOptions = { label: "About Hetal Homemade's ERP", click: () => send("about") };
  const separator: MenuItemConstructorOptions = { type: "separator" };
  /**
   * Greyed until the page says the command can do something (a Mac works that out by itself). The keys themselves stay
   * with the page, so a greyed entry never swallows Ctrl+C.
   */
  const edit = (role: (typeof EDIT_COMMANDS)[number]): MenuItemConstructorOptions => (isMac ? { role } : { id: role, role, enabled: false, registerAccelerator: false });

  /** The first menu on a Mac carries the application's own name. */
  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      about,
      separator,
      { label: "Settings…", accelerator: "Cmd+,", click: () => goTo("/settings") },
      separator,
      { role: "services" },
      separator,
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      separator,
      { role: "quit" },
    ],
  };

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [appMenu] : []),
    {
      label: "&File",
      submenu: isMac ? [newOrder, newWindow, separator, { role: "close" }] : [newOrder, newWindow, separator, { role: "quit", label: "E&xit" }],
    },
    { label: "&Edit", submenu: [edit("undo"), edit("redo"), separator, edit("cut"), edit("copy"), edit("paste"), edit("selectAll")] },
    {
      label: "&Go",
      submenu: [
        to("Dashboard", "Alt+H", "/"),
        to("Order book", "F4", "/orders"),
        to("Kitchen sheet", "F6", "/kitchen"),
        to("Packing and dispatch", "F7", "/floor"),
        to("Deliveries", "Alt+V", "/deliveries"),
        to("Collections", "Alt+M", "/collections"),
        to("Customers", "F8", "/customers"),
        to("Reports", "Alt+R", "/reports"),
        to("WhatsApp", "F9", "/whatsapp"),
        separator,
        to("Catalogue", "Alt+C", "/catalogue"),
        to("Offers", "Alt+O", "/offers"),
        to("Audit trail", "Alt+L", "/audit"),
        to("Staff", "Alt+U", "/staff"),
        to("Settings", "Alt+S", "/settings"),
      ],
    },
    {
      label: "&View",
      submenu: [
        shown("Find…", "CmdOrCtrl+K", press("F3")),
        // Cmd+R is what a Mac keyboard offers; the page only knows F5, so there the menu does the pressing.
        isMac ? { label: "Refresh", accelerator: "Cmd+R", click: press("F5") } : shown("Refresh", "F5", press("F5")),
        separator,
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "resetZoom" },
        { role: "togglefullscreen" },
      ],
    },
    ...(isMac ? ([{ role: "windowMenu" }] as MenuItemConstructorOptions[]) : []),
    { label: "&Help", role: "help", submenu: [shown("Keyboard shortcuts", "F1", press("F1")), ...(isMac ? [] : [about])] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const shortcutsMenu = (): MenuItemConstructorOptions[] => [
  { label: "New order", click: () => goTo("/orders/new") },
  { label: "Kitchen sheet", click: () => goTo("/kitchen") },
  { label: "Order book", click: () => goTo("/orders") },
];

function trayMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: "Open Hetal Homemade's ERP", click: () => void frontWindow() },
    { label: "New order (Ctrl+Alt+N)", click: () => goTo("/orders/new") },
    { label: "Kitchen sheet", click: () => goTo("/kitchen") },
    { type: "separator" },
    ...(app.isPackaged
      ? [{ label: "Start with Windows", type: "checkbox" as const, checked: startsAtLogin(), click: (item: Electron.MenuItem) => setStartAtLogin(item.checked) }]
      : []),
    { label: "Quit (stops notifications)", click: () => app.quit() },
  ]);
}

/** Windows: the icon beside the clock, where the app stays when its window is closed. */
function buildTray(): void {
  tray = new Tray(isWindows ? WINDOW_ICON : nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip("Hetal Homemade's ERP");
  tray.setContextMenu(trayMenu());
  tray.on("click", () => void frontWindow());
}

/** macOS: the same quick entries under a right-click on the Dock icon, where a Mac keeps them. */
function buildDock(): void {
  // Packaged, the icon comes from the app bundle; run from source it would be Electron's own.
  if (!app.isPackaged) app.dock?.setIcon(path.join(__dirname, "../build/icon-mac.png"));
  app.dock?.setMenu(Menu.buildFromTemplate(shortcutsMenu()));
}

/** Right-click on a jump list entry in the taskbar. */
function buildJumpList(): void {
  if (process.platform !== "win32" || !app.isPackaged) return;
  const task = (title: string, route: string) => ({ program: process.execPath, arguments: `--goto=${route}`, title, description: title, iconPath: process.execPath, iconIndex: 0 });
  app.setUserTasks([task("New order", "/orders/new"), task("Kitchen sheet", "/kitchen"), task("Order book", "/orders")]);
}

const routeFrom = (argv: string[]) => {
  const route = argv.find((a) => a.startsWith("--goto="))?.slice(7);
  return validPath(route) ? route : null;
};

/* ---------------------------------------------------------------- IPC */

let lastNotice = { key: "", at: 0 };

function registerIpc(): void {
  /** Only our own pages may call into the main process. */
  const handle = <A extends unknown[]>(channel: string, run: (...args: A) => unknown) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => (event.senderFrame && ours(event.senderFrame.url) ? run(...(args as A)) : null));

  handle("token:get", () => readToken());
  handle("token:set", (value: unknown) => writeToken(typeof value === "string" ? value : null));
  handle("config:server", () => __SERVER__);
  handle("window:open", (route: unknown) => void (validPath(route) && createWindow(route)));
  handle("download", (url: unknown) => void (typeof url === "string" && url.startsWith("https://") && session.defaultSession.downloadURL(url)));
  handle("notify", (title: unknown, body: unknown, route: unknown, onlyWhenAway: unknown) => {
    if (onlyWhenAway === true && BrowserWindow.getFocusedWindow()) return;
    // Every open window hears the server; show each alert once.
    const key = `${title}|${body}`;
    if (lastNotice.key === key && Date.now() - lastNotice.at < 5000) return;
    lastNotice = { key, at: Date.now() };
    pop(String(title), String(body), validPath(route) ? { route } : {});
  });
  handle("about:info", () => ({ version: app.getVersion(), startsAtLogin: app.isPackaged ? startsAtLogin() : null }));
  handle("about:startAtLogin", (on: unknown) => setStartAtLogin(on === true));
  handle("edit:state", (can: unknown) => enableEditCommands((can ?? {}) as Parameters<typeof enableEditCommands>[0]));
  registerPrinting(ours, (file) => pop("PDF saved", `${path.basename(file)}\nClick to open it.`, { file }));
}

/* ---------------------------------------------------------------- hardening */

function lockDown(contents: WebContents): void {
  contents.on("will-navigate", (event, url) => {
    if (!ours(url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:")) void shell.openExternal(url);
    return { action: "deny" };
  });
  // Right-click: only what can be done right there. Spelling suggestions and editing in a text box, Copy on selected text.
  contents.on("context-menu", (_event, params) => {
    const can = params.editFlags;
    const words = params.isEditable ? params.dictionarySuggestions.slice(0, 4) : [];
    const items: MenuItemConstructorOptions[] = words.map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) }));
    if (words.length) items.push({ type: "separator" });
    if (params.isEditable) {
      if (can.canCut) items.push({ role: "cut" });
      if (can.canCopy) items.push({ role: "copy" });
      if (can.canPaste) items.push({ role: "paste" });
      if (can.canSelectAll) items.push({ role: "selectAll" });
    } else if (params.selectionText.trim()) {
      items.push({ role: "copy" });
    }
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}

/* ---------------------------------------------------------------- start */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("second-instance", (_event, argv) => {
    // Started again by the login item while already running: stay out of sight.
    if (argv.includes("--hidden")) return;
    const route = routeFrom(argv);
    if (route) goTo(route);
    else frontWindow();
  });
  app.on("web-contents-created", (_event, contents) => lockDown(contents));
  // A Mac app stays in the Dock with no window open, until Quit.
  app.on("window-all-closed", () => {
    if (!isMac) app.quit();
  });
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    if (!isWindows || app.isPackaged) return;
    // A copy run from source takes its notifications with it: there is often no built app left to open them with.
    for (const notice of showing) notice.close();
    pointNotificationsHere(execFileSync);
  });

  void app.whenReady().then(() => {
    loadConfig();
    // Copying a number or a link is the only browser permission the app needs.
    const allowed = (permission: string) => permission === "clipboard-sanitized-write";
    session.defaultSession.setPermissionRequestHandler((_contents, permission, done) => done(allowed(permission)));
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed(permission));
    serveFiles();
    handleDownloads();
    registerIpc();
    buildMenu();
    applyStartAtLogin();
    const route = routeFrom(process.argv);
    const hidden = !route && (process.argv.includes("--hidden") || (isMac && app.getLoginItemSettings().wasOpenedAtLogin));
    createWindow(route ?? "/", hidden);
    if (isWindows) {
      // Every click on a Windows notification arrives here, the one that started the app included.
      Notification.handleActivation((details) => follow(details.arguments));
      // Electron signs up with Windows for clicks only once notifications have been asked about. A copy started by a
      // click has raised none, so it asks now or the click is never delivered.
      Notification.isSupported();
    }
    keepNotificationsPointingHere();
    if (isMac) {
      buildDock();
      // Clicking the Dock icon brings the window back.
      app.on("activate", () => void frontWindow());
    } else {
      buildTray();
    }
    buildJumpList();
    globalShortcut.register("CommandOrControl+Alt+N", () => goTo("/orders/new"));
  });
}
