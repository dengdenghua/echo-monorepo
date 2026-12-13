import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  useAssistantDuties,
  useAssistantPrivacy,
  useAssistantPulse,
  useGenerateAssistantPulse,
} from "./control";
import { assistantActivityRoute } from "./activity";

const state = vi.hoisted(() => ({
  actor: "first",
  host: "host-a",
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/providers/AuthProvider", () => ({
  useOptionalAuth: () => ({
    authStatus: { enabled: true },
    isAuthenticated: Boolean(state.actor),
    user: state.actor ? { provider: "local", actor_id: state.actor } : null,
  }),
}));
vi.mock("@/core/config", () => ({ getBackendBaseURL: () => state.host }));
vi.mock("@/core/api/request", () => ({
  untypedApi: { get: state.get, post: state.post },
}));

describe("assistant account isolation", () => {
  it("isolates drafts, memory and summaries across host, account and logout", async () => {
    const client = new QueryClient();
    state.actor = "first";
    state.host = "host-a";
    state.get.mockImplementation(() =>
      Promise.resolve({ schema: state.host + state.actor }),
    );
    const view = renderHook(
      () =>
        [
          useAssistantPulse(true),
          useAssistantDuties(true),
          useAssistantPrivacy(true),
        ].map((q) => q.data?.schema),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await waitFor(() =>
      expect(view.result.current).toEqual(Array(3).fill("host-afirst")),
    );
    state.actor = "second";
    view.rerender();
    expect(view.result.current).toEqual(Array(3).fill(undefined));
    await waitFor(() =>
      expect(view.result.current).toEqual(Array(3).fill("host-asecond")),
    );
    state.host = "host-b";
    view.rerender();
    expect(view.result.current).toEqual(Array(3).fill(undefined));
    await waitFor(() =>
      expect(view.result.current).toEqual(Array(3).fill("host-bsecond")),
    );
    state.actor = "";
    view.rerender();
    expect(view.result.current).toEqual(Array(3).fill(undefined));
    expect(state.get).toHaveBeenCalledTimes(9);
    view.unmount();
    client.clear();
  });

  it("a late refresh only updates the account that requested it", async () => {
    const client = new QueryClient();
    state.actor = "first";
    state.host = "host-a";
    let resolve!: (data: object) => void;
    state.post.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const view = renderHook(useGenerateAssistantPulse, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    act(() => {
      view.result.current.mutate();
    });
    await waitFor(() => expect(state.post).toHaveBeenCalledTimes(1));
    state.actor = "second";
    view.rerender();
    const snapshot = { cards: [{ title: "first account only" }] };
    resolve(snapshot);
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(
      client.getQueryData(["assistant-pulse", "host-a", "local", "second"]),
    ).toBeUndefined();
    expect(
      client.getQueryData(["assistant-pulse", "host-a", "local", "first"]),
    ).toEqual(snapshot);
    view.unmount();
    client.clear();
  });

  it.each([".", "..", "new", "   ", " new "])(
    "does not navigate to %s as a thread",
    (id) => {
      expect(assistantActivityRoute({ thread_id: id })).toBeNull();
    },
  );
});
