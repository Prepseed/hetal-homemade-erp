/**
 * What every screen needs, supplied by whichever app is hosting: the API client, the router and the platform's
 * own abilities. Screens never import Next or Electron.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { errorMessage, type ApiClient } from "@hetal/core/client";
import type { Permission, SessionUser, Topic } from "@hetal/core";
import type { PrintPort } from "@hetal/ui";

export interface Nav {
  path: string;
  search: string;
  push(to: string): void;
  replace(to: string): void;
  back(): void;
}

export interface Platform {
  kind: "web" | "desktop";
  /** How a link should be written in the address (the desktop app uses `#/...`). */
  href(to: string): string;
  /** Desktop: a system notification; clicking it opens `path`. `onlyWhenAway` skips it while a window is in front. */
  notify?(title: string, body: string, path?: string, onlyWhenAway?: boolean): void;
  /** Open a screen in a second window. */
  openWindow(path: string): void;
  /** Desktop: commands from the native menu, tray and global hotkey. */
  onCommand?(listener: (path: string) => void): () => void;
  /** Desktop: save a file from an https address, asking where. Left out, an ordinary link does it. */
  download?(url: string): void;
  /** Desktop: printing with a preview of its own. Left out, the browser's print window is used. */
  print?: PrintPort;
}

export interface AppState {
  client: ApiClient;
  nav: Nav;
  platform: Platform;
  user: SessionUser | null;
  setUser(user: SessionUser | null): void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp outside <HetalApp>");
  return app;
}

export function useCan(): (permission: Permission) => boolean {
  const { user } = useApp();
  return useCallback((permission) => Boolean(user?.permissions.includes(permission)), [user]);
}

export const REFRESH_EVENT = "hetal:refresh";

export interface Query<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload(): void;
  set(data: T): void;
}

/**
 * Loads and keeps fresh: reloads when the server says one of `topics` changed, when the window regains focus,
 * on F5, and every minute in case the live connection dropped.
 */
export function useQuery<T>(load: () => Promise<T>, deps: readonly unknown[], topics: Topic[] = ["orders"]): Query<T> {
  const { client } = useApp();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(load);
  latest.current = load;
  const sequence = useRef(0);

  const reload = useCallback(() => {
    const mine = ++sequence.current;
    latest
      .current()
      .then((value) => {
        if (mine !== sequence.current) return;
        setData(value);
        setError(null);
      })
      .catch((err) => mine === sequence.current && setError(errorMessage(err)))
      .finally(() => mine === sequence.current && setLoading(false));
  }, []);

  useEffect(() => {
    setLoading(true);
    setData(undefined);
    reload();
  }, deps);

  const watched = topics.join(",");
  useEffect(() => {
    const off = client.onChanged((changed) => {
      if (changed.some((t) => watched.split(",").includes(t))) reload();
    });
    const timer = setInterval(reload, 60_000);
    window.addEventListener("focus", reload);
    window.addEventListener(REFRESH_EVENT, reload);
    return () => {
      off();
      clearInterval(timer);
      window.removeEventListener("focus", reload);
      window.removeEventListener(REFRESH_EVENT, reload);
    };
  }, [client, watched, reload]);

  return { data, error, loading, reload, set: setData };
}

/** Remembers a small screen choice (which day, which tab) while the app is open. */
export function useRemembered<T extends string>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (globalThis.sessionStorage?.getItem(`hetal:${key}`) as T | null) ?? initial);
  const set = useCallback(
    (next: T) => {
      globalThis.sessionStorage?.setItem(`hetal:${key}`, next);
      setValue(next);
    },
    [key],
  );
  return [value, set];
}
