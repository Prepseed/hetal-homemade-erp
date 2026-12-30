/**
 * The desktop app's About box, in the app's own dress: what this copy is, whether it can reach the server, who is
 * using it, how notifications reach this computer and whose shop it is.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Copy, Globe } from "lucide-react";
import { ROLE_LABELS, type SessionUser, type Settings } from "@hetal/core";
import type { ApiClient } from "@hetal/core/client";
import { Button, Checkbox, Modal, Spinner } from "@hetal/ui";
import { Mark } from "./Logo";

const WEBSITE = "https://hetalshomemade.com";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3 py-1.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-slate-900">{children}</dd>
    </div>
  );
}

export function AboutDialog({
  client,
  version,
  server,
  startsAtLogin,
  onStartsAtLogin,
  onClose,
}: {
  client: ApiClient;
  version: string;
  server: string;
  /** Null where the app does not register itself to start with the computer. */
  startsAtLogin: boolean | null;
  onStartsAtLogin(on: boolean): void;
  onClose(): void;
}) {
  const [connection, setConnection] = useState<"checking" | "up" | "down">("checking");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [shop, setShop] = useState<Settings | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    client.me().then(
      (me) => {
        setUser(me);
        setConnection("up");
        // Only for someone fully signed in.
        if (me?.mfa === "ok") void client.get<Settings>("/api/settings").then(setShop, () => {});
      },
      () => setConnection("down"),
    );
  }, [client]);

  const roles = user?.roles.map((r) => ROLE_LABELS[r]).join(", ");
  const status = { checking: "Checking…", up: "Connected", down: "Cannot be reached" }[connection];
  const details = [`Hetal Homemade's ERP ${version}`, `Server: ${server} (${status})`, user ? `Signed in: ${user.name}, ${roles}` : "Not signed in"].join("\n");

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={
        <span className="flex items-center gap-3">
          <Mark size={40} />
          <span>
            <span className="block">Hetal Homemade&apos;s ERP</span>
            <span className="block text-xs font-normal text-slate-500">Order desk · version {version}</span>
          </span>
        </span>
      }
      footer={
        <>
          <Button variant="ghost" className="sm:mr-auto" onClick={() => void navigator.clipboard.writeText(details).then(() => setCopied(true))}>
            <Copy size={14} /> {copied ? "Copied" : "Copy details"}
          </Button>
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <dl className="divide-y divide-border">
          <Row label="Server">
            <span className="block">{server}</span>
            <span className="flex items-center gap-1.5 text-xs text-slate-500">
              {connection === "checking" ? <Spinner size="sm" /> : <span className={`size-2 rounded-full ${connection === "up" ? "bg-emerald-500" : "bg-red-500"}`} />}
              {status}
            </span>
          </Row>
          <Row label="Signed in">{user ? `${user.name} · ${roles}` : connection === "checking" ? "…" : "Nobody"}</Row>
          <Row label="Alerts">
            Arrive while the app runs, with its window closed too.
            {startsAtLogin === null ? null : (
              <div className="mt-1">
                <Checkbox label="Start with the computer, so none are missed" checked={startsAtLogin} onChange={(e) => onStartsAtLogin(e.target.checked)} />
              </div>
            )}
          </Row>
          <Row label="Shortcuts">Press F1 on any screen to see them all.</Row>
        </dl>
        <div className="rounded-card bg-surface-sunken p-3">
          <p className="font-semibold text-slate-900">{shop?.businessName ?? "Hetal's Homemade"}</p>
          {shop ? (
            <p className="mt-0.5 text-slate-600">
              {shop.address}
              <br />
              {[shop.phone, shop.email].filter(Boolean).join(" · ")}
              {shop.gstin ? (
                <>
                  <br />
                  GSTIN {shop.gstin}
                </>
              ) : null}
            </p>
          ) : null}
          {/* The desktop app hands https links to the browser. */}
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => window.open(WEBSITE)}>
            <Globe size={14} /> hetalshomemade.com
          </Button>
        </div>
      </div>
    </Modal>
  );
}
