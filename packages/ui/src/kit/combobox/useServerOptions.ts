import { useCallback, useEffect, useRef, useState } from "react";
import type { ComboboxOption, LoadOptions } from "./types";

export interface ServerList<D> {
  /** The search term `options` answer. */
  query: string;
  options: ComboboxOption<D>[];
  /** A request is waiting out the debounce or is on its way. */
  loading: boolean;
  failed: boolean;
}

const IDLE = { query: "", options: [], loading: false, failed: false };

/**
 * Debounced server search. Only the newest request may answer: each new term (and closing the list) aborts the one before
 * it, so a slow, stale response can never replace a newer one, whether or not the loader honours the signal.
 */
export function useServerOptions<D>(load: LoadOptions<D> | undefined, debounceMs: number) {
  const [list, setList] = useState<ServerList<D>>(IDLE);
  const latest = useRef(load);
  latest.current = load;
  const timer = useRef<number | undefined>(undefined);
  const request = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    request.current?.abort();
    request.current = null;
  }, []);

  /** `wait` 0 asks at once (opening the list, retrying). */
  const search = useCallback(
    (query: string, wait = debounceMs) => {
      cancel();
      const controller = new AbortController();
      request.current = controller;
      // The rows already showing stay (dimmed) until the new ones are in.
      setList((previous) => ({ ...previous, loading: true, failed: false }));
      timer.current = window.setTimeout(() => {
        latest.current?.(query, { signal: controller.signal }).then(
          (options) => {
            if (!controller.signal.aborted) setList({ query, options, loading: false, failed: false });
          },
          () => {
            if (!controller.signal.aborted) setList({ query, options: [], loading: false, failed: true });
          },
        );
      }, wait);
    },
    [cancel, debounceMs],
  );

  const reset = useCallback(() => {
    cancel();
    setList(IDLE);
  }, [cancel]);

  useEffect(() => cancel, [cancel]);

  return { list, search, reset };
}
