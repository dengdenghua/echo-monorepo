import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { isApiErrorStatus } from "@/core/api/request";
import { currentActorScope, getAuthSessionRevision } from "@/core/auth/api";

import { getBackendBaseURL } from "@/core/config";

import type { ReportHandoff } from "./report-handoffs";

type Load = (signal: AbortSignal) => Promise<ReportHandoff[]>;

/** No query cache or browser storage. Both the list and any in-flight action
 * belong exclusively to the login that opened this panel. */
export function useReportHandoffs(load: Load) {
  const [owner] = useState(() => ({
    backend: getBackendBaseURL(),
    actor: currentActorScope(),
    session: getAuthSessionRevision(),
  }));
  const [items, setItems] = useState<ReportHandoff[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const poll = useRef<AbortController | null>(null);
  const action = useRef<AbortController | null>(null);
  const valid = useCallback(
    () =>
      owner.backend === getBackendBaseURL() &&
      owner.actor === currentActorScope() &&
      owner.session === getAuthSessionRevision(),
    [owner],
  );
  const expire = useCallback(() => {
    action.current?.abort();
    poll.current?.abort();
    setExpired(true);
    setItems([]);
  }, []);
  const refresh = useCallback(async () => {
    if (expired || document.hidden || poll.current) return;
    if (!valid()) return expire();
    const request = new AbortController();
    poll.current = request;
    try {
      const rows = await load(
        AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
      );
      if (request.signal.aborted) return;
      if (!valid()) return expire();
      setItems(rows);
      setUnavailable(false);
    } catch (error) {
      if (request.signal.aborted) return;
      if (!valid() || isApiErrorStatus(error, 401, 403)) return expire();
      if (isApiErrorStatus(error, 404)) setItems([]);
      setUnavailable(true);
    } finally {
      if (poll.current === request) poll.current = null;
    }
  }, [expired, expire, load, valid]);

  useLayoutEffect(() => {
    if (expired) return;
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
      poll.current?.abort();
      action.current?.abort();
      poll.current = null;
      action.current = null;
    };
  }, [expired, refresh]);

  const run = useCallback(
    async <T>(
      perform: (signal: AbortSignal) => Promise<T>,
      done: (value: T) => void,
      failed: (error: unknown) => void,
    ) => {
      if (expired || action.current || document.hidden) return;
      if (!valid()) return expire();
      const request = new AbortController();
      action.current = request;
      setBusy(true);
      try {
        const result = await perform(
          AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
        );
        if (request.signal.aborted) return;
        if (!valid()) return expire();
        done(result);
      } catch (error) {
        if (request.signal.aborted) return;
        if (!valid() || isApiErrorStatus(error, 401, 403)) return expire();
        failed(error);
      } finally {
        if (action.current === request) {
          action.current = null;
          setBusy(false);
        }
      }
    },
    [expired, expire, valid],
  );

  function record(result: ReportHandoff) {
    // An older list response may still be in flight when a receipt arrives.
    poll.current?.abort();
    poll.current = null;
    setUnavailable(false);
    setItems((previous) => [
      result,
      ...previous.filter((item) => item.id !== result.id),
    ]);
  }

  return {
    items,
    unavailable,
    expired: expired || !valid(),
    refresh,
    run,
    busy,
    record,
  };
}
