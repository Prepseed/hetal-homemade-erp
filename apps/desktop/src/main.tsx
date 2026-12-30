import "./bridge";
import "./editState";
import { StrictMode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { createApiClient, type ApiClient, type SessionStore } from "@hetal/core/client";
import { AboutDialog, HetalApp, type Nav, type Platform } from "@hetal/screens";
import "./index.css";

const bridge = window.desktop;

// Only the refresh token is kept (encrypted by the main process); the access token lives in memory.
let access: string | null = null;
const session: SessionStore = {
  mode: "desktop",
  accessToken: () => access,
  refreshToken: () => bridge.getToken(),
  save: async (tokens) => {
    access = tokens?.accessToken ?? null;
    await bridge.setToken(tokens?.refreshToken ?? null);
  },
};

const subscribe = (listener: () => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};

/** Addresses live after the `#`, so they work from the packaged files. */
function useHashNav(): Nav {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => {
    const [path = "/", search = ""] = (hash.slice(1) || "/").split("?");
    return {
      path,
      search: search ? `?${search}` : "",
      push: (to) => {
        window.location.hash = to;
      },
      replace: (to) => {
        window.history.replaceState(null, "", `#${to}`);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      },
      back: () => window.history.back(),
    };
  }, [hash]);
}

function Desktop({ client }: { client: ApiClient }) {
  const nav = useHashNav();
  const platform = useMemo<Platform>(
    () => ({
      kind: "desktop",
      href: (to) => `#${to}`,
      openWindow: (path) => void bridge.openWindow(path),
      notify: (title, body, path, onlyWhenAway) => void bridge.notify(title, body, path, onlyWhenAway),
      onCommand: (listener) => bridge.onNavigate(listener),
      print: bridge.print,
      download: (url) => void bridge.download(url),
    }),
    [],
  );
  const [about, setAbout] = useState<{ version: string; startsAtLogin: boolean | null } | null>(null);
  useEffect(() => bridge.onAbout(() => void bridge.about().then(setAbout)), []);

  return (
    <>
      <HetalApp client={client} nav={nav} platform={platform} />
      {about ? (
        <AboutDialog
          client={client}
          version={about.version}
          server={client.baseUrl}
          startsAtLogin={about.startsAtLogin}
          onStartsAtLogin={(on) => {
            setAbout({ ...about, startsAtLogin: on });
            void bridge.setStartAtLogin(on);
          }}
          onClose={() => setAbout(null)}
        />
      ) : null}
    </>
  );
}

void bridge.serverUrl().then((baseUrl) => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Desktop client={createApiClient({ baseUrl, session })} />
    </StrictMode>,
  );
});
