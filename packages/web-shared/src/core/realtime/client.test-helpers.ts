// Shared WebSocket test double and client factory for RealtimeClient tests.

import { vi } from "vitest";

import { RealtimeClient } from "./client";
import type { Envelope } from "./envelope";

export class FakeWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSED = 3;
  static lastInstance: FakeWebSocket | null = null;
  static instances: FakeWebSocket[] = [];

  url: string;
  protocols: string[];
  readyState: number = FakeWebSocket.CONNECTING;
  sentRaw: string[] = [];

  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  constructor(url: string, protocols: string[] = []) {
    this.url = url;
    this.protocols = protocols;
    FakeWebSocket.lastInstance = this;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sentRaw.push(data);
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code: 1000, reason: "" }));
  }

  // Test-only helpers.
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }
  receive(payload: object | string): void {
    const text =
      typeof payload === "string" ? payload : JSON.stringify(payload);
    this.onmessage?.(new MessageEvent("message", { data: text }));
  }
  serverClose(code = 1006, reason = "abnormal"): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }
  parseSent(idx: number): Envelope {
    const parsed: unknown = JSON.parse(this.sentRaw[idx]!);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "jsonrpc" in parsed &&
      parsed.jsonrpc === "2.0"
    ) {
      const id =
        "id" in parsed &&
        (typeof parsed.id === "number" || typeof parsed.id === "string")
          ? parsed.id
          : undefined;
      if ("method" in parsed && typeof parsed.method === "string") {
        const params: Record<string, unknown> = {};
        if (
          "params" in parsed &&
          typeof parsed.params === "object" &&
          parsed.params !== null &&
          !Array.isArray(parsed.params)
        ) {
          Object.assign(params, parsed.params);
        }
        return id !== undefined
          ? { jsonrpc: "2.0", id, method: parsed.method, params }
          : { jsonrpc: "2.0", method: parsed.method, params };
      }
      if (id !== undefined) {
        const errorObj =
          "error" in parsed &&
          typeof parsed.error === "object" &&
          parsed.error !== null &&
          "code" in parsed.error &&
          typeof parsed.error.code === "number" &&
          "message" in parsed.error &&
          typeof parsed.error.message === "string"
            ? {
                code: parsed.error.code,
                message: parsed.error.message,
                ...("data" in parsed.error ? { data: parsed.error.data } : {}),
              }
            : undefined;
        return {
          jsonrpc: "2.0",
          id,
          ...("result" in parsed ? { result: parsed.result } : {}),
          ...(errorObj !== undefined ? { error: errorObj } : {}),
        };
      }
    }
    throw new Error(`Invalid sent envelope: ${this.sentRaw[idx]}`);
  }
}

const ORIG_WS: unknown = Reflect.get(globalThis, "WebSocket");

export function installFakeWebSocket(): void {
  FakeWebSocket.lastInstance = null;
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    writable: true,
    value: FakeWebSocket,
  });
}

export function restoreFakeWebSocket(): void {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Drop any per-test own-property override so the jsdom prototype
  // getter (always false) is back in charge.
  Reflect.deleteProperty(document, "hidden");
  if (ORIG_WS === undefined) {
    Reflect.deleteProperty(globalThis, "WebSocket");
  } else {
    Object.defineProperty(globalThis, "WebSocket", {
      configurable: true,
      writable: true,
      value: ORIG_WS,
    });
  }
}

// jsdom's ``document.hidden`` is a prototype getter; shadow it with a
// configurable own property so tests can simulate a backgrounded tab.
export function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
}

export function makeClient(opts: {
  onIncomingRequest?: (req: any) => Promise<unknown>;
  onNotification?: (n: any) => void;
  onNotificationBatch?: (notes: any[]) => void;
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (error: Event | Error) => void;
}) {
  return new RealtimeClient({
    url: "ws://test/api/realtime",
    onIncomingRequest: opts.onIncomingRequest ?? (async () => null),
    onNotification: opts.onNotification ?? (() => {}),
    onNotificationBatch: opts.onNotificationBatch,
    onOpen: opts.onOpen,
    onClose: opts.onClose,
    onError: opts.onError,
    initialBackoffMs: 10,
    maxBackoffMs: 50,
  });
}
