"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "../lib/cn";
import { PRESENCE_EXIT_MS, presenceExitMs } from "./usePresence";

type ToastKind = "success" | "error" | "info";

export interface ToastOptions {
  /** Milliseconds before auto-dismiss. `0` keeps it until closed. Defaults to 4000 (6000 for errors). */
  duration?: number;
}

interface ToastItemData {
  id: string;
  kind: ToastKind;
  message: ReactNode;
  duration: number;
  /** Dismissed and fading out: it stays in the list for the exit animation (see `dismiss`). */
  leaving?: boolean;
}

export interface ToastApi {
  /** Each returns the toast id, usable with `dismiss`. */
  success: (message: ReactNode, options?: ToastOptions) => string;
  error: (message: ReactNode, options?: ToastOptions) => string;
  info: (message: ReactNode, options?: ToastOptions) => string;
  dismiss: (id: string) => void;
}

const DEFAULT_DURATION: Record<ToastKind, number> = { success: 4000, info: 4000, error: 6000 };

// Full literal classes so Tailwind sees them; colours are the --color-status-* tokens (info/success/error pairs).
const KIND_STYLES: Record<ToastKind, { box: string; Icon: typeof Info }> = {
  success: { box: "bg-status-success-bg text-status-success-fg", Icon: CircleCheck },
  error: { box: "bg-status-error-bg text-status-error-fg", Icon: CircleAlert },
  info: { box: "bg-status-info-bg text-status-info-fg", Icon: Info },
};

const ToastContext = createContext<ToastApi | null>(null);

const subscribeNoop = () => () => {};

/** `false` on the server / hydration render, `true` afterwards - gates the `document.body` portal without a setState-in-effect. */
function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

export interface ToastProviderProps {
  children: ReactNode;
  /** Max toasts on screen; the oldest is dropped beyond this. Defaults to 5. */
  max?: number;
  /** Accessible name of each toast's close button. Defaults to "Dismiss notification". */
  dismissLabel?: string;
}

/**
 * Mounts the toast viewport (portaled to `<body>`, z-[70] so it sits above Modal's z-50 and popovers' z-[60]) and
 * provides `useToast()`. Bottom-right on desktop, top of the screen on mobile where the bottom is thumb/keyboard territory.
 *
 * Accessibility: two always-present live regions - polite (`role="status"`) for success/info and assertive
 * (`role="alert"`) for errors. They exist from first mount, before any toast, because screen readers only announce
 * changes to a live region that was already in the DOM.
 */
export function ToastProvider({ children, max = 5, dismissLabel = "Dismiss notification" }: ToastProviderProps) {
  const isClient = useIsClient();
  const [toasts, setToasts] = useState<ToastItemData[]>([]);
  const counter = useRef(0);

  // A dismissed toast first fades out (`leaving`), then leaves the list when the exit animation (120 ms) is over; with reduced motion it leaves at once.
  const dismiss = useCallback((id: string) => {
    const wait = presenceExitMs(PRESENCE_EXIT_MS);
    const remove = () => setToasts((current) => current.filter((toast) => toast.id !== id));
    if (wait === 0) {
      remove();
      return;
    }
    setToasts((current) => current.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)));
    window.setTimeout(remove, wait);
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: ReactNode, options?: ToastOptions) => {
      counter.current += 1;
      const id = `toast-${counter.current}`;
      const duration = options?.duration ?? DEFAULT_DURATION[kind];
      setToasts((current) => [...current, { id, kind, message, duration }].slice(-max));
      return id;
    },
    [max],
  );

  // Stable identity so consumers can list `toast` in effect deps without re-running on every provider render.
  const api = useMemo<ToastApi>(
    () => ({
      success: (message, options) => push("success", message, options),
      error: (message, options) => push("error", message, options),
      info: (message, options) => push("info", message, options),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {isClient
        ? createPortal(
            // data-inert-exempt: a modal layer (Drawer) makes the rest of the page inert, but a "saved" / error message must still be announced and dismissable.
            <div data-inert-exempt className="pointer-events-none fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[70] flex flex-col gap-2 sm:inset-x-auto sm:top-auto sm:right-4 sm:bottom-4 sm:w-96">
              <div role="status" aria-live="polite" className="flex flex-col gap-2">
                {toasts
                  .filter((toast) => toast.kind !== "error")
                  .map((toast) => (
                    <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} dismissLabel={dismissLabel} />
                  ))}
              </div>
              <div role="alert" aria-live="assertive" className="flex flex-col gap-2">
                {toasts
                  .filter((toast) => toast.kind === "error")
                  .map((toast) => (
                    <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} dismissLabel={dismissLabel} />
                  ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss, dismissLabel }: { toast: ToastItemData; onDismiss: (id: string) => void; dismissLabel: string }) {
  const [paused, setPaused] = useState(false);
  // Time left on the auto-dismiss clock. Kept in a ref so pausing/resuming doesn't restart the full duration.
  const remaining = useRef(toast.duration);
  const { box, Icon } = KIND_STYLES[toast.kind];

  useEffect(() => {
    if (paused || toast.duration <= 0) return undefined;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      // On pause (or unmount) bank the elapsed time; resuming then continues from what's left.
      remaining.current -= Date.now() - startedAt;
    };
  }, [paused, toast.id, toast.duration, onDismiss]);

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    // Focus moving between this toast's own controls is not a "leave".
    if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
  }

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={onBlur}
      data-state={toast.leaving ? "closed" : "open"}
      // pointer-events-auto: the viewport is pointer-events-none so the gaps between toasts never block the page.
      // The outer layer is OPAQUE (surface-raised) so the status colour on top, a translucent wash in dark mode, never shows the page through it.
      // `toast-in`: slides up 8 px while fading in; the closed state fades out (motion.css).
      className="toast-in pointer-events-auto rounded-xl bg-surface-raised shadow-lg ring-1 ring-black/5"
    >
      <div className={cn("flex items-start gap-3 rounded-xl px-4 py-3 text-sm", box)}>
        <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1 font-medium break-words">{toast.message}</div>
        {/* A bare button rather than IconButton: it must inherit the toast's tone colour, and IconButton's variants set their own. */}
        <button
          type="button"
          aria-label={dismissLabel}
          title={dismissLabel}
          onClick={() => onDismiss(toast.id)}
          className="-mt-1 -mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg pointer-coarse:-mt-2.5 pointer-coarse:-mr-3 pointer-coarse:size-11 hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-current focus-visible:outline-none"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** `{ success, error, info, dismiss }`. Must be used under `<ToastProvider>`; the returned object is referentially stable. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used within a ToastProvider");
  return api;
}
