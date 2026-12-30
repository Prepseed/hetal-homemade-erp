import type { PrintPort } from "@hetal/ui";

/** Which commands of the Edit menu can do something right now. */
export type EditState = Record<"undo" | "redo" | "cut" | "copy" | "paste" | "selectAll", boolean>;

/** What `preload.ts` exposes as `window.desktop`. */
export interface DesktopBridge {
  /** The server this copy was built for. */
  serverUrl(): Promise<string>;
  getToken(): Promise<string | null>;
  setToken(value: string | null): Promise<void>;
  openWindow(path: string): Promise<void>;
  notify(title: string, body: string, path?: string, onlyWhenAway?: boolean): Promise<void>;
  /** `startsAtLogin` is null for a copy run from source, which never registers itself. */
  about(): Promise<{ version: string; startsAtLogin: boolean | null }>;
  setStartAtLogin(on: boolean): Promise<void>;
  editState(can: EditState): Promise<void>;
  /** Save a file from an https address, such as an item's photo. */
  download(url: string): Promise<void>;
  /** The printers, printing and saving as PDF, for the app's own print preview. */
  print: PrintPort;
  onAbout(listener: () => void): () => void;
  onNavigate(listener: (path: string) => void): () => void;
}

declare global {
  interface Window {
    desktop: DesktopBridge;
  }
}
