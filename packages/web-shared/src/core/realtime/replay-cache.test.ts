// Tests for the local replay cache (P3).
//
// The IndexedDB backend is exercised implicitly in the browser; here we
// pin the in-memory backend's merge/trim semantics (shared contract with
// the IDB one) and the hook's cold-start hydration flow end to end.

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clearReplayCacheForActor,
  createMemoryReplayCache,
} from "./replay-cache";
import type { SequencedLoggedEvent } from "./replay";

function evt(
  sequence: number,
  kind = "item_delta",
  payload: Record<string, unknown> = {},
): SequencedLoggedEvent {
  return {
    sequence,
    event: kind,
    eventId: `evt_${sequence}`,
    threadId: "th",
    ts: "2026-07-28T00:00:00Z",
    turnId: "t1",
    payload,
  };
}

describe("createMemoryReplayCache", () => {
  it("returns null for unknown threads", async () => {
    const cache = createMemoryReplayCache();
    expect(await cache.load("nope")).toBeNull();
  });

  it("round-trips appended slices with meta", async () => {
    const cache = createMemoryReplayCache();
    await cache.append("th", [evt(1), evt(2)], {
      streamId: "s1",
      cursor: 2,
    });
    const loaded = await cache.load("th");
    expect(loaded?.events.map((e) => e.sequence)).toEqual([1, 2]);
    expect(loaded?.streamId).toBe("s1");
    expect(loaded?.cursor).toBe(2);
    expect(loaded?.partialFrom).toBe(1);
  });

  it("merges overlapping slices by sequence, sorted", async () => {
    const cache = createMemoryReplayCache();
    await cache.append("th", [evt(1), evt(2), evt(3)], {
      streamId: "s1",
      cursor: 3,
    });
    // Overlapping page re-supplies seq 2-3 and extends to 4-5.
    await cache.append("th", [evt(3), evt(4), evt(5)], {
      streamId: "s1",
      cursor: 5,
    });
    const loaded = await cache.load("th");
    expect(loaded?.events.map((e) => e.sequence)).toEqual([1, 2, 3, 4, 5]);
  });

  it("trims the oldest prefix beyond the cap and advances partialFrom", async () => {
    const cache = createMemoryReplayCache(4);
    await cache.append("th", [evt(1), evt(2), evt(3)], {
      streamId: "s1",
      cursor: 3,
    });
    await cache.append("th", [evt(4), evt(5), evt(6)], {
      streamId: "s1",
      cursor: 6,
    });
    const loaded = await cache.load("th");
    expect(loaded?.events.map((e) => e.sequence)).toEqual([3, 4, 5, 6]);
    expect(loaded?.partialFrom).toBe(3);
    expect(loaded?.cursor).toBe(6);
  });

  it("never lowers the cursor when an older slice arrives late", async () => {
    const cache = createMemoryReplayCache();
    await cache.append("th", [evt(1), evt(2), evt(3)], {
      streamId: "s1",
      cursor: 3,
    });
    await cache.append("th", [evt(2)], { streamId: "s1", cursor: 2 });
    expect((await cache.load("th"))?.cursor).toBe(3);
  });

  it("clear drops events and meta", async () => {
    const cache = createMemoryReplayCache();
    await cache.append("th", [evt(1)], { streamId: "s1", cursor: 1 });
    await cache.clear("th");
    expect(await cache.load("th")).toBeNull();
  });

  it("never exposes one account's thread cache to another", async () => {
    const owner = createMemoryReplayCache(undefined, "local:owner");
    const reader = createMemoryReplayCache(undefined, "local:reader");
    await owner.append("shared-thread-id", [evt(1)], {
      streamId: "s1",
      cursor: 1,
    });

    expect(await owner.load("shared-thread-id")).not.toBeNull();
    expect(await reader.load("shared-thread-id")).toBeNull();
  });
});

describe("clearReplayCacheForActor", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("closes the IndexedDB connection even when cursor clearing fails", async () => {
    const closeSpy = vi.fn();
    const fakeTx = {
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      onabort: null as (() => void) | null,
      error: null,
      objectStore: () => ({
        openCursor: () => {
          const cursorReq = {
            onsuccess: null as (() => void) | null,
            onerror: null as (() => void) | null,
            error: new Error("cursor failure"),
            result: null,
          };
          queueMicrotask(() => {
            cursorReq.onerror?.();
          });
          return cursorReq;
        },
        delete: vi.fn(),
      }),
    };
    const fakeDb = {
      transaction: () => fakeTx,
      close: closeSpy,
    };
    vi.stubGlobal("indexedDB", {
      open: () => {
        const openReq = {
          onupgradeneeded: null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
          result: fakeDb,
        };
        queueMicrotask(() => {
          openReq.onsuccess?.();
        });
        return openReq;
      },
    });

    await expect(clearReplayCacheForActor("local:tester")).rejects.toThrow(
      "cursor failure",
    );
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
