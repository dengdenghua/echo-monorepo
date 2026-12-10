// Cross-worker tail recovery tests for useRealtimeThread.

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useRealtimeThread } from "./use-realtime-thread";
import { flushPromises } from "./use-realtime-thread.test-helpers";

describe("useRealtimeThread cross-worker tail recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const TS = "2026-01-01T00:00:00.000Z";

  function activeTurn(withMessage = false) {
    return {
      id: "turn-live",
      threadId: "th",
      status: "inProgress",
      items: withMessage
        ? [
            {
              id: "message-1",
              type: "agentMessage",
              status: "inProgress",
              createdAt: TS,
              text: "",
            },
          ]
        : [],
      startedAt: TS,
      completedAt: null,
      error: null,
    };
  }

  function cacheThatSkipsBackgroundBackfill() {
    let loads = 0;
    return {
      load: vi.fn(async () => {
        loads += 1;
        if (loads === 1) return null;
        return {
          streamId: "stream-a",
          cursor: 1,
          partialFrom: 1,
          events: [
            {
              sequence: 1,
              event: "thread_started",
              eventId: "cached-prefix",
              threadId: "th",
              ts: TS,
              payload: {},
            },
          ],
        };
      }),
      append: vi.fn(async () => {}),
      clear: vi.fn(async () => {}),
    };
  }

  it("polls single-flight, dedupes live overlap, then performs exactly one final drain", async () => {
    let emitNotification!: (n: {
      method: string;
      params: Record<string, unknown>;
    }) => void;
    let resolveFirstPoll!: (value: ThreadEventsTestResponse) => void;
    let eventCalls = 0;
    let eventRequestsInFlight = 0;
    let maxEventRequestsInFlight = 0;

    interface ThreadEventsTestResponse {
      events: Array<Record<string, unknown>>;
      cursor: number;
      streamId: string;
      requiresReset: boolean;
      hasMore: boolean;
      turnCount: number;
      lastTurnId: string;
      lastTurnStatus: string;
    }

    const responseForCall = (
      call: number,
    ): Promise<ThreadEventsTestResponse> => {
      if (call === 1) {
        return new Promise((resolve) => {
          resolveFirstPoll = resolve;
        });
      }
      if (call === 2) {
        return Promise.resolve({
          events: [
            {
              sequence: 12,
              event: "turn_completed",
              eventId: "terminal-event",
              threadId: "th",
              turnId: "turn-live",
              ts: "2026-01-01T00:00:05.000Z",
              payload: { status: "completed", error: null },
            },
          ],
          cursor: 12,
          streamId: "stream-a",
          requiresReset: false,
          hasMore: false,
          turnCount: 1,
          lastTurnId: "turn-live",
          lastTurnStatus: "completed",
        });
      }
      return Promise.resolve({
        events: [],
        cursor: 12,
        streamId: "stream-a",
        requiresReset: false,
        hasMore: false,
        turnCount: 1,
        lastTurnId: "turn-live",
        lastTurnStatus: "completed",
      });
    };

    const factory = (deps: {
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
    }) => {
      emitNotification = deps.onNotification;
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string) => {
          if (method === "thread/resume") {
            return Promise.resolve({
              thread: { id: "th" },
              turns: [activeTurn(true)],
              hasMore: false,
              incremental: false,
              nextEventSequence: 10,
              eventStreamId: "stream-a",
            });
          }
          if (method !== "thread/events") return Promise.resolve({});
          eventCalls += 1;
          eventRequestsInFlight += 1;
          maxEventRequestsInFlight = Math.max(
            maxEventRequestsInFlight,
            eventRequestsInFlight,
          );
          return responseForCall(eventCalls).finally(() => {
            eventRequestsInFlight -= 1;
          });
        },
      };
    };

    const replayCache = cacheThatSkipsBackgroundBackfill();
    const rendered = renderHook(() =>
      useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
        replayCache: replayCache as never,
      }),
    );
    await flushPromises();
    expect(rendered.result.current.state.turns.at(-1)?.status).toBe(
      "inProgress",
    );

    act(() => {
      emitNotification({
        method: "item/agentMessage/delta",
        params: {
          threadId: "th",
          turnId: "turn-live",
          itemId: "message-1",
          delta: "abc",
          eventId: "live-and-poll",
        },
      });
      vi.advanceTimersByTime(750);
    });
    expect(eventCalls).toBe(1);

    // A slow request must not be overlapped by timer ticks.
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(eventCalls).toBe(1);
    expect(maxEventRequestsInFlight).toBe(1);

    resolveFirstPoll({
      events: [
        {
          sequence: 11,
          event: "item_delta",
          eventId: "live-and-poll",
          threadId: "th",
          turnId: "turn-live",
          ts: "2026-01-01T00:00:01.000Z",
          payload: {
            itemId: "message-1",
            kind: "agentMessage",
            delta: "abc",
          },
        },
      ],
      cursor: 11,
      streamId: "stream-a",
      requiresReset: false,
      hasMore: false,
      turnCount: 1,
      lastTurnId: "turn-live",
      lastTurnStatus: "inProgress",
    });
    await flushPromises();
    const message = rendered.result.current.state.turns[0]?.items[0];
    expect(message?.type === "agentMessage" && message.text).toBe("abc");

    act(() => {
      vi.advanceTimersByTime(750);
    });
    expect(eventCalls).toBe(2);
    await flushPromises();
    expect(rendered.result.current.state.turns.at(-1)?.status).toBe(
      "completed",
    );

    // First terminal observation schedules one immediate durable tail drain.
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(eventCalls).toBe(3);
    await flushPromises();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(eventCalls).toBe(3);
    expect(maxEventRequestsInFlight).toBe(1);
    rendered.unmount();
  });

  it("lets an in-flight tail poll repair a bad start and its dependent live delta", async () => {
    let emitBatch!: (
      notes: Array<{ method: string; params: Record<string, unknown> }>,
    ) => void;
    let resolvePoll!: (value: Record<string, unknown>) => void;
    let eventCalls = 0;
    const repairedItem = {
      id: "message-repaired",
      type: "agentMessage",
      status: "inProgress",
      createdAt: TS,
      text: "",
    };
    const factory = (deps: {
      onNotificationBatch?: (
        notes: Array<{ method: string; params: Record<string, unknown> }>,
      ) => void;
      onOpen?: () => void;
    }) => {
      emitBatch = (notes) => deps.onNotificationBatch?.(notes);
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string) => {
          if (method === "thread/resume") {
            return Promise.resolve({
              thread: { id: "th" },
              turns: [activeTurn()],
              hasMore: false,
              incremental: false,
              nextEventSequence: 10,
              eventStreamId: "stream-a",
            });
          }
          if (method === "thread/events") {
            eventCalls += 1;
            return new Promise<Record<string, unknown>>((resolve) => {
              resolvePoll = resolve;
            });
          }
          return Promise.resolve({});
        },
      };
    };
    const replayCache = cacheThatSkipsBackgroundBackfill();
    const rendered = renderHook(() =>
      useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
        replayCache: replayCache as never,
      }),
    );
    await flushPromises();
    act(() => vi.advanceTimersByTime(750));
    expect(eventCalls).toBe(1);

    act(() => {
      emitBatch([
        {
          method: "item/started",
          params: {
            threadId: "th",
            turnId: "turn-live",
            eventId: "repair-start",
            item: null,
          },
        },
        {
          method: "item/agentMessage/delta",
          params: {
            threadId: "th",
            turnId: "turn-live",
            itemId: repairedItem.id,
            eventId: "repair-delta",
            delta: "repaired",
          },
        },
      ]);
    });
    expect(rendered.result.current.state.turns[0]?.items).toEqual([]);

    resolvePoll({
      events: [
        {
          sequence: 11,
          event: "item_started",
          eventId: "repair-start",
          threadId: "th",
          turnId: "turn-live",
          ts: TS,
          payload: { item: repairedItem },
        },
        {
          sequence: 12,
          event: "item_delta",
          eventId: "repair-delta",
          threadId: "th",
          turnId: "turn-live",
          ts: TS,
          payload: {
            itemId: repairedItem.id,
            kind: "agentMessage",
            delta: "repaired",
          },
        },
      ],
      cursor: 12,
      streamId: "stream-a",
      requiresReset: false,
      hasMore: false,
      turnCount: 1,
      lastTurnId: "turn-live",
      lastTurnStatus: "inProgress",
    });
    await flushPromises();
    expect(rendered.result.current.state.turns[0]?.items).toEqual([
      { ...repairedItem, text: "repaired" },
    ]);
    rendered.unmount();
  });

  it("stops recovery polling while offline and after unmount", async () => {
    let emitOpen!: () => void;
    let emitClose!: () => void;
    let resolveOldPoll!: (value: Record<string, unknown>) => void;
    let eventCalls = 0;
    let eventRequestsInFlight = 0;
    let maxEventRequestsInFlight = 0;
    const factory = (deps: {
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      emitOpen = () => deps.onOpen?.();
      emitClose = () => deps.onClose?.(1006, "offline");
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string) => {
          if (method === "thread/resume") {
            return Promise.resolve({
              thread: { id: "th" },
              turns: [activeTurn()],
              hasMore: false,
              incremental: false,
              nextEventSequence: 10,
              eventStreamId: "stream-a",
            });
          }
          if (method === "thread/events") {
            eventCalls += 1;
            eventRequestsInFlight += 1;
            maxEventRequestsInFlight = Math.max(
              maxEventRequestsInFlight,
              eventRequestsInFlight,
            );
            const response = {
              events: [] as Array<Record<string, unknown>>,
              cursor: 10,
              streamId: "stream-a",
              requiresReset: false,
              hasMore: false,
              turnCount: 1,
              lastTurnId: "turn-live",
              lastTurnStatus: "inProgress",
            };
            const pending =
              eventCalls === 1
                ? new Promise<Record<string, unknown>>((resolve) => {
                    resolveOldPoll = resolve;
                  })
                : Promise.resolve(response);
            return pending.finally(() => {
              eventRequestsInFlight -= 1;
            });
          }
          return Promise.resolve({});
        },
      };
    };
    const replayCache = cacheThatSkipsBackgroundBackfill();
    const rendered = renderHook(() =>
      useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
        replayCache: replayCache as never,
      }),
    );
    await flushPromises();

    // Let the first poll start and remain unresolved across a close/open.
    act(() => vi.advanceTimersByTime(750));
    expect(eventCalls).toBe(1);
    act(() => emitClose());
    act(() => vi.advanceTimersByTime(5_000));
    expect(eventCalls).toBe(1);

    act(() => emitOpen());
    await flushPromises();
    // The reconnect catch-up waits for the old physical request to settle.
    expect(eventCalls).toBe(1);
    resolveOldPoll({
      events: [],
      cursor: 10,
      streamId: "stream-a",
      requiresReset: false,
      hasMore: false,
      turnCount: 1,
      lastTurnId: "turn-live",
      lastTurnStatus: "inProgress",
    });
    await flushPromises();
    expect(eventCalls).toBe(2);
    expect(maxEventRequestsInFlight).toBe(1);
    rendered.unmount();
    act(() => vi.advanceTimersByTime(5_000));
    expect(eventCalls).toBe(2);
  });

  it("starts durable confirmation before the live-only id ledger can grow without bound", async () => {
    let emitNotification!: (n: {
      method: string;
      params: Record<string, unknown>;
    }) => void;
    let eventCalls = 0;
    const factory = (deps: {
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
    }) => {
      emitNotification = deps.onNotification;
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string) => {
          if (method === "thread/resume") {
            return Promise.resolve({
              thread: { id: "th" },
              turns: [],
              hasMore: false,
              incremental: false,
              nextEventSequence: 10,
              eventStreamId: "stream-a",
            });
          }
          if (method === "thread/events") {
            eventCalls += 1;
            return Promise.resolve({
              events: [],
              cursor: 10,
              streamId: "stream-a",
              requiresReset: false,
              hasMore: false,
              turnCount: 1,
              lastTurnId: "turn-live",
              lastTurnStatus: "inProgress",
            });
          }
          return Promise.resolve({});
        },
      };
    };
    const replayCache = cacheThatSkipsBackgroundBackfill();
    const rendered = renderHook(() =>
      useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
        replayCache: replayCache as never,
      }),
    );
    await flushPromises();
    act(() => {
      emitNotification({
        method: "turn/started",
        params: {
          threadId: "th",
          turn: activeTurn(),
          eventId: "live-0",
        },
      });
      for (let index = 1; index < 512; index += 1) {
        emitNotification({
          method: "turn/heartbeat",
          params: {
            threadId: "th",
            turnId: "turn-live",
            eventId: `live-${index}`,
          },
        });
      }
      vi.advanceTimersByTime(0);
    });
    expect(eventCalls).toBe(1);
    rendered.unmount();
  });
});
