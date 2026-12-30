"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { cookieSession, createApiClient } from "@hetal/core/client";
import { HetalApp, type Nav, type Platform } from "@hetal/screens";

const client = createApiClient({ baseUrl: "", session: cookieSession });

const platform: Platform = {
  kind: "web",
  href: (to) => to,
  openWindow: (path) => window.open(path, "_blank", "noopener"),
};

function Hosted() {
  const path = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const nav = useMemo<Nav>(
    () => ({
      path,
      search: search ? `?${search}` : "",
      push: (to) => router.push(to),
      replace: (to) => router.replace(to),
      back: () => router.back(),
    }),
    [path, search, router],
  );
  return <HetalApp client={client} nav={nav} platform={platform} />;
}

export function WebApp() {
  // The app reads the session and browser storage, so it renders in the browser only.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? (
    <Suspense>
      <Hosted />
    </Suspense>
  ) : null;
}
