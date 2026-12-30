"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";
import { Modal } from "./Modal";

export interface ConfirmOptions {
  /** Dialog heading. Defaults to "Please confirm". */
  title?: string;
  message: ReactNode;
  /** Defaults to "Confirm". */
  confirmLabel?: string;
  /** Defaults to "Cancel". */
  cancelLabel?: string;
  /** "danger" gives the confirm button the destructive red style and focuses Cancel first. Defaults to "primary". */
  tone?: "danger" | "primary";
}

/** Resolves `true` on confirm and `false` on cancel / Esc / backdrop click. */
export type ConfirmFn = (messageOrOptions: string | ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/**
 * App-wide replacement for `window.confirm()`, which can't be styled and looks jarring next to the rest of the UI.
 * Mount once near the root (inside the app shell); `useConfirm()` then works from any client component, so a call site
 * converts 1:1 from `if (!window.confirm(msg)) return;` to `if (!(await confirm(msg))) return;`.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  // The last question asked: while the dialog plays its exit animation `request` is already null, and the text must not vanish mid-fade.
  const [lastRequest, setLastRequest] = useState<ConfirmOptions | null>(null);
  if (request && request !== lastRequest) setLastRequest(request);
  const shown = request ?? lastRequest;
  const resolveRef = useRef<((result: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((messageOrOptions) => {
    return new Promise<boolean>((resolve) => {
      // A second confirm() while one is open supersedes it; settle the first as "no" so its caller isn't left hanging.
      resolveRef.current?.(false);
      resolveRef.current = resolve;
      setRequest(typeof messageOrOptions === "string" ? { message: messageOrOptions } : messageOrOptions);
    });
  }, []);

  // If the provider unmounts mid-prompt (route change), resolve the pending promise instead of leaking it.
  useEffect(
    () => () => {
      resolveRef.current?.(false);
      resolveRef.current = null;
    },
    [],
  );

  function settle(result: boolean) {
    setRequest(null);
    resolveRef.current?.(result);
    resolveRef.current = null;
  }

  const danger = shown?.tone === "danger";

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={request !== null}
        onClose={() => settle(false)}
        title={shown?.title ?? "Please confirm"}
        size="sm"
        footer={
          <>
            {/* Destructive prompts focus Cancel first so a reflexive Enter can't delete something. */}
            <Button variant="secondary" onClick={() => settle(false)} autoFocus={danger}>
              {shown?.cancelLabel ?? "Cancel"}
            </Button>
            <Button variant={danger ? "danger" : "primary"} onClick={() => settle(true)} autoFocus={!danger}>
              {shown?.confirmLabel ?? "Confirm"}
            </Button>
          </>
        }
      >
        <div className="text-sm whitespace-pre-wrap text-slate-600">{shown?.message}</div>
      </Modal>
    </ConfirmContext.Provider>
  );
}

/** Returns `confirm(messageOrOptions): Promise<boolean>`. Must be used under `<ConfirmProvider>`. */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm must be used within a ConfirmProvider");
  return confirm;
}
