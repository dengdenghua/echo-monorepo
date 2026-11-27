import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useVisibilityPolling } from "./use-visibility-polling";

describe("useVisibilityPolling", () => {
  let visibilityState: DocumentVisibilityState = "visible";

  beforeEach(() => {
    vi.useFakeTimers();
    visibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibilityState,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("calls callback immediately and at each visible interval", () => {
    const callback = vi.fn();
    renderHook(() =>
      useVisibilityPolling(callback, { intervalMs: 1000 }),
    );

    expect(callback).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3000);
    expect(callback).toHaveBeenCalledTimes(4);
  });

  it("pauses timer while document is hidden and fetches immediately on resume", () => {
    const callback = vi.fn();
    renderHook(() =>
      useVisibilityPolling(callback, { intervalMs: 1000 }),
    );
    expect(callback).toHaveBeenCalledTimes(1);

    visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(5000);
    expect(callback).toHaveBeenCalledTimes(1);

    visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(callback).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(2000);
    expect(callback).toHaveBeenCalledTimes(4);
  });

  it("respects enabled=false and immediate=false", () => {
    const callback = vi.fn();
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useVisibilityPolling(callback, {
          intervalMs: 1000,
          enabled,
          immediate: false,
        }),
      { initialProps: { enabled: false } },
    );

    vi.advanceTimersByTime(3000);
    expect(callback).not.toHaveBeenCalled();

    rerender({ enabled: true });
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("stops polling and marks context inactive on unmount", () => {
    let contextActive: (() => boolean) | null = null;
    const callback = vi.fn(({ isActive }) => {
      contextActive = isActive;
    });

    const { unmount } = renderHook(() =>
      useVisibilityPolling(callback, { intervalMs: 1000 }),
    );

    expect(contextActive?.()).toBe(true);
    unmount();
    expect(contextActive?.()).toBe(false);

    vi.advanceTimersByTime(3000);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
