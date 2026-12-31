/**
 * The administrator's code, asked just before something priced, discounted or given free by hand is billed or
 * confirmed. The API client holds the request while this is open and sends it again once the code is accepted; closing
 * it gives the request up and leaves the bill or form as it was.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { APPROVAL_METHODS, APPROVAL_METHOD_LABELS, formatMoney, type ApprovalAsked, type ApprovalMethod, type ApprovalNeeded, type Approver } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, CodeInput, Combobox, Field, Modal, Notice, SegmentedControl } from "@hetal/ui";
import { useApp, useRemembered } from "../context";

interface Waiting {
  needed: ApprovalNeeded;
  done: (id: string | null) => void;
}

/** Mounted once, beside the screens. */
export function ApprovalGate() {
  const { client } = useApp();
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const current = useRef<Waiting | null>(null);

  const finish = useCallback((id: string | null) => {
    const open = current.current;
    current.current = null;
    setWaiting(null);
    open?.done(id);
    // The button that sent the request was disabled while it waited, so focus may have had nowhere to go back to.
    setTimeout(() => {
      if (document.activeElement !== document.body) return;
      const dialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].at(-1);
      (dialog?.querySelector<HTMLElement>('button[type="submit"]:not([disabled])') ?? dialog)?.focus();
    }, 50);
  }, []);

  useEffect(() => {
    const off = client.onApprovalNeeded(
      (needed) =>
        new Promise((done) => {
          current.current?.done(null);
          current.current = { needed, done };
          setWaiting(current.current);
        }),
    );
    return () => {
      off();
      current.current?.done(null);
      current.current = null;
    };
  }, [client]);

  return waiting ? <ApprovalDialog key={waiting.needed.challenge} needed={waiting.needed} onDone={finish} /> : null;
}

function ApprovalDialog({ needed, onDone }: { needed: ApprovalNeeded; onDone: (id: string | null) => void }) {
  const { client, user } = useApp();
  const [people, setPeople] = useState<Approver[] | null>(null);
  const [who, setWho] = useRemembered<string>("approver", "");
  const [how, setHow] = useRemembered<ApprovalMethod>("approval-method", "app");
  /** A code texted and waiting to be typed. */
  const [sent, setSent] = useState<(ApprovalAsked & { approverId: string }) | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Seconds before another text may be asked for. */
  const [wait, setWait] = useState(0);

  useEffect(() => {
    client.get<Approver[]>("/api/approvals").then(setPeople, (err) => setError(errorMessage(err)));
  }, [client]);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const admins = people?.filter((p) => p.app || p.sms) ?? [];
  const approver = admins.find((p) => p.id === who) ?? admins.find((p) => p.id === user?.id) ?? admins[0];
  const methods = APPROVAL_METHODS.filter((m) => approver?.[m]);
  const method: ApprovalMethod = methods.includes(how) ? how : (methods[0] ?? "app");
  const texted = sent && sent.approverId === approver?.id ? sent : null;
  const typing = Boolean(approver) && (method === "app" || Boolean(texted));

  // The cursor starts where Enter does the next thing, and comes back after a wrong code.
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (busy) return;
    // A moment later: the dialog takes focus itself as it opens.
    const timer = setTimeout(() => (document.getElementById("approval-code") ?? primary.current)?.focus(), 0);
    return () => clearTimeout(timer);
  }, [busy, typing, approver?.id, method]);

  // The sixth digit sends the code and Enter may follow at once: it goes only once.
  const running = useRef(false);
  const run = async (task: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      setCode("");
      // That text is spent: offer another.
      if (/run out|too many wrong/i.test(message)) setSent(null);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const ask = async () => {
    const out = await client.post<ApprovalAsked>("/api/approvals", { challenge: needed.challenge, approverId: approver!.id, method });
    return { ...out, approverId: approver!.id };
  };
  const send = () =>
    void run(async () => {
      const out = await ask();
      setSent(out);
      setWait(out.resendSeconds);
      setCode("");
    });
  const approve = (given: string) =>
    void run(async () => {
      const request = method === "sms" ? texted! : await ask();
      await client.post("/api/approvals/verify", { id: request.id, code: given });
      onDone(request.id);
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The dialog is not part of the form it was opened over.
    e.stopPropagation();
    if (!approver) return;
    if (!typing) send();
    else if (code.length === 6) approve(code);
  };

  return (
    <Modal
      open
      size="sm"
      dismissible={!busy}
      onClose={() => onDone(null)}
      title="Administrator's approval"
      description={needed.message}
      footer={
        <>
          <Button variant="ghost" className="sm:mr-auto" disabled={busy} onClick={() => onDone(null)}>
            Back
          </Button>
          <Button ref={primary} type="submit" form="approval-form" disabled={busy || !approver || (typing && code.length < 6)}>
            {typing ? (busy ? "Checking…" : "Approve") : busy ? "Sending…" : "Text the code"}
          </Button>
        </>
      }
    >
      <form id="approval-form" className="space-y-3" onSubmit={submit}>
        <div className="rounded-card bg-surface-sunken px-3 py-2 text-sm text-slate-700">
          <ul className="space-y-1">
            {needed.summary.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 flex justify-between gap-2 border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
            <span>Total</span>
            <span className="tabular-nums">{formatMoney(needed.totalPaise)}</span>
          </p>
        </div>

        {people && !admins.length ? <Notice tone="error">No administrator has an authenticator set up or a mobile number on their account.</Notice> : null}

        {admins.length > 1 ? (
          <Field label="Administrator" htmlFor="approval-who">
            {admins.length <= 4 ? (
              <SegmentedControl label="Administrator" wrap fullWidth value={approver!.id} options={admins.map((p) => ({ value: p.id, label: p.name }))} onChange={setWho} />
            ) : (
              <Combobox mode="type" id="approval-who" value={approver!.id} options={admins.map((p) => ({ value: p.id, label: p.name }))} onChange={setWho} />
            )}
          </Field>
        ) : approver ? (
          <p className="text-sm text-slate-600">
            Ask <strong>{approver.name}</strong> for the code.
          </p>
        ) : null}

        {methods.length > 1 ? (
          <SegmentedControl<ApprovalMethod> label="How the code comes" fullWidth value={method} options={methods.map((m) => ({ value: m, label: APPROVAL_METHOD_LABELS[m] }))} onChange={(m) => (setHow(m), setCode(""), setError(""))} />
        ) : null}

        {typing ? (
          <>
            {texted?.shownOnServer ? <Notice tone="warning">Text messages are not set up yet: the code is printed in the server's terminal.</Notice> : null}
            <Field label={method === "app" ? "Code from the authenticator app" : `Code texted to the mobile ending ${approver!.mobileEnding}`} htmlFor="approval-code">
              <CodeInput id="approval-code" invalid={Boolean(error)} value={code} onChange={setCode} onComplete={approve} />
            </Field>
            {method === "sms" ? (
              <button type="button" className="text-xs text-slate-500 underline disabled:no-underline disabled:opacity-60 pointer-coarse:py-2" disabled={busy || wait > 0} onClick={send}>
                {wait > 0 ? `Send again in ${wait}s` : "Send again"}
              </button>
            ) : null}
          </>
        ) : approver ? (
          <p className="text-sm text-slate-600">A six-digit code will be texted to the mobile ending {approver.mobileEnding}.</p>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </form>
    </Modal>
  );
}
