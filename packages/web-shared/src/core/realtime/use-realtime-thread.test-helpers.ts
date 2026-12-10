import { act } from "@testing-library/react";

import type { JsonRpcRequest } from "./envelope";

export type IncomingRequestFn = (req: JsonRpcRequest) => Promise<unknown>;

export interface FakeClientHandles {
  emitRequest: (req: JsonRpcRequest) => Promise<unknown>;
  emitOpen: () => void;
  emitClose: (code: number, reason: string) => void;
}

export function makeFakeClientFactory(handles: FakeClientHandles[]) {
  return (deps: {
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
      connect: () => {
        deps.onOpen?.();
      },
      close: () => {},
      // thread/resume resolves empty so the hook settles immediately.
      request: () => Promise.resolve({ thread: { id: "th" }, turns: [] }),
      notify: () => {},
    };
  };
}

export function turn(id: string, status: "inProgress" | "completed") {
  return {
    id,
    threadId: "th",
    status,
    items: [],
    startedAt: "2026-01-01T00:00:00.000Z",
    ...(status === "completed"
      ? { completedAt: "2026-01-01T00:00:05.000Z" }
      : {}),
  };
}

export async function flushPromises() {
  await act(async () => {
    for (let index = 0; index < 8; index += 1) {
      await Promise.resolve();
    }
  });
}
