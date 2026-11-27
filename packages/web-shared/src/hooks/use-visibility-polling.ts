import { useEffect, useRef } from "react";

export interface VisibilityPollingContext {
  isActive: () => boolean;
}

export interface UseVisibilityPollingOptions {
  /** Polling interval in milliseconds. Polling is skipped when <= 0 or non-finite. */
  intervalMs: number;
  /** Whether polling is enabled. Defaults to true. */
  enabled?: boolean;
  /** Whether to run immediately on mount or enable. Defaults to true. */
  immediate?: boolean;
  /** Whether to run immediately when the document returns to visible. Defaults to true. */
  pollOnResume?: boolean;
}

/**
 * Periodically invokes `callback` while the document is visible, pausing the
 * timer when the tab is hidden and resuming cleanly on foregrounding.
 */
export function useVisibilityPolling(
  callback: (context: VisibilityPollingContext) => void | Promise<void>,
  {
    intervalMs,
    enabled = true,
    immediate = true,
    pollOnResume = true,
  }: UseVisibilityPollingOptions,
): void {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled || !Number.isFinite(intervalMs) || intervalMs <= 0) {
      return;
    }

    let active = true;
    const context: VisibilityPollingContext = {
      isActive: () => active,
    };

    const run = () => {
      if (!active) return;
      void callbackRef.current(context);
    };

    const isHidden = () =>
      typeof document !== "undefined" && document.visibilityState === "hidden";

    if (immediate && (!isHidden() || !pollOnResume)) {
      run();
    }

    let timer: ReturnType<typeof setInterval> | null = null;

    const startTimer = () => {
      if (timer !== null) return;
      timer = setInterval(run, intervalMs);
    };

    const stopTimer = () => {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    };

    if (!isHidden()) {
      startTimer();
    }

    const handleVisibilityChange = () => {
      if (!active) return;
      if (isHidden()) {
        stopTimer();
      } else {
        if (pollOnResume) {
          run();
        }
        startTimer();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      active = false;
      stopTimer();
      if (typeof document !== "undefined") {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange,
        );
      }
    };
  }, [enabled, intervalMs, immediate, pollOnResume]);
}
