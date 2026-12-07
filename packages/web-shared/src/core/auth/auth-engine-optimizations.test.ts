import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, act } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import React from "react";

import { renderWithProviders } from "@/test/harness";
import { webSocketAuthProtocols } from "@/core/auth/websocket";
import { RealtimeClient } from "@/core/realtime/client";
import { subscribeAuthenticatedUpdates } from "@/core/auth/updates";
import { pollOAuth } from "@/components/store/capability-auth-flow";
import {
  extractPreparationEngine,
  hasModelPreparationIssue,
} from "@/components/workspace/messages/model-setup-actions";

const mockGetAuthStatus = vi.fn();
const mockGetMe = vi.fn();
const mockOAuthStatus = vi.fn();

vi.mock("@/core/mcp/api", () => ({
  oauthStatus: (...args: unknown[]) => mockOAuthStatus(...args),
}));

vi.mock("@/core/auth/api", () => ({
  ACCOUNT_FREE_TOKEN: "__account_free__",
  authHeaders: () => ({ Authorization: "Bearer valid-token" }),
  currentActorId: () => "local:alice",
  currentActorScope: () => "local:alice",
  desktopOwnerLogin: vi.fn().mockResolvedValue(null),
  getAuthStatus: (...args: unknown[]) => mockGetAuthStatus(...args),
  getMe: (...args: unknown[]) => mockGetMe(...args),
  getToken: () => "valid-token",
  getUser: () => ({
    user_id: "local:alice",
    actor_id: "local:alice",
    username: "alice",
    is_active: true,
  }),
  login: vi.fn(),
  setupOwnerAccount: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
  refreshToken: vi.fn().mockResolvedValue({ success: true }),
  register: vi.fn(),
  _writeToken: vi.fn(),
  _clearTokens: vi.fn(),
}));

import { AuthProvider, useAuth } from "@/providers/AuthProvider";

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  closed = false;

  constructor(
    public url: string,
    public protocols?: string | string[],
  ) {
    FakeWebSocket.instances.push(this);
  }

  send() {}
  close() {
    this.closed = true;
  }
}

describe("auth and engine connection optimizations", () => {
  const OriginalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    FakeWebSocket.instances = [];
    globalThis.WebSocket = OriginalWebSocket;
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("strips __account_free__ placeholder from WS subprotocols", () => {
    expect(webSocketAuthProtocols("__account_free__")).toBeUndefined();
    expect(webSocketAuthProtocols(null)).toBeUndefined();
    const valid = webSocketAuthProtocols("real-jwt-token");
    expect(valid?.[0]).toBe("bearer.b64");
  });

  it("stops reconnect and emits echo:auth-expired on WS auth close codes and RPC -32001", async () => {
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    const expired = vi.fn();
    window.addEventListener("echo:auth-expired", expired);

    const client = new RealtimeClient({
      url: "ws://localhost/ws",
      onIncomingRequest: async () => null,
      onNotification: () => {},
    });
    client.connect();
    const sock = FakeWebSocket.instances[0]!;
    sock.onopen?.(new Event("open"));

    const reqPromise = client.request("turn/start", {});
    sock.onmessage?.({
      data: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32001, message: "unauthorized" },
      }),
    } as MessageEvent);
    await expect(reqPromise).rejects.toMatchObject({ code: -32001 });
    expect(expired).toHaveBeenCalledTimes(1);

    sock.onclose?.({ code: 4401, reason: "unauthorized" } as CloseEvent);
    expect(expired).toHaveBeenCalledTimes(2);
    expect(FakeWebSocket.instances.length).toBe(1);

    client.close();
    window.removeEventListener("echo:auth-expired", expired);
  });

  it("stops subscribeAuthenticatedUpdates reconnect on 4401 close code", () => {
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    const expired = vi.fn();
    window.addEventListener("echo:auth-expired", expired);

    const stop = subscribeAuthenticatedUpdates(
      {
        path: "/api/ws/updates",
        idField: "thread_id",
        id: "t1",
        readyKind: "ready",
        updateKind: "updated",
      },
      () => {},
    );
    const sock = FakeWebSocket.instances[0]!;
    sock.onclose?.({ code: 4401, reason: "expired" } as CloseEvent);
    expect(expired).toHaveBeenCalledTimes(1);

    stop();
    window.removeEventListener("echo:auth-expired", expired);
  });

  it("aborts pollOAuth cleanly via AbortSignal", async () => {
    mockOAuthStatus.mockResolvedValue({ authorized: false });
    const controller = new AbortController();
    controller.abort();
    const ok = await pollOAuth("srv", 10_000, { signal: controller.signal });
    expect(ok).toBe(false);
    expect(mockOAuthStatus).not.toHaveBeenCalled();
  });

  it("detects CLI engines and connector preparation errors", () => {
    expect(
      extractPreparationEngine([
        {
          id: "m1",
          role: "assistant",
          content: "",
          additional_kwargs: {
            error: {
              info: {
                code: "execution_unavailable",
                engine: "codebuddy",
                reason: "unauthenticated",
              },
            },
          },
        } as never,
      ]),
    ).toBe("codebuddy");
    expect(
      hasModelPreparationIssue([
        {
          id: "m2",
          role: "assistant",
          content: "",
          additional_kwargs: {
            error: {
              info: {
                code: "role_connections_unavailable",
              },
            },
          },
        } as never,
      ]),
    ).toBe(true);
  });

  it("clears optimistic user when getAuthStatus fails and deduplicates burst expire events", async () => {
    mockGetAuthStatus.mockRejectedValue(new Error("backend down"));
    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));
    const queryClient = new QueryClient();

    function StatusReader() {
      const { user, isLoading } = useAuth();
      return React.createElement(
        "div",
        null,
        isLoading ? "loading" : user ? `user:${user.username}` : "no-user",
      );
    }

    renderWithProviders(
      React.createElement(AuthProvider, null, React.createElement(StatusReader)),
      { queryClient },
    );

    expect(await screen.findByText("no-user")).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent("echo:auth-expired"));
      window.dispatchEvent(new CustomEvent("echo:auth-expired"));
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
