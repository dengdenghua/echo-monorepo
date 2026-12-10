// Approval lifecycle, detached turns, steering, interrupt approvals,
// and cold-start replay cache tests for useRealtimeThread.

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { JsonRpcRequest } from "./envelope";
import { emptyConversation } from "./items";
import {
  useRealtimeThread,
  visibleConversationForThread,
} from "./use-realtime-thread";
import {
  type FakeClientHandles,
  type IncomingRequestFn,
  makeFakeClientFactory,
} from "./use-realtime-thread.test-helpers";

describe("visibleConversationForThread", () => {
  it("hides the previous task during a thread route transition", () => {
    const previous = emptyConversation("previous-thread");

    expect(visibleConversationForThread(previous, "next-thread")).toEqual(
      emptyConversation("next-thread"),
    );
    expect(visibleConversationForThread(previous, "previous-thread")).toBe(
      previous,
    );
  });
});

describe("useRealtimeThread approval lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const handles: FakeClientHandles[] = [];
    const factory = makeFakeClientFactory(handles);
    const rendered = renderHook(() =>
      useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
      }),
    );
    const handle = handles[0]!;
    return { rendered, handle };
  }

  it("expires a pending approval after params.timeoutMs", async () => {
    const { rendered, handle } = setup();

    let reply: unknown = null;
    act(() => {
      void handle
        .emitRequest({
          jsonrpc: "2.0",
          id: 7,
          method: "item/commandExecution/requestApproval",
          params: { tool: "exec_shell", timeoutMs: 5_000 },
        } as JsonRpcRequest)
        .then((decision) => {
          reply = decision;
        });
    });
    expect(rendered.result.current.state.pendingApprovals).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(5_001);
    });

    expect(rendered.result.current.state.pendingApprovals).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(reply).toMatchObject({ action: "decline", reason: "timeout" });
  });

  it("a user resolution cancels the expiry timer", async () => {
    const { rendered, handle } = setup();

    let reply: unknown = null;
    act(() => {
      void handle
        .emitRequest({
          jsonrpc: "2.0",
          id: 8,
          method: "item/commandExecution/requestApproval",
          params: { tool: "exec_shell", timeoutMs: 5_000 },
        } as JsonRpcRequest)
        .then((decision) => {
          reply = decision;
        });
    });

    act(() => {
      rendered.result.current.resolveApproval(8, true, { "hub:test": "loaded_role" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(reply).toMatchObject({ action: "accept", preparedRoles: { "hub:test": "loaded_role" } });
    expect(rendered.result.current.state.pendingApprovals).toHaveLength(0);

    // The timer must not fire a second resolution later.
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(reply).toMatchObject({ action: "accept" });
  });

  it("drops all pending approvals when the socket closes", () => {
    const { rendered, handle } = setup();

    act(() => {
      void handle.emitRequest({
        jsonrpc: "2.0",
        id: 9,
        method: "item/commandExecution/requestApproval",
        params: { tool: "exec_shell", timeoutMs: 60_000 },
      } as JsonRpcRequest);
    });
    expect(rendered.result.current.state.pendingApprovals).toHaveLength(1);

    act(() => {
      handle.emitClose(1006, "abnormal");
    });

    expect(rendered.result.current.state.pendingApprovals).toHaveLength(0);
  });
});

describe("useRealtimeThread detached active turn", () => {
  it("releases the route socket while the server-resident turn keeps running", async () => {
    let emitNotification!: (note: {
      method: string;
      params: Record<string, unknown>;
    }) => void;
    const close = vi.fn();
    const factory = (deps: {
      onNotification: (note: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
    }) => {
      emitNotification = deps.onNotification;
      return {
        connect: () => deps.onOpen?.(),
        close,
        notify: () => {},
        request: () => Promise.resolve({ thread: { id: "th" }, turns: [] }),
      };
    };
    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );

    act(() => {
      emitNotification({
        method: "turn/started",
        params: {
          threadId: "th",
          turn: {
            id: "turn-live",
            threadId: "th",
            status: "inProgress",
            items: [],
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
            error: null,
          },
        },
      });
    });

    rendered.unmount();
    expect(close).toHaveBeenCalledTimes(1);

    act(() => {
      emitNotification({
        method: "turn/completed",
        params: {
          threadId: "th",
          turn: {
            id: "turn-live",
            threadId: "th",
            status: "completed",
            items: [],
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: "2026-01-01T00:00:01.000Z",
            error: null,
          },
        },
      });
    });
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("useRealtimeThread live steering", () => {
  it("targets the active turn with a durable client item id", async () => {
    const requests: Array<{ method: string; params: Record<string, unknown> }> =
      [];
    let emitNotification!: (n: {
      method: string;
      params: Record<string, unknown>;
    }) => void;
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
        request: (method: string, params: Record<string, unknown>) => {
          requests.push({ method, params });
          if (method === "thread/resume") {
            return Promise.resolve({ thread: { id: "th" }, turns: [] });
          }
          return Promise.resolve({ accepted: true });
        },
      };
    };
    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );
    act(() => {
      emitNotification({
        method: "turn/started",
        params: {
          threadId: "th",
          turn: {
            id: "turn-live",
            threadId: "th",
            status: "inProgress",
            items: [],
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
            error: null,
          },
        },
      });
    });

    await act(async () => {
      await rendered.result.current.steer({ input: "  换一种实现  " });
    });

    const request = requests.find((entry) => entry.method === "turn/steer");
    expect(request?.params).toMatchObject({
      threadId: "th",
      turnId: "turn-live",
      text: "换一种实现",
    });
    expect(request?.params.itemId).toMatch(/^itm_steer_/);
  });
});

describe("useRealtimeThread interrupt approvals", () => {
  it("declines and removes approvals owned by the stopped turn", async () => {
    let emitNotification!: (n: {
      method: string;
      params: Record<string, unknown>;
    }) => void;
    let emitRequest!: (req: JsonRpcRequest) => Promise<unknown>;
    const methods: string[] = [];
    const factory = (deps: {
      onIncomingRequest: (req: JsonRpcRequest) => Promise<unknown>;
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
    }) => {
      emitNotification = deps.onNotification;
      emitRequest = deps.onIncomingRequest;
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string) => {
          methods.push(method);
          if (method === "thread/resume") {
            return Promise.resolve({ thread: { id: "th" }, turns: [] });
          }
          return Promise.resolve({ interrupted: true });
        },
      };
    };
    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );
    act(() => {
      emitNotification({
        method: "turn/started",
        params: {
          threadId: "th",
          turn: {
            id: "turn-live",
            threadId: "th",
            status: "inProgress",
            items: [],
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
            error: null,
          },
        },
      });
    });
    let decision: unknown;
    act(() => {
      void emitRequest({
        jsonrpc: "2.0",
        id: 91,
        method: "item/commandExecution/requestApproval",
        params: { threadId: "th", turnId: "turn-live" },
      }).then((value) => {
        decision = value;
      });
    });
    expect(rendered.result.current.state.pendingApprovals).toHaveLength(1);

    await act(async () => {
      await rendered.result.current.interrupt();
    });

    await waitFor(() =>
      expect(rendered.result.current.state.pendingApprovals).toHaveLength(0),
    );
    expect(decision).toEqual({ action: "decline", reason: "turn interrupted" });
    expect(methods).toContain("turn/interrupt");
    // The acknowledgement only confirms that cancellation was accepted.
    // UI terminal state must still arrive from the durable event stream.
    expect(rendered.result.current.state.turns.at(-1)?.status).toBe(
      "inProgress",
    );
  });

  it("interrupts the server-listed turn when this tab has not replayed it yet", async () => {
    const request = vi.fn(async (method: string, _params?: unknown) =>
      method === "thread/resume" ? { thread: { id: "th" }, turns: [] } : { interrupted: true },
    );
    const factory = (deps: { onOpen?: () => void }) => ({
      connect: () => deps.onOpen?.(), close: () => {}, notify: () => {}, request,
    });
    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() => expect(rendered.result.current.state.resumeState).toBe("resumed"));
    await act(() => rendered.result.current.interrupt("trn_server_active"));
    expect(request).toHaveBeenCalledWith("turn/interrupt", {
      threadId: "th", turnId: "trn_server_active",
    });
  });

  it("reconciles and rejects a false interrupt acknowledgement without inventing a terminal", async () => {
    let emitNotification!: (n: {
      method: string;
      params: Record<string, unknown>;
    }) => void;
    let resumeCalls = 0;
    const methods: string[] = [];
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
          methods.push(method);
          if (method === "turn/interrupt") {
            return Promise.resolve({ interrupted: false });
          }
          if (method === "thread/resume") {
            resumeCalls += 1;
            return Promise.resolve({
              thread: { id: "th" },
              turns:
                resumeCalls === 1
                  ? []
                  : [
                      {
                        id: "turn-live",
                        threadId: "th",
                        status: "completed",
                        items: [],
                        startedAt: "2026-01-01T00:00:00.000Z",
                        completedAt: "2026-01-01T00:00:01.000Z",
                        error: null,
                      },
                    ],
              hasMore: false,
              incremental: false,
            });
          }
          return Promise.resolve({});
        },
      };
    };
    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );
    act(() => {
      emitNotification({
        method: "turn/started",
        params: {
          threadId: "th",
          turn: {
            id: "turn-live",
            threadId: "th",
            status: "inProgress",
            items: [],
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
            error: null,
          },
        },
      });
    });

    let interruptError: unknown;
    await act(async () => {
      try {
        await rendered.result.current.interrupt();
      } catch (error) {
        interruptError = error;
      }
    });

    expect(interruptError).toBeInstanceOf(Error);
    expect(methods.filter((method) => method === "thread/resume")).toHaveLength(
      2,
    );
    expect(rendered.result.current.state.turns.at(-1)?.status).toBe(
      "completed",
    );
    expect(rendered.result.current.state.turns.at(-1)?.status).not.toBe(
      "interrupted",
    );
  });
});

describe("useRealtimeThread cold-start replay cache", () => {
  const TS = "2026-07-28T00:00:00.000Z";

  function cachedLog() {
    return [
      {
        sequence: 1,
        event: "thread_started",
        eventId: "e1",
        threadId: "th",
        ts: TS,
        turnId: null,
        payload: {},
      },
      {
        sequence: 2,
        event: "turn_started",
        eventId: "e2",
        threadId: "th",
        ts: TS,
        turnId: "t-cached",
        payload: {},
      },
      {
        sequence: 3,
        event: "item_started",
        eventId: "e3",
        threadId: "th",
        ts: TS,
        turnId: "t-cached",
        payload: {
          item: {
            id: "u1",
            type: "userMessage",
            status: "completed",
            createdAt: TS,
            text: "cached question",
          },
        },
      },
      {
        sequence: 4,
        event: "turn_completed",
        eventId: "e4",
        threadId: "th",
        ts: TS,
        turnId: "t-cached",
        payload: { status: "completed", error: null },
      },
    ];
  }

  it("hydrates from the cache and resumes in event mode", async () => {
    const { createMemoryReplayCache } = await import("./replay-cache");
    const cache = createMemoryReplayCache();
    await cache.append("th", cachedLog(), { streamId: "s-cache", cursor: 4 });

    const handles: FakeClientHandles[] = [];
    const requests: { method: string; params?: Record<string, unknown> }[] = [];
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
          requests.push({ method, params });
          if (method === "thread/events") {
            return Promise.resolve({
              thread: { id: "th" },
              events: [
                {
                  sequence: 5,
                  event: "turn_started",
                  eventId: "e5",
                  threadId: "th",
                  ts: TS,
                  turnId: "t-new",
                  payload: {},
                },
                {
                  sequence: 6,
                  event: "turn_completed",
                  eventId: "e6",
                  threadId: "th",
                  ts: TS,
                  turnId: "t-new",
                  payload: { status: "completed", error: null },
                },
              ],
              cursor: 6,
              streamId: "s-cache",
              requiresReset: false,
              hasMore: false,
              turnCount: 2,
              lastTurnId: "t-new",
              lastTurnStatus: "completed",
            });
          }
          return Promise.resolve({});
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
        replayCache: cache,
      }),
    );

    // Cached content renders from the local log...
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-cached"),
    );
    // ...then the incremental fold appends what changed since the cursor.
    await waitFor(() =>
      expect(rendered.result.current.state.turns[1]?.id).toBe("t-new"),
    );

    // Event mode only: the snapshot RPC was never needed.
    const methods = requests.map((r) => r.method);
    expect(methods).not.toContain("thread/resume");
    expect(requests[0]).toMatchObject({
      method: "thread/events",
      params: { afterSequence: 4, eventStreamId: "s-cache" },
    });

    // The fetched slice was written back for the next cold start.
    const cached = await cache.load("th");
    expect(cached?.events.map((e) => e.sequence)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(cached?.cursor).toBe(6);
  });

  it("starts with a snapshot resume when the cache is empty", async () => {
    const { createMemoryReplayCache } = await import("./replay-cache");
    const cache = createMemoryReplayCache();
    const requests: string[] = [];
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => ({
      connect: () => deps.onOpen?.(),
      close: () => {},
      notify: () => {},
      request: (method: string, params?: Record<string, unknown>) => {
        requests.push(method);
        if (method === "thread/resume") {
          return Promise.resolve({
            thread: { id: "th" },
            turns: [
              {
                id: "t1",
                threadId: "th",
                status: "completed",
                items: [],
                startedAt: TS,
                completedAt: TS,
              },
            ],
            hasMore: false,
            incremental: false,
            nextEventSequence: 9,
            eventStreamId: "s1",
          });
        }
        if (method === "thread/events") {
          // Background backfill after the snapshot lands.
          return Promise.resolve({
            thread: { id: "th" },
            events: cachedLog(),
            cursor: 4,
            streamId: "s1",
            requiresReset: false,
            hasMore: false,
            turnCount: 1,
            lastTurnId: "t1",
            lastTurnStatus: "completed",
          });
        }
        void params;
        return Promise.resolve({});
      },
    });

    const rendered = renderHook(() =>
      useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
        replayCache: cache,
      }),
    );

    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t1"),
    );
    expect(requests[0]).toBe("thread/resume");

    // Backfill populated the cache for the next open.
    await waitFor(async () => {
      const cached = await cache.load("th");
      expect(cached?.events.length).toBeGreaterThan(0);
    });
  });
});
