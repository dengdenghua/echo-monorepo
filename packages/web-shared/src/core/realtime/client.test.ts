// Tests for the RealtimeClient — request/response correlation, server-
// initiated request handling, outbox buffering during reconnect, and
// reconnect bookkeeping.
//
// We don't drive a real WebSocket. The browser globals stay untouched
// for the rest of the suite; instead we install a FakeWebSocket on
// ``globalThis.WebSocket`` for the duration of each test.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RealtimeClient } from "./client";
import {
  FakeWebSocket,
  installFakeWebSocket,
  makeClient,
  restoreFakeWebSocket,
} from "./client.test-helpers";
import type { Envelope } from "./envelope";

beforeEach(() => {
  installFakeWebSocket();
});

afterEach(() => {
  restoreFakeWebSocket();
});

describe("RealtimeClient", () => {
  it("resolves requests against matching responses keyed by id", async () => {
    const client = makeClient({});
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    const promise = client.request<{ ok: true }>("turn/start", {
      threadId: "t",
    });
    const sent = ws.parseSent(0);
    expect("id" in sent && sent.id).toBe(1);

    ws.receive({ jsonrpc: "2.0", id: 1, result: { ok: true } });
    await expect(promise).resolves.toEqual({ ok: true });
    client.close();
  });

  it("sends supplied auth tokens through websocket subprotocols", async () => {
    const client = new RealtimeClient({
      url: "ws://test/api/realtime",
      authToken: () => "__guest__",
      onIncomingRequest: async () => null,
      onNotification: () => {},
    });

    client.connect();

    expect(FakeWebSocket.lastInstance!.url).toBe("ws://test/api/realtime");
    expect(FakeWebSocket.lastInstance!.protocols).toEqual([
      "bearer.b64",
      "X19ndWVzdF9f",
    ]);
    client.close();
  });

  it("sends real auth tokens through websocket subprotocols", async () => {
    const client = new RealtimeClient({
      url: "ws://test/api/realtime",
      authToken: () => "sk-alice",
      onIncomingRequest: async () => null,
      onNotification: () => {},
    });

    client.connect();

    expect(FakeWebSocket.lastInstance!.url).toBe("ws://test/api/realtime");
    expect(FakeWebSocket.lastInstance!.protocols).toEqual([
      "bearer.b64",
      "c2stYWxpY2U",
    ]);
    client.close();
  });

  it("keeps unusual UTF-8 auth tokens out of the websocket URL", async () => {
    const client = new RealtimeClient({
      url: "ws://test/api/realtime",
      authToken: () => "令牌 with spaces/(test)",
      onIncomingRequest: async () => null,
      onNotification: () => {},
    });

    client.connect();

    expect(FakeWebSocket.lastInstance!.url).toBe("ws://test/api/realtime");
    expect(FakeWebSocket.lastInstance!.url).not.toContain("token=");
    expect(FakeWebSocket.lastInstance!.protocols[0]).toBe("bearer.b64");
    expect(FakeWebSocket.lastInstance!.protocols[1]).toMatch(
      /^[A-Za-z0-9_-]+$/,
    );
    client.close();
  });

  it("rejects requests with the server-supplied error", async () => {
    const client = makeClient({});
    client.connect();
    FakeWebSocket.lastInstance!.open();

    const promise = client.request("thread/archive", { threadId: "missing" });
    FakeWebSocket.lastInstance!.receive({
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32010, message: "unknown thread missing" },
    });
    await expect(promise).rejects.toMatchObject({ code: -32010 });
    client.close();
  });

  it("times out a queued request and removes it before the outbox can flush", async () => {
    vi.useFakeTimers();
    const client = makeClient({});

    const promise = client.request(
      "thread/resume",
      { threadId: "t" },
      { timeoutMs: 15_000 },
    );
    const rejection = expect(promise).rejects.toThrow(
      /thread\/resume timed out after 15000ms/,
    );
    await vi.advanceTimersByTimeAsync(15_000);

    await rejection;
    expect(
      (client as unknown as { pending: Map<unknown, unknown> }).pending.size,
    ).toBe(0);

    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();
    expect(ws.sentRaw).toHaveLength(0);
    client.close();
  });

  it("ignores a response that arrives after its request timed out", async () => {
    vi.useFakeTimers();
    const client = makeClient({});
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    const promise = client.request(
      "thread/events",
      { threadId: "t" },
      { timeoutMs: 15_000 },
    );
    const rejection = expect(promise).rejects.toThrow(
      /thread\/events timed out/,
    );
    expect(ws.sentRaw).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    await rejection;

    expect(() => {
      ws.receive({ jsonrpc: "2.0", id: 1, result: { events: [] } });
    }).not.toThrow();
    expect(
      (client as unknown as { pending: Map<unknown, unknown> }).pending.size,
    ).toBe(0);
    client.close();
  });

  it("does not impose a default timeout on turn/start", async () => {
    vi.useFakeTimers();
    const client = makeClient({});
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    const promise = client.request<{ ok: true }>("turn/start", {
      threadId: "t",
    });
    await vi.advanceTimersByTimeAsync(15_001);
    expect(
      (client as unknown as { pending: Map<unknown, unknown> }).pending.size,
    ).toBe(1);

    ws.receive({ jsonrpc: "2.0", id: 1, result: { ok: true } });
    await expect(promise).resolves.toEqual({ ok: true });
    client.close();
  });

  it("answers server-initiated requests with the handler's resolved value", async () => {
    const onIncomingRequest = vi.fn(async () => ({ action: "accept" }));
    const client = makeClient({ onIncomingRequest });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      id: 99,
      method: "item/commandExecution/requestApproval",
      params: { tool: "ls" },
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(onIncomingRequest).toHaveBeenCalledTimes(1);
    expect(ws.sentRaw.length).toBe(1);
    const reply = ws.parseSent(0);
    expect(reply).toEqual({
      jsonrpc: "2.0",
      id: 99,
      result: { action: "accept" },
    });
    client.close();
  });

  it("translates a thrown handler into a JSON-RPC error response", async () => {
    const onIncomingRequest = vi.fn(async () => {
      throw new Error("user denied");
    });
    const client = makeClient({ onIncomingRequest });
    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    ws.receive({
      jsonrpc: "2.0",
      id: 7,
      method: "item/commandExecution/requestApproval",
      params: {},
    });
    await Promise.resolve();
    await Promise.resolve();

    const reply = ws.parseSent(0) as Extract<Envelope, { error?: unknown }>;
    expect(reply.id).toBe(7);
    expect("error" in reply).toBe(true);
    if ("error" in reply && reply.error) {
      expect(reply.error.message).toBe("user denied");
    }
    client.close();
  });

  it("does not send a late server-request reply on a new socket epoch", async () => {
    vi.useFakeTimers();
    let resolveRequest!: (value: unknown) => void;
    const client = makeClient({
      onIncomingRequest: () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    });
    client.connect();
    const oldSocket = FakeWebSocket.lastInstance!;
    oldSocket.open();
    oldSocket.receive({
      jsonrpc: "2.0",
      id: 73,
      method: "item/commandExecution/requestApproval",
      params: { tool: "slow" },
    });

    oldSocket.serverClose(1006, "network lost");
    await vi.advanceTimersByTimeAsync(10);
    const newSocket = FakeWebSocket.lastInstance!;
    expect(newSocket).not.toBe(oldSocket);
    newSocket.open();

    resolveRequest({ action: "accept" });
    await Promise.resolve();
    await Promise.resolve();

    expect(oldSocket.sentRaw).toHaveLength(0);
    expect(newSocket.sentRaw).toHaveLength(0);
    client.close();
  });

  it("ignores delayed message and close callbacks from an old socket epoch", async () => {
    vi.useFakeTimers();
    const onNotification = vi.fn();
    const onClose = vi.fn();
    const client = makeClient({ onNotification, onClose });
    client.connect();
    const oldSocket = FakeWebSocket.lastInstance!;
    oldSocket.open();

    oldSocket.serverClose(1006, "network lost");
    await vi.advanceTimersByTimeAsync(10);
    const newSocket = FakeWebSocket.lastInstance!;
    newSocket.open();

    // Browsers can still drain callbacks already queued for the dead
    // WebSocket. Neither callback may affect the replacement connection.
    oldSocket.receive({
      jsonrpc: "2.0",
      method: "turn/heartbeat",
      params: { threadId: "t", turnId: "old" },
    });
    oldSocket.serverClose(1006, "late duplicate close");

    expect(onNotification).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    client.notify("client/say", { text: "new epoch" });
    expect(newSocket.sentRaw).toHaveLength(1);
    expect(newSocket.parseSent(0)).toMatchObject({
      method: "client/say",
      params: { text: "new epoch" },
    });
    client.close();
  });

  it("buffers sends when the socket is not yet open and flushes on connect", async () => {
    const client = makeClient({});
    client.notify("client/say", { text: "early" });

    expect(FakeWebSocket.lastInstance).toBeNull();

    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    expect(ws.sentRaw.length).toBe(0);

    ws.open();
    expect(ws.sentRaw.length).toBe(1);
    expect(ws.parseSent(0)).toMatchObject({ method: "client/say" });
    client.close();
  });

  it("rejects and forgets a queued request evicted by outbox backpressure", async () => {
    const client = makeClient({});
    const rejection = vi.fn();
    void client.request("turn/start", { input: "oldest" }).catch(rejection);

    // The request is the oldest of 257 entries and is evicted before a
    // socket exists. Its Promise must not remain pending forever.
    for (let index = 0; index < 256; index += 1) {
      client.notify("client/say", { index });
    }
    await Promise.resolve();

    expect(rejection).toHaveBeenCalledTimes(1);
    expect(rejection.mock.calls[0]![0]).toMatchObject({
      name: "Error",
      message: expect.stringMatching(/backpressure.*outbox capacity/i),
    });
    expect(
      (client as unknown as { pending: Map<unknown, unknown> }).pending.size,
    ).toBe(0);

    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();
    expect(ws.sentRaw).toHaveLength(256);
    expect(
      ws.sentRaw.map((_, index) => ws.parseSent(index)),
    ).not.toContainEqual(expect.objectContaining({ id: 1 }));
    client.close();
  });

  it("drops the oldest queued notification when the outbox is full", () => {
    const client = makeClient({});
    for (let index = 0; index < 257; index += 1) {
      client.notify("client/say", { index });
    }

    client.connect();
    const ws = FakeWebSocket.lastInstance!;
    ws.open();

    expect(ws.sentRaw).toHaveLength(256);
    expect(ws.parseSent(0)).toMatchObject({ params: { index: 1 } });
    expect(ws.parseSent(255)).toMatchObject({ params: { index: 256 } });
    client.close();
  });

  it("fires onOpen only when the socket actually opens, not on connect()", async () => {
    // Regression guard: hooks used to setConnected(true) the moment
    // ``client.connect()`` returned, which is BEFORE the WebSocket
    // handshake completes. Drive the connected flag from onOpen
    // instead so the UI reflects real socket state.
    const onOpen = vi.fn();
    const client = makeClient({ onOpen });
    client.connect();
    expect(onOpen).not.toHaveBeenCalled();
    FakeWebSocket.lastInstance!.open();
    expect(onOpen).toHaveBeenCalledTimes(1);
    // onOpen fires again after a reconnect.
    FakeWebSocket.lastInstance!.serverClose(1006, "abnormal");
    await new Promise((r) => setTimeout(r, 60));
    FakeWebSocket.lastInstance!.open();
    expect(onOpen).toHaveBeenCalledTimes(2);
    client.close();
  });

  it("fails pending requests when the connection closes before a reply", async () => {
    const client = makeClient({});
    client.connect();
    FakeWebSocket.lastInstance!.open();

    const promise = client.request("turn/start", {});
    FakeWebSocket.lastInstance!.serverClose();

    await expect(promise).rejects.toThrow(/websocket closed/);
    client.close();
  });

  it("reconnects after an abnormal close", async () => {
    vi.useFakeTimers();
    const client = makeClient({});
    client.connect();
    const first = FakeWebSocket.lastInstance!;
    first.open();
    expect(FakeWebSocket.instances.length).toBe(1);

    first.serverClose(1006, "remote");
    await vi.advanceTimersByTimeAsync(200);

    expect(FakeWebSocket.instances.length).toBeGreaterThanOrEqual(2);
    const second = FakeWebSocket.lastInstance!;
    expect(second).not.toBe(first);
    client.close();
  });

  it("close() prevents further reconnects", async () => {
    vi.useFakeTimers();
    const client = makeClient({});
    client.connect();
    const first = FakeWebSocket.lastInstance!;
    first.open();

    client.close();
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeWebSocket.instances.length).toBe(1);
  });

  it("rejects new requests after close instead of retaining an unflushable outbox", async () => {
    const client = makeClient({});
    client.connect();
    const socket = FakeWebSocket.lastInstance!;
    socket.open();

    client.close();
    client.notify("client/say", { text: "late" });

    await expect(client.request("thread/resume", {})).rejects.toThrow(
      "client closed",
    );
    expect(socket.sentRaw).toHaveLength(0);
  });

  it("does NOT replay buffered requests after a reconnect (P0-5 outbox invariant)", async () => {
    // Regression guard: a turn/start (or any other request) issued
    // while the socket was closed used to live in the outbox AND
    // the pending map. failPending rejected the Promise on close,
    // but the buffered envelope was still flushed on the next open
    // — so the server saw a duplicate request that no caller was
    // listening for. Disconnect now clears the outbox; callers are
    // expected to re-issue requests after a reconnect.
    vi.useFakeTimers();
    const client = makeClient({});
    client.connect();
    const first = FakeWebSocket.lastInstance!;
    first.open();

    // Issue a request while online — this is normal fast-path.
    const livePromise = client.request("turn/start", { input: "hello" });
    expect(first.sentRaw.length).toBe(1);

    // Server drops the connection mid-flight.
    first.serverClose(1006, "remote");
    // The pending Promise must reject so callers don't hang.
    await expect(livePromise).rejects.toThrow(/closed/);

    // Now reconnect.
    await vi.advanceTimersByTimeAsync(200);
    const second = FakeWebSocket.lastInstance!;
    expect(second).not.toBe(first);
    second.open();

    // The outbox must NOT have replayed the original request.
    // Otherwise the server would start a duplicate turn/start with
    // no client listening for the response.
    expect(second.sentRaw.length).toBe(0);

    client.close();
  });

  it("ignores responses without a matching pending request", async () => {
    const onNotification = vi.fn();
    const client = makeClient({ onNotification });
    client.connect();
    FakeWebSocket.lastInstance!.open();

    expect(() => {
      FakeWebSocket.lastInstance!.receive({
        jsonrpc: "2.0",
        id: 999,
        result: { ok: true },
      });
    }).not.toThrow();
    expect(onNotification).not.toHaveBeenCalled();
    client.close();
  });
});

it("rejects oversized UTF-8 requests immediately without queueing or sending", async () => {
  const client = new RealtimeClient({ url: "ws://localhost/api/realtime" });
  await expect(client.request("turn/start", { text: "中".repeat(22_000) })).rejects.toThrow("文件附件");
  client.connect();
  FakeWebSocket.lastInstance!.open();
  expect(FakeWebSocket.lastInstance!.sentRaw.some((raw) => raw.includes("turn/start"))).toBe(false);
  client.close();
});
