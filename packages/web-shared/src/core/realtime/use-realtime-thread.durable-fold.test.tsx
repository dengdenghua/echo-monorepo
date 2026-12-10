// Durable frame folding, snapshot fallback, and turn/start delivery
// anchoring tests for useRealtimeThread.

import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useRealtimeThread } from "./use-realtime-thread";
import {
  type FakeClientHandles,
  type IncomingRequestFn,
  turn,
} from "./use-realtime-thread.test-helpers";

describe("useRealtimeThread reconnect reconciliation", () => {
  it("folds one durable frame once while preserving ids and lifecycle order", async () => {
    const handles: FakeClientHandles[] = [];
    let emitBatch:
      | ((
          notes: Array<{ method: string; params: Record<string, unknown> }>,
        ) => void)
      | undefined;
    let incrementalEventCalls = 0;
    const startedItem = {
      id: "i-batched",
      type: "agentMessage",
      status: "inProgress",
      createdAt: "2026-01-01T00:00:00.000Z",
      text: "",
    };
    const completedItem = {
      ...startedItem,
      status: "completed",
      text: "ab",
    };
    const durableEvents = [
      {
        sequence: 11,
        event: "item_started",
        eventId: "e-start",
        threadId: "th",
        turnId: "t-live",
        ts: "2026-01-01T00:00:00.000Z",
        payload: { item: startedItem },
      },
      {
        sequence: 12,
        event: "item_delta",
        eventId: "e1",
        threadId: "th",
        turnId: "t-live",
        ts: "2026-01-01T00:00:01.000Z",
        payload: { itemId: "i-batched", kind: "agentMessage", delta: "a" },
      },
      {
        sequence: 13,
        event: "item_delta",
        eventId: "e2",
        threadId: "th",
        turnId: "t-live",
        ts: "2026-01-01T00:00:02.000Z",
        payload: { itemId: "i-batched", kind: "agentMessage", delta: "b" },
      },
      {
        sequence: 14,
        event: "item_completed",
        eventId: "e-complete",
        threadId: "th",
        turnId: "t-live",
        ts: "2026-01-01T00:00:03.000Z",
        payload: { item: completedItem },
      },
    ];
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotificationBatch?: (
        notes: Array<{ method: string; params: Record<string, unknown> }>,
      ) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      emitBatch = deps.onNotificationBatch;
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
            if (params?.afterSequence === 10 && params?.mode === undefined) {
              incrementalEventCalls += 1;
            }
            return Promise.resolve({
              thread: { id: "th" },
              events: durableEvents,
              cursor: 14,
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
            turns: [turn("t-live", "inProgress")],
            hasMore: false,
            incremental: false,
            nextEventSequence: 10,
            eventStreamId: "stream-a",
          });
        },
      };
    };

    let renderCount = 0;
    const rendered = renderHook(() => {
      renderCount += 1;
      return useRealtimeThread({
        threadId: "th",
        clientFactory: factory as never,
      });
    });
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );

    const rendersBeforeFrame = renderCount;
    act(() => {
      emitBatch?.([
        {
          method: "item/started",
          params: {
            threadId: "th",
            turnId: "t-live",
            eventId: "e-start",
            item: startedItem,
          },
        },
        {
          method: "item/agentMessage/delta",
          params: {
            threadId: "th",
            turnId: "t-live",
            itemId: "i-batched",
            eventId: "e1",
            delta: "a",
          },
        },
        // Same-id duplicate in the same transport frame must be rejected
        // before accepted deltas are merged for the reducer.
        {
          method: "item/agentMessage/delta",
          params: {
            threadId: "th",
            turnId: "t-live",
            itemId: "i-batched",
            eventId: "e1",
            delta: "a",
          },
        },
        {
          method: "item/agentMessage/delta",
          params: {
            threadId: "th",
            turnId: "t-live",
            itemId: "i-batched",
            eventId: "e2",
            delta: "b",
          },
        },
        {
          method: "item/completed",
          params: {
            threadId: "th",
            turnId: "t-live",
            eventId: "e-complete",
            item: completedItem,
          },
        },
      ]);
    });

    expect(renderCount - rendersBeforeFrame).toBe(1);
    expect(rendered.result.current.state.turns[0]?.items[0]).toMatchObject({
      id: "i-batched",
      status: "completed",
      text: "ab",
    });

    // A later authoritative slice overlaps every live event. Since all ids
    // were recorded before the frame was folded, none is appended again.
    act(() => {
      handles[0]!.emitClose(1006, "network lost");
      handles[0]!.emitOpen();
    });
    await waitFor(() => expect(incrementalEventCalls).toBe(1));
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );
    expect(rendered.result.current.state.turns[0]?.items[0]).toMatchObject({
      id: "i-batched",
      status: "completed",
      text: "ab",
    });
  });

  it("isolates a bad batched event and lets durable replay repair its id", async () => {
    const handles: FakeClientHandles[] = [];
    let emitBatch:
      | ((
          notes: Array<{ method: string; params: Record<string, unknown> }>,
        ) => void)
      | undefined;
    let incrementalEventCalls = 0;
    const validLiveItem = {
      id: "i-live-good",
      type: "agentMessage",
      status: "inProgress",
      createdAt: "2026-01-01T00:00:01.000Z",
      text: "",
    };
    const repairedItem = {
      id: "i-durable-repair",
      type: "agentMessage",
      status: "inProgress",
      createdAt: "2026-01-01T00:00:02.000Z",
      text: "",
    };
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotificationBatch?: (
        notes: Array<{ method: string; params: Record<string, unknown> }>,
      ) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      emitBatch = deps.onNotificationBatch;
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
            if (params?.afterSequence === 10 && params?.mode === undefined) {
              incrementalEventCalls += 1;
              return Promise.resolve({
                thread: { id: "th" },
                events: [
                  {
                    sequence: 11,
                    event: "item_started",
                    eventId: "e-needs-repair-start",
                    threadId: "th",
                    turnId: "t-live",
                    ts: "2026-01-01T00:00:02.000Z",
                    payload: { item: repairedItem },
                  },
                  {
                    sequence: 12,
                    event: "item_delta",
                    eventId: "e-needs-repair-delta",
                    threadId: "th",
                    turnId: "t-live",
                    ts: "2026-01-01T00:00:03.000Z",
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
                lastTurnId: "t-live",
                lastTurnStatus: "inProgress",
              });
            }
            // Initial cache backfill is unrelated to the reconnect repair.
            return Promise.resolve({
              thread: { id: "th" },
              events: [],
              cursor: 10,
              streamId: "stream-a",
              requiresReset: false,
              hasMore: false,
            });
          }
          if (method !== "thread/resume") return Promise.resolve({});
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
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );

    act(() => {
      emitBatch?.([
        {
          method: "item/started",
          params: {
            threadId: "th",
            turnId: "t-live",
            eventId: "e-needs-repair-start",
            // Valid JSON-RPC envelope, malformed reducer payload.
            item: null,
          },
        },
        {
          method: "item/agentMessage/delta",
          params: {
            threadId: "th",
            turnId: "t-live",
            itemId: repairedItem.id,
            eventId: "e-needs-repair-delta",
            delta: "repaired",
          },
        },
        {
          method: "item/started",
          params: {
            threadId: "th",
            turnId: "t-live",
            eventId: "e-live-good",
            item: validLiveItem,
          },
        },
      ]);
    });

    // The bad first event must not abort the rest of its transport frame.
    expect(rendered.result.current.state.turns[0]?.items).toEqual([
      validLiveItem,
    ]);

    act(() => {
      handles[0]!.emitClose(1006, "network lost");
      handles[0]!.emitOpen();
    });
    await waitFor(() => expect(incrementalEventCalls).toBe(1));
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.items).toEqual([
        validLiveItem,
        { ...repairedItem, text: "repaired" },
      ]),
    );
  });

  it("falls back to a snapshot resume when the event fold diverges", async () => {
    const handles: FakeClientHandles[] = [];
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
        request: (method: string) => {
          if (method === "thread/events") {
            // Authoritative tail disagrees with the folded state — the
            // client must distrust the event path entirely.
            return Promise.resolve({
              thread: { id: "th" },
              events: [],
              cursor: 5,
              streamId: "stream-a",
              requiresReset: false,
              hasMore: false,
              turnCount: 7,
              lastTurnId: "t-elsewhere",
              lastTurnStatus: "completed",
            });
          }
          if (method !== "thread/resume") return Promise.resolve({});
          resumeCount += 1;
          return Promise.resolve(
            resumeCount === 1
              ? {
                  thread: { id: "th" },
                  turns: [turn("t-x", "completed")],
                  hasMore: false,
                  incremental: false,
                  nextEventSequence: 5,
                  eventStreamId: "stream-a",
                }
              : {
                  thread: { id: "th" },
                  turns: [turn("t-fixed", "completed")],
                  hasMore: false,
                  incremental: false,
                  nextEventSequence: 42,
                  eventStreamId: "stream-a",
                },
          );
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-x"),
    );

    act(() => {
      handles[0]!.emitClose(1006, "network lost");
      handles[0]!.emitOpen();
    });

    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-fixed"),
    );
    expect(resumeCount).toBe(2);
  });

  it("resumes on first socket open after the startup resume request failed", async () => {
    const handles: FakeClientHandles[] = [];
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
        connect: () => {},
        close: () => {},
        notify: () => {},
        request: (method: string) => {
          if (method !== "thread/resume") return Promise.resolve({});
          resumeCount += 1;
          if (resumeCount === 1) {
            return Promise.reject(new Error("backend not ready"));
          }
          return Promise.resolve({
            thread: { id: "th" },
            turns: [turn("t-ready", "completed")],
            hasMore: false,
          });
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );

    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("needsResume"),
    );
    expect(resumeCount).toBe(1);

    act(() => {
      handles[0]!.emitOpen();
    });

    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-ready"),
    );
    expect(rendered.result.current.state.resumeState).toBe("resumed");
    expect(resumeCount).toBe(2);
  });
});

describe("useRealtimeThread turn/start delivery anchoring", () => {
  // The server holds the turn/start response until the turn completes,
  // so a mid-turn socket drop rejects the pending request. Once the
  // turn/started notification was observed the send is known-delivered
  // and startTurn must not surface the transport rejection.

  interface DeliveryHandles {
    emitNotification: (n: {
      method: string;
      params: Record<string, unknown>;
    }) => void;
    rejectTurnStart: (err: Error) => void;
    requests: Array<{ method: string; params: Record<string, unknown> }>;
  }

  function setupDelivery() {
    const handles: Partial<DeliveryHandles> = { requests: [] };
    const factory = (deps: {
      onIncomingRequest: IncomingRequestFn;
      onNotification: (n: {
        method: string;
        params: Record<string, unknown>;
      }) => void;
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      handles.emitNotification = (n) => deps.onNotification(n);
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string, params: Record<string, unknown>) => {
          handles.requests?.push({ method, params });
          if (method === "turn/start") {
            return new Promise((_resolve, reject) => {
              handles.rejectTurnStart = reject;
            });
          }
          return Promise.resolve({ thread: { id: "th" }, turns: [] });
        },
      };
    };
    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );
    return { rendered, handles: handles as DeliveryHandles };
  }

  function watchSettlement(promise: Promise<void>) {
    const outcome: { value: "resolved" | "rejected" | null } = { value: null };
    promise.then(
      () => {
        outcome.value = "resolved";
      },
      () => {
        outcome.value = "rejected";
      },
    );
    return outcome;
  }

  it.each(["auto", "echo", "codex"] as const)(
    "forwards the client item id and %s engine choice in turn/start",
    async (executionEngine) => {
      const { rendered, handles } = setupDelivery();
      await waitFor(() =>
        expect(rendered.result.current.state.resumeState).toBe("resumed"),
      );

      let outcome!: ReturnType<typeof watchSettlement>;
      act(() => {
        outcome = watchSettlement(
          rendered.result.current.startTurn({
            input: "hello",
            clientItemId: "itm_user_client_stable",
            executionEngine,
            metadata: { context: { mode: "team" } },
          }),
        );
      });

      const request = handles.requests.find(
        (entry) => entry.method === "turn/start",
      );
      expect(request?.params).toMatchObject({
        threadId: "th",
        userItemId: "itm_user_client_stable",
        executionEngine,
        input: [
          {
            type: "text",
            text: "hello",
            metadata: { context: { mode: "team" } },
          },
        ],
      });
      const input = request?.params.input as
        | Array<{ metadata?: Record<string, unknown> }>
        | undefined;
      expect(input?.[0]?.metadata).not.toHaveProperty("client_message_id");

      act(() => {
        handles.emitNotification({
          method: "turn/started",
          params: {
            threadId: "th",
            turn: {
              id: "t-live",
              threadId: "th",
              status: "inProgress",
              items: [{ type: "userMessage", id: "itm_user_client_stable", text: "hello" }],
              startedAt: "2026-01-01T00:00:00.000Z",
              completedAt: null,
              error: null,
            },
          },
        });
        handles.rejectTurnStart(new Error("test cleanup"));
      });
      await waitFor(() => expect(outcome.value).toBe("resolved"));
    },
  );

  it("resolves startTurn when its user-item receipt arrived before socket rejection", async () => {
    const { rendered, handles } = setupDelivery();
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );

    let outcome!: ReturnType<typeof watchSettlement>;
    act(() => {
      outcome = watchSettlement(
        rendered.result.current.startTurn({ input: "hello", clientItemId: "itm_user_started" }),
      );
    });

    act(() => {
      handles.emitNotification({
        method: "turn/started",
        params: {
          threadId: "th",
          turn: {
            id: "t-live",
            threadId: "th",
            status: "inProgress",
            items: [{ type: "userMessage", id: "itm_user_started", text: "hello" }],
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
            error: null,
          },
        },
      });
    });
    act(() => {
      handles.rejectTurnStart(new Error("websocket closed (1006 no reason)"));
    });

    await waitFor(() => expect(outcome.value).toBe("resolved"));
  });

  it("treats a matching durable user item as delivered when turn/started was missed", async () => {
    const { rendered, handles } = setupDelivery();
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );

    let outcome!: ReturnType<typeof watchSettlement>;
    act(() => {
      outcome = watchSettlement(
        rendered.result.current.startTurn({
          input: "hello",
          clientItemId: "itm_user_durable",
        }),
      );
    });

    act(() => {
      handles.emitNotification({
        method: "item/started",
        params: {
          threadId: "th",
          turnId: "t-live",
          item: {
            id: "itm_user_durable",
            type: "userMessage",
            status: "completed",
            content: [{ type: "inputText", text: "hello" }],
          },
        },
      });
      handles.rejectTurnStart(new Error("websocket closed (1006 no reason)"));
    });

    await waitFor(() => expect(outcome.value).toBe("resolved"));
  });

  it("rejects startTurn when the socket drops before turn/started", async () => {
    const { rendered, handles } = setupDelivery();
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );

    let outcome!: ReturnType<typeof watchSettlement>;
    act(() => {
      outcome = watchSettlement(
        rendered.result.current.startTurn({ input: "hello" }),
      );
    });
    act(() => {
      handles.rejectTurnStart(new Error("websocket closed (1006 no reason)"));
    });

    await waitFor(() => expect(outcome.value).toBe("rejected"));
  });

  it("ignores turn/started from other threads when anchoring delivery", async () => {
    const { rendered, handles } = setupDelivery();
    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );

    let outcome!: ReturnType<typeof watchSettlement>;
    act(() => {
      outcome = watchSettlement(
        rendered.result.current.startTurn({ input: "hello" }),
      );
    });

    act(() => {
      handles.emitNotification({
        method: "turn/started",
        params: {
          threadId: "other-thread",
          turn: {
            id: "t-foreign",
            threadId: "other-thread",
            status: "inProgress",
            items: [],
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
            error: null,
          },
        },
      });
    });
    act(() => {
      handles.rejectTurnStart(new Error("websocket closed (1006 no reason)"));
    });

    await waitFor(() => expect(outcome.value).toBe("rejected"));
  });
});
