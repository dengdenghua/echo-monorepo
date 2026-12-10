// Tests for RealtimeClient notification dispatch, malformed frame
// handling, and requestAnimationFrame / hidden-tab batching order.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FakeWebSocket,
  installFakeWebSocket,
  makeClient,
  restoreFakeWebSocket,
  setDocumentHidden,
} from "./client.test-helpers";

beforeEach(() => {
  installFakeWebSocket();
});

afterEach(() => {
  restoreFakeWebSocket();
});

describe("RealtimeClient notification batching and framing", () => {
  it("dispatches notifications to onNotification untouched", async () => {
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    FakeWebSocket.lastInstance!.open();

    FakeWebSocket.lastInstance!.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { itemId: "x", delta: "hi" },
    });

    // Delta notifications are batched through requestAnimationFrame to
    // keep React re-renders capped at ~60fps during high-rate streaming.
    // Wait a frame so the buffered notification lands on the callback.
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

    expect(onNotification).toHaveBeenCalledTimes(1);
    expect(onNotification.mock.calls[0]![0].method).toBe(
      "item/agentMessage/delta",
    );
    client.close();
  });

  it("reports malformed websocket frames without throwing or dispatching them", () => {
    const onNotification = vi.fn();
    const onIncomingRequest = vi.fn(async () => null);
    const onError = vi.fn();
    const client = makeClient({
      onNotification,
      onIncomingRequest,
      onError,
    });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    const malformedFrames = [
      "{",
      "null",
      "42",
      "[]",
      "{}",
      JSON.stringify({ jsonrpc: "1.0", method: "turn/heartbeat", params: {} }),
      JSON.stringify({ jsonrpc: "2.0", method: 7, params: {} }),
      JSON.stringify({ jsonrpc: "2.0", method: "turn/heartbeat" }),
      JSON.stringify({
        jsonrpc: "2.0",
        method: "turn/heartbeat",
        params: [],
      }),
      JSON.stringify({ jsonrpc: "2.0", id: 1, error: "not-an-error" }),
    ];

    for (const frame of malformedFrames) {
      expect(() => ws.receive(frame)).not.toThrow();
    }

    expect(onError).toHaveBeenCalledTimes(malformedFrames.length);
    expect(onNotification).not.toHaveBeenCalled();
    expect(onIncomingRequest).not.toHaveBeenCalled();

    // A bad frame must not poison the socket for later valid traffic.
    ws.receive({
      jsonrpc: "2.0",
      method: "turn/heartbeat",
      params: { threadId: "t", turnId: "turn" },
    });
    expect(onNotification).toHaveBeenCalledTimes(1);
    client.close();
  });

  it("contains errors thrown by the malformed-frame observer", () => {
    const client = makeClient({
      onError: () => {
        throw new Error("observer failed");
      },
    });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    expect(() => ws.receive("null")).not.toThrow();
    client.close();
  });

  it("coalesces adjacent deltas for the same streamed item in one frame", async () => {
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "turn", itemId: "a", delta: "hello" },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "turn", itemId: "a", delta: " world" },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "turn", itemId: "b", delta: "other" },
    });

    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

    expect(onNotification).toHaveBeenCalledTimes(2);
    expect(onNotification.mock.calls[0]![0]).toMatchObject({
      method: "item/agentMessage/delta",
      params: { itemId: "a", delta: "hello world" },
    });
    expect(onNotification.mock.calls[1]![0]).toMatchObject({
      method: "item/agentMessage/delta",
      params: { itemId: "b", delta: "other" },
    });
    client.close();
  });

  it("preserves every durable event id so replay can dedupe adjacent deltas", async () => {
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: {
        threadId: "t",
        turnId: "turn",
        itemId: "a",
        delta: "hello",
        eventId: "e1",
      },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: {
        threadId: "t",
        turnId: "turn",
        itemId: "a",
        delta: " world",
        eventId: "e2",
      },
    });

    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

    // If these collapsed into one callback, only e1 would enter the hook's
    // live-id ledger. A later durable replay of e2 would then append
    // " world" a second time.
    expect(onNotification).toHaveBeenCalledTimes(2);
    expect(onNotification.mock.calls.map(([note]) => note.params)).toEqual([
      expect.objectContaining({ eventId: "e1", delta: "hello" }),
      expect.objectContaining({ eventId: "e2", delta: " world" }),
    ]);
    client.close();
  });

  it("delivers a durable frame through one optional batch callback", async () => {
    const onNotification = vi.fn();
    const onNotificationBatch = vi.fn();
    const client = makeClient({ onNotification, onNotificationBatch });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    for (const [eventId, delta] of [
      ["e1", "a"],
      ["e2", "b"],
    ]) {
      ws.receive({
        jsonrpc: "2.0",
        method: "item/agentMessage/delta",
        params: {
          threadId: "t",
          turnId: "turn",
          itemId: "a",
          eventId,
          delta,
        },
      });
    }

    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

    expect(onNotification).not.toHaveBeenCalled();
    expect(onNotificationBatch).toHaveBeenCalledTimes(1);
    expect(onNotificationBatch.mock.calls[0]![0]).toEqual([
      expect.objectContaining({
        params: expect.objectContaining({ eventId: "e1" }),
      }),
      expect.objectContaining({
        params: expect.objectContaining({ eventId: "e2" }),
      }),
    ]);
    client.close();
  });

  it("preserves item/started → deltas → item/completed order in one frame", async () => {
    // Regression guard: ``item/started`` and ``item/completed`` used to
    // bypass the RAF buffer entirely while deltas waited for the next
    // frame. That meant ``completed`` raced ahead of the deltas, the
    // reducer's status guard then dropped the deltas as stale, and the
    // user saw an empty bubble. Now all three ride the same buffer
    // and flush in arrival order on the next animation frame.
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/started",
      params: {
        threadId: "t",
        turnId: "turn",
        item: { id: "x", type: "agentMessage", text: "", status: "inProgress" },
      },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "turn", itemId: "x", delta: "hello" },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "turn", itemId: "x", delta: " world" },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/completed",
      params: {
        threadId: "t",
        turnId: "turn",
        item: {
          id: "x",
          type: "agentMessage",
          text: "hello world",
          status: "completed",
        },
      },
    });

    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

    // Two adjacent same-item deltas coalesce; started + completed
    // ride alongside without merging. Total 3 callbacks.
    expect(onNotification).toHaveBeenCalledTimes(3);
    const methods = onNotification.mock.calls.map((c) => c[0].method);
    expect(methods).toEqual([
      "item/started",
      "item/agentMessage/delta",
      "item/completed",
    ]);
    client.close();
  });

  it("flushes batched events via setTimeout, in order, while the tab is hidden", async () => {
    // Regression guard: with the buffer pinned to requestAnimationFrame
    // only, a hidden tab never flushed — the buffer grew without bound
    // and immediately-dispatched methods (turn/interrupted) overtook
    // the buffered item/started, so the reducer marked the turn
    // interrupted before the item existed and the late-flushed item
    // spun forever. Hidden tabs must fall back to a macrotask.
    const rafSpy = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation(() => 0);
    setDocumentHidden(true);
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/started",
      params: {
        threadId: "t",
        turnId: "turn",
        item: { id: "x", type: "agentMessage", text: "", status: "inProgress" },
      },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "turn", itemId: "x", delta: "hi" },
    });
    // Buffered, not dispatched synchronously.
    expect(onNotification).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(rafSpy).not.toHaveBeenCalled();
    expect(onNotification.mock.calls.map((c) => c[0].method)).toEqual([
      "item/started",
      "item/agentMessage/delta",
    ]);
    client.close();
  });

  it("flushes the buffer synchronously the moment the tab goes hidden", () => {
    // The rAF scheduled while the tab was visible will never fire once
    // it is hidden. Mock rAF to never invoke its callback so only the
    // visibilitychange path can deliver the buffered events.
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(() => 0);
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/started",
      params: {
        threadId: "t",
        turnId: "turn",
        item: { id: "x", type: "agentMessage", text: "", status: "inProgress" },
      },
    });
    expect(onNotification).not.toHaveBeenCalled();

    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));

    // Synchronous flush: the buffered item/started must land before any
    // immediately-dispatched method that follows (turn/interrupted).
    expect(onNotification).toHaveBeenCalledTimes(1);
    ws.receive({
      jsonrpc: "2.0",
      method: "turn/interrupted",
      params: { threadId: "t", turnId: "turn" },
    });
    expect(onNotification.mock.calls.map((c) => c[0].method)).toEqual([
      "item/started",
      "turn/interrupted",
    ]);

    const removeSpy = vi.spyOn(document, "removeEventListener");
    client.close();
    expect(removeSpy).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function),
    );
  });

  it("keeps item/fileChange/hunkDelta ordered behind item/started without merging", async () => {
    // hunkDelta used to bypass the buffer: in the same frame it raced
    // ahead of the still-buffered item/started and the reducer dropped
    // it (unknown item). It must ride the buffer for ordering, but the
    // structured hunk payloads must never coalesce like text deltas.
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/started",
      params: {
        threadId: "t",
        turnId: "turn",
        item: { id: "fc", type: "fileChange", status: "inProgress" },
      },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/fileChange/hunkDelta",
      params: {
        threadId: "t",
        turnId: "turn",
        itemId: "fc",
        path: "a.ts",
        op: "update",
        hunk: { header: "@@ -1 +1 @@" },
      },
    });
    ws.receive({
      jsonrpc: "2.0",
      method: "item/fileChange/hunkDelta",
      params: {
        threadId: "t",
        turnId: "turn",
        itemId: "fc",
        path: "a.ts",
        op: "update",
        hunk: { header: "@@ -5 +5 @@" },
      },
    });

    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

    expect(onNotification).toHaveBeenCalledTimes(3);
    expect(onNotification.mock.calls.map((c) => c[0].method)).toEqual([
      "item/started",
      "item/fileChange/hunkDelta",
      "item/fileChange/hunkDelta",
    ]);
    // Each hunk arrives intact — no text-delta-style merge.
    expect(onNotification.mock.calls[1]![0].params.hunk.header).toBe(
      "@@ -1 +1 @@",
    );
    expect(onNotification.mock.calls[2]![0].params.hunk.header).toBe(
      "@@ -5 +5 @@",
    );
    client.close();
  });

  it("flushes buffered items before a non-batched method in the same frame", () => {
    // Ordering invariant: within the buffering window (one frame in the
    // foreground) an immediately-dispatched method (turn/interrupted,
    // turn/completed, error, workbench/snapshot) used to overtake the
    // still-buffered item/started — the reducer marked the turn done
    // before the item existed and the late-flushed item spun forever.
    // The dispatch path must now flush the buffer synchronously before
    // delivering any non-batched notification, so the reducer sees
    // strict WebSocket arrival order. Mock rAF to never fire so only
    // the synchronous flush can deliver the buffered event.
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(() => 0);
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/started",
      params: {
        threadId: "t",
        turnId: "turn",
        item: { id: "x", type: "agentMessage", text: "", status: "inProgress" },
      },
    });
    expect(onNotification).not.toHaveBeenCalled();

    ws.receive({
      jsonrpc: "2.0",
      method: "turn/interrupted",
      params: { threadId: "t", turnId: "turn" },
    });

    expect(onNotification.mock.calls.map((c) => c[0].method)).toEqual([
      "item/started",
      "turn/interrupted",
    ]);
    client.close();
  });

  it("does not re-dispatch from the scheduled rAF after a synchronous flush", () => {
    // The synchronous flush triggered by a non-batched method races the
    // rAF callback that was scheduled when the batched event arrived.
    // flushDeltaBuffer clears deltaFlushPending and drains the buffer,
    // so the late rAF callback must see an empty buffer and return
    // without duplicating anything.
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      method: "item/started",
      params: {
        threadId: "t",
        turnId: "turn",
        item: { id: "x", type: "agentMessage", text: "", status: "inProgress" },
      },
    });
    expect(rafCallbacks.length).toBe(1);

    // Non-batched method forces the synchronous flush.
    ws.receive({
      jsonrpc: "2.0",
      method: "turn/interrupted",
      params: { threadId: "t", turnId: "turn" },
    });
    expect(onNotification).toHaveBeenCalledTimes(2);

    // Now the previously scheduled rAF fires — it must be a no-op.
    for (const cb of rafCallbacks.splice(0)) cb(0);
    expect(onNotification).toHaveBeenCalledTimes(2);
    expect(onNotification.mock.calls.map((c) => c[0].method)).toEqual([
      "item/started",
      "turn/interrupted",
    ]);
    client.close();
  });
});
