/**
 * Resetting a lost or unwanted authenticator: a code is texted to the mobile on the account, and typing it here removes
 * the authenticator. Used from the sign-in code screen and from the account menu.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MessageSquareText } from "lucide-react";
import type { MfaResetSent, SessionUser } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, CodeInput, Field, Input, Modal, Notice } from "@hetal/ui";
import { useApp } from "../context";

export function MfaResetDialog({
  onClose,
  onReset,
  closeLabel = "Cancel",
  dismissible = true,
  className,
}: {
  onClose: () => void;
  onReset: (user: SessionUser) => void;
  closeLabel?: string;
  dismissible?: boolean;
  className?: string;
}) {
  const { client, user } = useApp();
  const [sent, setSent] = useState<MfaResetSent | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Seconds before another code may be asked for. */
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  // The cursor starts where Enter does the next thing, and comes back after a button that was disabled while it worked
  // would have dropped it out of the dialog.
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (busy) return;
    // A moment later: the phone menu or the search box that opened this hands focus back to its own opener first.
    const timer = setTimeout(() => {
      const next = document.getElementById("mfa-reset-code") ?? document.getElementById("mfa-reset-password") ?? primary.current;
      next?.focus();
      // A refused password is left selected, so that typing again replaces it.
      if (next instanceof HTMLInputElement) next.select();
    });
    return () => clearTimeout(timer);
  }, [busy]);

  // The sixth digit sends the code and Enter may follow at once: it goes only once.
  const sending = useRef(false);
  const run = async (task: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(errorMessage(err));
      setCode("");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const send = () =>
    void run(async () => {
      const out = await client.sendMfaReset(password);
      setSent(out);
      setWait(out.resendSeconds);
      setCode("");
    });
  const confirm = (given: string) => void run(async () => onReset(await client.resetMfa(given)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!sent) {
      if (password) send();
    }
    else if (code.length === 6) confirm(code);
  };

  return (
    <Modal
      open
      dismissible={dismissible}
      onClose={onClose}
      size="sm"
      title="Reset your authenticator"
      description={`${user?.name} · ${user?.email}`}
      className={className}
      footer={
        <>
          <Button variant="ghost" className="sm:mr-auto" onClick={onClose}>
            {closeLabel}
          </Button>
          <Button ref={primary} type="submit" form="mfa-reset-form" disabled={busy || (sent ? code.length < 6 : !password)}>
            {sent ? (busy ? "Checking…" : "Reset") : busy ? "Sending…" : "Send code"}
          </Button>
        </>
      }
    >
      <form id="mfa-reset-form" className="space-y-3" onSubmit={submit}>
        {sent ? (
          <>
            <p className="text-sm text-slate-600">
              Type the code texted to the mobile ending <strong className="tabular-nums">{sent.mobileEnding}</strong>. It works for {sent.minutes} minutes.
            </p>
            {sent.shownOnServer ? <Notice tone="warning">Text messages are not set up yet: the code is printed in the server's terminal.</Notice> : null}
            <Field label="Code from the text message" htmlFor="mfa-reset-code">
              <CodeInput id="mfa-reset-code" autoFocus invalid={Boolean(error)} value={code} onChange={setCode} onComplete={confirm} />
            </Field>
            <button type="button" className="text-xs text-slate-500 underline disabled:no-underline disabled:opacity-60 pointer-coarse:py-2" disabled={busy || wait > 0} onClick={send}>
              {wait > 0 ? `Send again in ${wait}s` : "Send again"}
            </button>
          </>
        ) : (
          <>
            <MessageSquareText size={28} className="text-brand-700" aria-hidden="true" />
            <p className="text-sm text-slate-600">We will text a six-digit code to the mobile number on your account.</p>
            <p className="text-sm text-slate-600">With that code your authenticator and recovery codes are removed, your other devices are signed out, and you set up a new authenticator.</p>
            <Field label="Your password" htmlFor="mfa-reset-password">
              <Input id="mfa-reset-password" type="password" autoFocus autoComplete="current-password" maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </>
        )}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </form>
    </Modal>
  );
}
