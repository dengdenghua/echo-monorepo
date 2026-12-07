import { afterEach, describe, expect, it, vi } from "vitest";

import { RealtimeClient, toWebSocketURL } from "./client";

describe("toWebSocketURL", () => {
  function withWindowLocation(
    location: { protocol: string; host: string } | undefined,
    assertion: () => void,
  ) {
    try {
      vi.stubGlobal("window", location ? { location } : undefined);
      assertion();
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("uses the current browser origin for same-origin backend URLs", () => {
    withWindowLocation({ protocol: "http:", host: "localhost:3000" }, () => {
      expect(toWebSocketURL("", "/api/realtime")).toBe(
        "ws://localhost:3000/api/realtime",
      );
    });
  });

  it("keeps the active loopback host instead of forcing localhost", () => {
    withWindowLocation({ protocol: "http:", host: "127.0.0.1:3000" }, () => {
      expect(toWebSocketURL("", "/api/realtime")).toBe(
        "ws://127.0.0.1:3000/api/realtime",
      );
    });
  });

  it("converts explicit backend origins to websocket origins", () => {
    expect(toWebSocketURL("http://127.0.0.1:8100", "/api/realtime")).toBe(
      "ws://127.0.0.1:8100/api/realtime",
    );
    expect(toWebSocketURL("https://example.com/base", "/api/realtime")).toBe(
      "wss://example.com/base/api/realtime",
    );
  });

  it("returns a relative path outside the browser when no base URL is known", () => {
    withWindowLocation(undefined, () => {
      expect(toWebSocketURL("", "/api/realtime")).toBe("/api/realtime");
    });
  });

  describe("leading-edge microtask flush", () => {
    const origWs = (globalThis as { WebSocket?: unknown }).WebSocket;

    afterEach(() => {
      vi.restoreAllMocks();
      if (origWs === undefined) {
        delete (globalThis as { WebSocket?: unknown }).WebSocket;
      } else {
        (globalThis as { WebSocket?: unknown }).WebSocket = origWs;
      }
    });

    it("flushes first idle delta on microtask before requestAnimationFrame", async () => {
      class StubWS {
        static OPEN = 1;
        static last: StubWS | null = null;
        readyState = 1;
        onopen: ((ev: Event) => void) | null = null;
        onmessage: ((ev: MessageEvent) => void) | null = null;
        onclose: ((ev: CloseEvent) => void) | null = null;
        onerror: ((ev: Event) => void) | null = null;
        constructor() {
          StubWS.last = this;
        }
        send() {}
        close() {}
      }
      (globalThis as unknown as { WebSocket: typeof StubWS }).WebSocket = StubWS;
      const rafSpy = vi
        .spyOn(globalThis, "requestAnimationFrame")
        .mockImplementation(() => 0);
      const onNotification = vi.fn();
      const client = new RealtimeClient({
        url: "ws://test/api/realtime",
        onIncomingRequest: async () => null,
        onNotification,
      });
      client.connect();
      const ws = StubWS.last!;
      ws.onopen?.({} as Event);

      ws.onmessage?.({
        data: JSON.stringify({
          jsonrpc: "2.0",
          method: "item/agentMessage/delta",
          params: { threadId: "t", turnId: "turn", itemId: "a", delta: "first" },
        }),
      } as MessageEvent);
      expect(onNotification).not.toHaveBeenCalled();

      await Promise.resolve();
      expect(rafSpy).not.toHaveBeenCalled();
      expect(onNotification).toHaveBeenCalledTimes(1);

      ws.onmessage?.({
        data: JSON.stringify({
          jsonrpc: "2.0",
          method: "item/agentMessage/delta",
          params: { threadId: "t", turnId: "turn", itemId: "a", delta: "second" },
        }),
      } as MessageEvent);
      expect(rafSpy).toHaveBeenCalledTimes(1);
      client.close();
    });
  });
});
