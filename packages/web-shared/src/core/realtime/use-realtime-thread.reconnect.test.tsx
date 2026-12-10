// Reconnect reconciliation and public request thread isolation tests
// for useRealtimeThread.

import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useRealtimeThread } from "./use-realtime-thread";
import {
  type FakeClientHandles,
  type IncomingRequestFn,
  turn,
} from "./use-realtime-thread.test-helpers";

describe("useRealtimeThread reconnect reconciliation", () => {
  it("keeps live state until incremental server truth arrives", async () => {
    const handles: FakeClientHandles[] = [];
    let resumeCount = 0;
    const eventsParams: Record<string, unknown>[] = [];
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      handles.push({
        emitRequest: (req) => deps.onIncomingRequest(req),
        emitOpen: () => deps.onOpen?.(),
        emitClose: (code, reason) => deps.onClose?.(code, reason),
      });
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string, params?: Record<string, unknown>) => {
          // Incremental reconnects go through thread/events (event mode).
          if (method === "thread/events") {
            eventsParams.push(params ?? {});
            return Promise.resolve({
              thread: { id: "th" },
              events: [
                {
                  sequence: 11,
                  event: "turn_completed",
                  eventId: "evt_done",
                  threadId: "th",
                  turnId: "t-live",
                  ts: "2026-01-01T00:00:05.000Z",
                  payload: { status: "completed", error: null },
                },
              ],
              cursor: 11,
              streamId: "stream-a",
              requiresReset: false,
              hasMore: false,
              turnCount: 1,
              lastTurnId: "t-live",
              lastTurnStatus: "completed",
            });
          }
          if (method !== "thread/resume") return Promise.resolve({});
          resumeCount += 1;
          return Promise.resolve({
            thread: { id: "th" },
            turns: [turn("t-live", "inProgress")],
            hasMore: false,
            incremental: false,
            nextEventSequence: 10,
            eventStreamId: "stream-a",
          });
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );

    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.status).toBe("inProgress"),
    );

    act(() => {
      handles[0]!.emitClose(1006, "network lost");
    });
    expect(rendered.result.current.connected).toBe(false);
    expect(rendered.result.current.state.turns[0]?.status).toBe("inProgress");

    act(() => {
      handles[0]!.emitOpen();
    });

    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.status).toBe("completed"),
    );
    expect(resumeCount).toBe(1);
    // thread/events sees the background backfill (afterSequence 0) AND the
    // incremental reconnect fetch — assert on the incremental one.
    expect(eventsParams[eventsParams.length - 1]).toMatchObject({
      afterSequence: 10,
      eventStreamId: "stream-a",
    });
  });

  it("replaces the timeline when the server resets the event stream", async () => {
    const handles: FakeClientHandles[] = [];
    const resumeParams: Record<string, unknown>[] = [];
    const eventsParams: Record<string, unknown>[] = [];
    let resumeCount = 0;
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      handles.push({
        emitRequest: (req) => deps.onIncomingRequest(req),
        emitOpen: () => deps.onOpen?.(),
        emitClose: (code, reason) => deps.onClose?.(code, reason),
      });
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string, params?: Record<string, unknown>) => {
          // The server reports a foreign stream: event mode defers to the
          // snapshot path, which replaces the whole timeline.
          if (method === "thread/events") {
            eventsParams.push(params ?? {});
            return Promise.resolve({
              thread: { id: "th" },
              events: [],
              cursor: 3,
              streamId: "stream-new",
              requiresReset: true,
              hasMore: false,
              turnCount: 1,
              lastTurnId: "t-new",
              lastTurnStatus: "completed",
            });
          }
          if (method !== "thread/resume") return Promise.resolve({});
          resumeCount += 1;
          resumeParams.push(params ?? {});
          return Promise.resolve(
            resumeCount === 1
              ? {
                  thread: { id: "th" },
                  turns: [turn("t-old", "completed")],
                  hasMore: false,
                  incremental: false,
                  nextEventSequence: 3,
                  eventStreamId: "stream-old",
                }
              : {
                  thread: { id: "th" },
                  turns: [turn("t-new", "completed")],
                  hasMore: false,
                  incremental: false,
                  nextEventSequence: 3,
                  eventStreamId: "stream-new",
                },
          );
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-old"),
    );

    act(() => {
      handles[0]!.emitClose(1006, "network lost");
      handles[0]!.emitOpen();
    });

    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-new"),
    );
    expect(rendered.result.current.state.turns).toHaveLength(1);
    // Event mode was attempted against the old stream (among background
    // backfill calls, which use afterSequence 0)...
    expect(eventsParams).toContainEqual(
      expect.objectContaining({
        afterSequence: 3,
        eventStreamId: "stream-old",
      }),
    );
    // ...then the snapshot fallback ran WITHOUT the stale cursor.
    expect(resumeCount).toBe(2);
    expect(resumeParams[1]).not.toHaveProperty("afterSequence");
  });

  it("preserves the timeline when an incremental resume has no changes", async () => {
    const handles: FakeClientHandles[] = [];
    const eventsParams: Record<string, unknown>[] = [];
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      handles.push({
        emitRequest: (req) => deps.onIncomingRequest(req),
        emitOpen: () => deps.onOpen?.(),
        emitClose: (code, reason) => deps.onClose?.(code, reason),
      });
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string, params?: Record<string, unknown>) => {
          if (method === "thread/events") {
            eventsParams.push(params ?? {});
            return Promise.resolve({
              thread: { id: "th" },
              events: [],
              cursor: 20,
              streamId: "stream-b",
              requiresReset: false,
              hasMore: false,
              turnCount: 1,
              lastTurnId: "t-stable",
              lastTurnStatus: "completed",
            });
          }
          if (method !== "thread/resume") return Promise.resolve({});
          return Promise.resolve({
            thread: { id: "th" },
            turns: [turn("t-stable", "completed")],
            hasMore: true,
            incremental: false,
            nextEventSequence: 20,
          });
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-stable"),
    );

    act(() => {
      handles[0]!.emitClose(1006, "network lost");
      handles[0]!.emitOpen();
    });

    // The incremental reconnect fetch uses the durable cursor (the other
    // thread/events call with afterSequence 0 is the background backfill).
    await waitFor(() =>
      expect(eventsParams).toContainEqual(
        expect.objectContaining({ afterSequence: 20 }),
      ),
    );
    expect(rendered.result.current.state.turns[0]?.id).toBe("t-stable");
    expect(rendered.result.current.state.hasMoreTurns).toBe(true);
  });

  it("does not double-apply an event delivered live before the log fold", async () => {
    const handles: FakeClientHandles[] = [];
    let emitNotification:
      | ((n: { method: string; params: Record<string, unknown> }) => void)
      | undefined;
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      emitNotification = deps.onNotification;
      handles.push({
        emitRequest: (req) => deps.onIncomingRequest(req),
        emitOpen: () => deps.onOpen?.(),
        emitClose: (code, reason) => deps.onClose?.(code, reason),
      });
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string) => {
          if (method === "thread/events") {
            // The log slice CONTAINS the delta the client already applied
            // live — the shared eventId must make the fold a no-op.
            return Promise.resolve({
              thread: { id: "th" },
              events: [
                {
                  sequence: 11,
                  event: "item_delta",
                  eventId: "evt_dup",
                  threadId: "th",
                  turnId: "t-live",
                  ts: "2026-01-01T00:00:01.000Z",
                  payload: { itemId: "i1", kind: "agentMessage", delta: "abc" },
                },
              ],
              cursor: 11,
              streamId: "stream-a",
              requiresReset: false,
              hasMore: false,
              turnCount: 1,
              lastTurnId: "t-live",
              lastTurnStatus: "inProgress",
            });
          }
          if (method !== "thread/resume") return Promise.resolve({});
          return Promise.resolve({
            thread: { id: "th" },
            turns: [
              {
                ...turn("t-live", "inProgress"),
                items: [
                  {
                    id: "i1",
                    type: "agentMessage",
                    status: "inProgress",
                    createdAt: "2026-01-01T00:00:00.000Z",
                    text: "",
                  },
                ],
              },
            ],
            hasMore: false,
            incremental: false,
            nextEventSequence: 10,
            eventStreamId: "stream-a",
          });
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-live"),
    );

    // Live delivery of the delta, stamped with its persisted eventId.
    act(() => {
      emitNotification?.({
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "t-live",
          itemId: "i1",
          delta: "abc",
          eventId: "evt_dup",
        },
      });
    });

    act(() => {
      handles[0]!.emitClose(1006, "network lost");
      handles[0]!.emitOpen();
    });

    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );
    const item = rendered.result.current.state.turns[0]?.items[0];
    expect(item?.type === "agentMessage" && item.text).toBe("abc");
  });

});

describe("useRealtimeThread public request thread isolation", () => {
  const TS = "2026-01-01T00:00:00.000Z";

  function threadTurn(threadId: string, id: string) {
    return {
      id,
      threadId,
      status: "completed",
      items: [],
      startedAt: TS,
      completedAt: TS,
      error: null,
    };
  }

  it("drops a retired public resume result without leaking its cursor across A -> B -> A", async () => {
    let resolveLateA!: (value: Record<string, unknown>) => void;
    const resumeRequests: Record<string, unknown>[] = [];
    const calls = new Map<string, number>();
    const factory = (deps: { onOpen?: () => void }) => ({
      connect: () => deps.onOpen?.(),
      close: () => {},
      notify: () => {},
      request: (method: string, params: Record<string, unknown>) => {
        if (method !== "thread/resume") return Promise.resolve({});
        resumeRequests.push(params);
        const threadId = String(params.threadId);
        const call = (calls.get(threadId) ?? 0) + 1;
        calls.set(threadId, call);
        if (threadId === "thread-a" && call === 2) {
          return new Promise<Record<string, unknown>>((resolve) => {
            resolveLateA = resolve;
          });
        }
        const suffix = threadId === "thread-a" ? "a" : "b";
        return Promise.resolve({
          thread: { id: threadId },
          turns: [threadTurn(threadId, `${suffix}-${call}`)],
          hasMore: false,
          incremental: call > 1,
          nextEventSequence: threadId === "thread-a" ? 10 : 20,
          eventStreamId: `stream-${suffix}`,
        });
      },
    });
    const rendered = renderHook(
      ({ threadId }) =>
        useRealtimeThread({ threadId, clientFactory: factory as never }),
      { initialProps: { threadId: "thread-a" } },
    );
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("a-1"),
    );

    let retiredResume!: Promise<void>;
    act(() => {
      retiredResume = rendered.result.current.resume();
    });
    await waitFor(() => expect(resolveLateA).toBeTypeOf("function"));

    rendered.rerender({ threadId: "thread-b" });
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("b-1"),
    );
    await act(async () => {
      resolveLateA({
        thread: { id: "thread-a" },
        turns: [threadTurn("thread-a", "a-late")],
        hasMore: true,
        incremental: false,
        nextEventSequence: 999,
        eventStreamId: "stream-a-late",
      });
      await retiredResume;
    });
    expect(rendered.result.current.state.turns.map((turn) => turn.id)).toEqual([
      "b-1",
    ]);

    await act(async () => {
      await rendered.result.current.resume();
    });
    const latestBRequest = [...resumeRequests]
      .reverse()
      .find((request) => request.threadId === "thread-b");
    expect(latestBRequest).toMatchObject({
      afterSequence: 20,
      eventStreamId: "stream-b",
    });

    // Returning to the same string id creates a new generation; the first A
    // result above must remain retired rather than becoming current again.
    rendered.rerender({ threadId: "thread-a" });
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("a-3"),
    );
    expect(rendered.result.current.state.turns[0]?.id).not.toBe("a-late");
  });

  it("lets B page while A is pending and ignores A's late older turns", async () => {
    let resolveOlderA!: (value: Record<string, unknown>) => void;
    const pagingRequests: Record<string, unknown>[] = [];
    const factory = (deps: { onOpen?: () => void }) => ({
      connect: () => deps.onOpen?.(),
      close: () => {},
      notify: () => {},
      request: (method: string, params: Record<string, unknown>) => {
        if (method !== "thread/resume") return Promise.resolve({});
        const threadId = String(params.threadId);
        if (params.beforeTurnId) {
          pagingRequests.push(params);
          if (threadId === "thread-a") {
            return new Promise<Record<string, unknown>>((resolve) => {
              resolveOlderA = resolve;
            });
          }
          return Promise.resolve({
            thread: { id: threadId },
            turns: [threadTurn(threadId, "b-older")],
            hasMore: false,
          });
        }
        const suffix = threadId === "thread-a" ? "a" : "b";
        return Promise.resolve({
          thread: { id: threadId },
          turns: [threadTurn(threadId, `${suffix}-newest`)],
          hasMore: true,
        });
      },
    });
    const rendered = renderHook(
      ({ threadId }) =>
        useRealtimeThread({ threadId, clientFactory: factory as never }),
      { initialProps: { threadId: "thread-a" } },
    );
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("a-newest"),
    );

    let olderA!: Promise<void>;
    act(() => {
      olderA = rendered.result.current.loadOlderTurns();
    });
    await waitFor(() => expect(resolveOlderA).toBeTypeOf("function"));

    rendered.rerender({ threadId: "thread-b" });
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("b-newest"),
    );
    await act(async () => {
      await rendered.result.current.loadOlderTurns();
    });
    expect(rendered.result.current.state.turns.map((turn) => turn.id)).toEqual([
      "b-older",
      "b-newest",
    ]);

    await act(async () => {
      resolveOlderA({
        thread: { id: "thread-a" },
        turns: [threadTurn("thread-a", "a-older-late")],
        hasMore: false,
      });
      await olderA;
    });
    expect(rendered.result.current.state.turns.map((turn) => turn.id)).toEqual([
      "b-older",
      "b-newest",
    ]);
    expect(pagingRequests.map((request) => request.threadId)).toEqual([
      "thread-a",
      "thread-b",
    ]);
  });
});
