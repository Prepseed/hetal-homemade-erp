/**
 * The second step of signing in, for administrators: shown at sign-in, and over the app when it is asked again. It
 * cannot be dismissed, only passed, or left by logging out.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Copy, Download, LogOut } from "lucide-react";
import { MFA_HOURS, type MfaSetup, type SessionUser } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, CodeInput, Field, Input, Modal, Notice, Spinner, useToast } from "@hetal/ui";
import { useApp } from "../context";
import { saveText } from "../parts/download";
import { MfaResetDialog } from "../parts/MfaReset";

export function MfaScreen({ onDone }: { onDone: (user: SessionUser) => void }) {
  const { client, user, setUser } = useApp();
  const toast = useToast();
  const enrolling = user?.mfa === "setup";
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  /** Shown once, straight after setting up: the way in without the phone. */
  const [issued, setIssued] = useState<{ user: SessionUser; codes: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Phone and recovery codes both gone: resetting by a text message. */
  const [resetting, setResetting] = useState(false);

  const begin = () => {
    setError(null);
    client.mfaSetup().then(setSetup, (err) => setError(errorMessage(err)));
  };
  useEffect(() => {
    if (enrolling) begin();
  }, [enrolling]);

  // Reset from the account menu: the closing dialog hands focus back to the menu, behind this lock, after the field's
  // own autofocus. A moment later the cursor is taken back.
  useEffect(() => {
    const timer = setTimeout(() => document.getElementById("mfa-code")?.focus());
    return () => clearTimeout(timer);
  }, []);

  // The account can change while this is up: passed in another window, or its authenticator removed, which turns
  // asking for a code into setting up again.
  const follow = async () => {
    const me = await client.me().catch(() => null);
    if (!me) return;
    if (me.mfa === "ok") return onDone(me);
    if (me.mfa === user?.mfa) return;
    setRecovery(false);
    setCode("");
    setError(null);
    setSetup(null);
    setUser(me);
  };
  useEffect(() => {
    if (issued) return;
    const look = () => void follow();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [client, issued, onDone, user]);

  // The sixth digit sends the code, and Enter may follow at once: a code works only once, so it goes only once.
  const sending = useRef(false);
  const send = async (given: string) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const out = await client.verifyMfa(given);
      if (out.recoveryCodes) setIssued({ user: out.user, codes: out.recoveryCodes });
      else onDone(out.user);
    } catch (err) {
      setError(errorMessage(err));
      setCode("");
      await follow();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(code);
  };

  const logout = () => void client.logout().then(() => setUser(null));
  const copyKey = (key: string) => void navigator.clipboard.writeText(key).then(() => toast.success("Key copied"));
  const download = (of: SessionUser, codes: string[]) =>
    saveText("hetal-recovery-codes.txt", [
      "Hetal Homemade's ERP: recovery codes",
      `Account: ${of.name} (${of.email})`,
      `Saved on: ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`,
      "",
      "Each code works once, if your phone is not with you. Keep this file somewhere only you can open.",
      "",
      ...codes,
    ]);

  const afterReset = (next: SessionUser) => {
    setResetting(false);
    setRecovery(false);
    setCode("");
    setError(null);
    setSetup(null);
    setUser(next);
  };

  if (resetting) return <MfaResetDialog dismissible={false} closeLabel="Back" onClose={() => setResetting(false)} onReset={afterReset} className="bg-canvas!" />;

  return (
    <Modal
      open
      dismissible={false}
      onClose={() => {}}
      size="sm"
      title={issued ? "Save your recovery codes" : enrolling ? "Set up your authenticator" : "Enter your code"}
      description={`${user?.name} · ${user?.email}`}
      // Solid, so nothing of the app shows through while it is locked.
      className="bg-canvas!"
      footer={
        issued ? (
          <Button onClick={() => onDone(issued.user)}>I have saved them</Button>
        ) : (
          <>
            <Button variant="ghost" className="sm:mr-auto" onClick={logout}>
              <LogOut size={15} /> Log out
            </Button>
            <Button type="submit" form="mfa-form" disabled={busy || code.trim().length < 6}>
              {busy ? "Checking…" : enrolling ? "Turn on" : "Continue"}
            </Button>
          </>
        )
      }
    >
      {issued ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Each code works once, if your phone is not with you. Keep them somewhere safe: they are not shown again.</p>
          <ul className="grid grid-cols-2 gap-1 rounded-card bg-surface-sunken p-3 text-center font-mono text-sm">
            {issued.codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {/* The cursor lands here, not on the button that leaves: an Enter typed after the sixth digit must not skip the codes. */}
          <Button autoFocus variant="secondary" fullWidth onClick={() => download(issued.user, issued.codes)}>
            <Download size={14} /> Download codes
          </Button>
        </div>
      ) : (
        <form id="mfa-form" className="space-y-3" onSubmit={submit}>
          {enrolling ? (
            <>
              <p className="text-sm text-slate-600">Administrators need a second step. Scan this with an authenticator app on your phone, then type the six digits it shows.</p>
              {setup ? (
                <>
                  <img src={setup.qr} alt="QR code for the authenticator app" className="mx-auto size-48 rounded-card border border-border" />
                  <div className="flex items-center gap-2 rounded-card bg-surface-sunken p-2">
                    <code className="min-w-0 flex-1 text-[11px] break-all select-all">{setup.secret.match(/.{4}/g)!.join(" ")}</code>
                    <Button type="button" size="sm" variant="ghost" onClick={() => copyKey(setup.secret)}>
                      <Copy size={14} /> Copy
                    </Button>
                  </div>
                </>
              ) : error ? (
                <Button type="button" variant="secondary" fullWidth onClick={begin}>
                  Try again
                </Button>
              ) : (
                <div className="grid h-48 place-items-center">
                  <Spinner />
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-slate-600">
              {recovery ? "Type one of the recovery codes you saved." : "Open your authenticator app and type the six digits."} It is asked every {MFA_HOURS} hours.
            </p>
          )}
          <Field label={recovery ? "Recovery code" : "Six-digit code"} htmlFor="mfa-code">
            {recovery ? (
              <Input
                id="mfa-code"
                autoFocus
                autoComplete="off"
                maxLength={11}
                value={code}
                className="text-center text-lg tracking-[0.3em] tabular-nums"
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            ) : (
              <CodeInput id="mfa-code" autoFocus invalid={Boolean(error)} value={code} onChange={setCode} onComplete={(full) => void send(full)} />
            )}
          </Field>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {enrolling ? null : (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <button
                type="button"
                className="text-xs text-slate-500 underline pointer-coarse:py-2"
                onClick={() => {
                  setRecovery((on) => !on);
                  setCode("");
                  setError(null);
                }}
              >
                {recovery ? "Use the authenticator app" : "No phone? Use a recovery code"}
              </button>
              <button type="button" className="text-xs text-slate-500 underline pointer-coarse:py-2" onClick={() => setResetting(true)}>
                Reset by text message
              </button>
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}
