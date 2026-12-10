import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { collectBoundedEventPages } from "./replay";
import { useRealtimeThread } from "./use-realtime-thread";

describe("collectBoundedEventPages", () => {
  it("resets cleanly when hasMore returns an empty or non-advancing page", async () => {
    const result = await collectBoundedEventPages(
      async (after) =>
        after === 0
          ? {
              events: [
                {
                  event: "item_completed",
                  threadId: "th",
                  sequence: 5,
                },
              ],
              hasMore: true,
            }
          : { events: [], hasMore: true },
      0,
      10,
    );
    expect(result).toEqual({ reset: true });
  });

  it("resets when hasMore exceeds the maximum page safety bound", async () => {
    const result = await collectBoundedEventPages(
      async (after) => ({
        events: [
          {
            event: "item_completed",
            threadId: "th",
            sequence: after + 1,
          },
        ],
        hasMore: true,
      }),
      0,
      3,
    );
    expect(result).toEqual({ reset: true });
  });
});

describe("useRealtimeThread recovery pagination guard", () => {
  it("falls back to snapshot recovery instead of looping on malformed hasMore pages", async () => {
    let emitOpen: (() => void) | undefined;
    let emitClose: ((code: number, reason: string) => void) | undefined;
    let resumeCount = 0;
    let recoveryEventsCalls = 0;

    const factory = (deps: {
      onOpen?: () => void;
      onClose?: (code: number, reason: string) => void;
    }) => {
      emitOpen = deps.onOpen;
      emitClose = deps.onClose;
      return {
        connect: () => deps.onOpen?.(),
        close: () => {},
        notify: () => {},
        request: (method: string, params?: Record<string, unknown>) => {
          if (method === "thread/events") {
            if (params?.mode !== "coalesce") {
              recoveryEventsCalls += 1;
            }
            const after = Number(params?.afterSequence ?? 0);
            if (after >= 4) {
              return Promise.resolve({
                thread: { id: "th" },
                events: [],
                cursor: 4,
                streamId: "stream-old",
                requiresReset: false,
                hasMore: true,
                turnCount: 1,
                lastTurnId: "t-old",
                lastTurnStatus: "completed",
              });
            }
            return Promise.resolve({
              thread: { id: "th" },
              events: [
                {
                  event: "turn_completed",
                  eventId: "e-4",
                  threadId: "th",
                  sequence: 4,
                },
              ],
              cursor: 4,
              streamId: "stream-old",
              requiresReset: false,
              hasMore: true,
              turnCount: 1,
              lastTurnId: "t-old",
              lastTurnStatus: "completed",
            });
          }
          if (method !== "thread/resume") return Promise.resolve({});
          resumeCount += 1;
          return Promise.resolve({
            thread: { id: "th" },
            turns: [
              {
                id: resumeCount === 1 ? "t-old" : "t-recovered",
                threadId: "th",
                status: "completed",
                items: [],
                startedAt: "2026-01-01T00:00:00.000Z",
                completedAt: "2026-01-01T00:00:05.000Z",
              },
            ],
            hasMore: false,
            incremental: false,
            nextEventSequence: 3,
            eventStreamId: "stream-old",
          });
        },
      };
    };

    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory }),
    );
    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-old"),
    );

    act(() => {
      emitClose?.(1006, "network lost");
      emitOpen?.();
    });

    await waitFor(() =>
      expect(rendered.result.current.state.turns[0]?.id).toBe("t-recovered"),
    );
    expect(resumeCount).toBe(2);
    expect(recoveryEventsCalls).toBe(2);
  });
});

describe("useRealtimeThread backwards pagination", () => {
  function turn(id: string) {
    return {
      id,
      threadId: "th",
      status: "completed",
      items: [],
      startedAt: new Date().toISOString(),
    };
  }

  function makePagingFactory() {
    const requests: Array<{ method: string; params: Record<string, unknown> }> =
      [];
    const factory = (deps: { onOpen?: () => void }) => ({
      connect: () => deps.onOpen?.(),
      close: () => {},
      notify: () => {},
      request: (method: string, params: Record<string, unknown>) => {
        requests.push({ method, params });
        if (method !== "thread/resume") return Promise.resolve({});
        if (params.beforeTurnId === "t-8") {
          return Promise.resolve({
            turns: [turn("t-6"), turn("t-7")],
            hasMore: false,
          });
        }
        return Promise.resolve({
          thread: { id: "th" },
          turns: [turn("t-8"), turn("t-9")],
          hasMore: true,
        });
      },
    });
    return { factory, requests };
  }

  it("resumes with a limit and pages older turns in front", async () => {
    const { factory, requests } = makePagingFactory();
    const rendered = renderHook(() =>
      useRealtimeThread({ threadId: "th", clientFactory: factory as never }),
    );

    await waitFor(() =>
      expect(rendered.result.current.state.resumeState).toBe("resumed"),
    );
    expect(rendered.result.current.state.turns.map((t) => t.id)).toEqual([
      "t-8",
      "t-9",
    ]);
    expect(rendered.result.current.state.hasMoreTurns).toBe(true);
    const initialResume = requests.find((r) => r.method === "thread/resume");
    expect(initialResume?.params.limit).toBeGreaterThan(0);

    await act(async () => {
      await rendered.result.current.loadOlderTurns();
    });

    expect(rendered.result.current.state.turns.map((t) => t.id)).toEqual([
      "t-6",
      "t-7",
      "t-8",
      "t-9",
    ]);
    expect(rendered.result.current.state.hasMoreTurns).toBe(false);

    // Exhausted — further calls are no-ops, no extra RPC.
    const callCount = requests.length;
    await act(async () => {
      await rendered.result.current.loadOlderTurns();
    });
    expect(requests.length).toBe(callCount);
  });
});
