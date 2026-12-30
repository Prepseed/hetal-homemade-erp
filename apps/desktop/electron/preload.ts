/** The whole surface the page gets from the desktop app. No Node objects cross over. */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { DesktopBridge } from "../src/bridge";

/**
 * Messages from the menu, the tray and the Dock. One that arrives before the screens are listening (a window opened
 * just for it) is kept, and handed over to the first listener.
 */
function listen<T>(channel: string) {
  const listeners = new Set<(value: T) => void>();
  let waiting: { value: T } | null = null;
  ipcRenderer.on(channel, (_event: IpcRendererEvent, value: T) => {
    if (listeners.size) for (const listener of listeners) listener(value);
    else waiting = { value };
  });
  return (listener: (value: T) => void) => {
    listeners.add(listener);
    if (waiting) {
      const { value } = waiting;
      waiting = null;
      listener(value);
    }
    return () => void listeners.delete(listener);
  };
}

const bridge: DesktopBridge = {
  serverUrl: () => ipcRenderer.invoke("config:server"),
  getToken: () => ipcRenderer.invoke("token:get"),
  setToken: (value) => ipcRenderer.invoke("token:set", value),
  openWindow: (path) => ipcRenderer.invoke("window:open", path),
  notify: (title, body, path, onlyWhenAway) => ipcRenderer.invoke("notify", title, body, path, onlyWhenAway),
  about: () => ipcRenderer.invoke("about:info"),
  setStartAtLogin: (on) => ipcRenderer.invoke("about:startAtLogin", on),
  editState: (can) => ipcRenderer.invoke("edit:state", can),
  download: (url) => ipcRenderer.invoke("download", url),
  print: {
    printers: () => ipcRenderer.invoke("print:printers"),
    print: (job) => ipcRenderer.invoke("print:paper", job),
    savePdf: (job) => ipcRenderer.invoke("print:pdf", job),
  },
  onNavigate: listen<string>("navigate"),
  onAbout: listen<void>("about"),
};

contextBridge.exposeInMainWorld("desktop", bridge);
