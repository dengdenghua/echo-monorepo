import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCreateMemoryFact, useMemory, useUpdateMemoryFact } from "./hooks";
import { isCurrentPersonalFact } from "./personal";
import type { MemoryFact } from "./types";

const session = vi.hoisted(() => ({
  actor: "first",
  host: "host-a",
  provider: "local",
  revision: 0,
  loading: false,
  read: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/providers/AuthProvider", () => ({
  useOptionalAuth: () => ({
    authStatus: { enabled: true },
    isLoading: session.loading,
    isAuthenticated: Boolean(session.actor),
    user: session.actor
      ? { provider: session.provider, actor_id: session.actor }
      : null,
  }),
}));
vi.mock("@/core/config", () => ({ getBackendBaseURL: () => session.host }));
vi.mock("../auth/api", () => ({
  getAuthSessionRevision: () => session.revision,
  currentActorId: () => session.actor,
}));
vi.mock("./api", () => ({
  loadMemory: session.read,
  createMemoryFact: session.create,
  updateMemoryFact: session.update,
}));

const fact: MemoryFact = {
  id: "pref",
  content: "Use concise replies",
  category: "preference",
  confidence: 1,
  createdAt: "2026-02-12T12:00:00Z",
  source: "user",
};

describe("current personal facts", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(fact.createdAt));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps legacy facts and includes the start of a private active window", () => {
    expect(isCurrentPersonalFact(fact)).toBe(true);
    expect(
      isCurrentPersonalFact({
        ...fact,
        visibility: "private",
        scope: "global",
        status: "active",
        valid_from: fact.createdAt,
        valid_until: "2026-02-12T20:00:00.001+08:00",
      }),
    ).toBe(true);
  });

  it.each<Partial<MemoryFact>>([
    { visibility: "team" },
    { visibility: "restricted" },
    { visibility: "agent" },
    { scope: "project" },
    { scope: "agent" },
    { project: "secret" },
    { agent_id: "other" },
    { status: "draft" },
    { status: "archived" },
    { status: "rejected" },
    { status: "superseded" },
    { superseded_by: "replacement" },
    { valid_from: "2026-02-12T12:00:00.001Z" },
    { valid_until: fact.createdAt },
    { valid_from: "invalid" },
    { valid_until: "invalid" },
  ])("excludes even a pinned fact with %j", (patch) => {
    expect(isCurrentPersonalFact({ ...fact, pinned: true, ...patch })).toBe(
      false,
    );
  });
});

describe("personal memory session isolation", () => {
  let client: QueryClient;
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  beforeEach(() => {
    vi.resetAllMocks();
    session.actor = "first";
    session.host = "host-a";
    session.provider = "local";
    session.revision = 0;
    session.loading = false;
    client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity } },
    });
  });
  afterEach(() => {
    cleanup();
    client.clear();
  });

  it("never carries previous facts into another account, provider, host or logout", async () => {
    session.read.mockImplementation(async () => ({
      facts: [
        {
          ...fact,
          content: [session.host, session.provider, session.actor].join("/"),
        },
      ],
    }));
    const view = renderHook(() => useMemory().memory?.facts[0]?.content, {
      wrapper,
    });
    const loaded = (expected: string) =>
      waitFor(() => expect(view.result.current).toBe(expected));
    await loaded("host-a/local/first");
    session.actor = "second";
    view.rerender();
    expect(view.result.current).toBeUndefined();
    await loaded("host-a/local/second");
    session.provider = "external";
    view.rerender();
    expect(view.result.current).toBeUndefined();
    await loaded("host-a/external/second");
    session.host = "host-b";
    view.rerender();
    expect(view.result.current).toBeUndefined();
    await loaded("host-b/external/second");
    session.actor = "";
    view.rerender();
    expect(view.result.current).toBeUndefined();
    expect(session.read).toHaveBeenCalledTimes(4);
  });

  it.each(["loading", "signed out"])(
    "blocks reads and writes while %s",
    async (state) => {
      if (state === "loading") session.loading = true;
      else session.actor = "";
      const view = renderHook(
        () => ({ read: useMemory(), write: useCreateMemoryFact() }),
        { wrapper },
      );
      await act(async () => {
        await expect(
          view.result.current.write.mutateAsync({ content: "private" }),
        ).rejects.toThrow();
      });
      expect(view.result.current.read.memory).toBeNull();
      expect(session.read).not.toHaveBeenCalled();
      expect(session.create).not.toHaveBeenCalled();
    },
  );

  it.each(["host", "login"])(
    "blocks dispatch if the %s changes between submission and the network request",
    async (field) => {
      const view = renderHook(useCreateMemoryFact, { wrapper });
      await act(async () => {
        const request = view.result.current.mutateAsync({ content: "private" });
        // React Query awaits onMutate before calling the API. The request layer
        // looks up the active server and credentials at dispatch time.
        if (field === "host") session.host = "host-b";
        else {
          session.actor = "second";
          session.revision++;
        }
        await expect(request).rejects.toThrow();
      });
      expect(session.create).not.toHaveBeenCalled();
    },
  );

  it("never replays an offline write under the next login", async () => {
    const online = onlineManager.isOnline();
    try {
      onlineManager.setOnline(false);
      session.create.mockRejectedValue(new Error("offline"));
      const view = renderHook(useCreateMemoryFact, { wrapper });
      act(() => {
        view.result.current.mutate({ content: "private" });
      });
      await waitFor(() => expect(view.result.current.isError).toBe(true));
      expect(session.create).toHaveBeenCalledTimes(1);
      session.actor = "second";
      view.rerender();
      await act(async () => {
        onlineManager.setOnline(true);
        await client.resumePausedMutations();
      });
      expect(view.result.current.isIdle).toBe(true);
      expect(view.result.current.error).toBeNull();
      expect(session.create).toHaveBeenCalledTimes(1);
    } finally {
      onlineManager.setOnline(online);
    }
  });

  it.each(["actor", "host", "provider"] as const)(
    "keeps a late write and invalidation in the original scope when %s changes",
    async (field) => {
      const scope = () =>
        [session.host, session.provider, session.actor] as const;
      const before = scope();
      const original = { facts: [fact] };
      const changed = { facts: [{ ...fact, content: "private change" }] };
      const other = { facts: [] };
      const derived = [
        "memory-assets",
        "memory-search",
        "memory-asset-trace",
        "assistant-privacy",
        "assistant-pulse",
      ];
      client.setQueryData(["memory", ...before], original);
      for (const name of derived)
        client.setQueryData([name, ...before, "item"], []);
      let finish!: (value: typeof changed) => void;
      const api = field === "host" ? session.update : session.create;
      api.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = renderHook(
        () => ({
          read: useMemory(),
          create: useCreateMemoryFact(),
          update: useUpdateMemoryFact(),
        }),
        { wrapper },
      );
      const activeWrite = () =>
        field === "host"
          ? view.result.current.update
          : view.result.current.create;
      expect(view.result.current.read.memory).toEqual(original);
      act(() => {
        const input = { content: "private change" };
        if (field === "host")
          view.result.current.update.mutate({ factId: fact.id, input });
        else view.result.current.create.mutate(input);
      });
      await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
      session[field] = "other";
      const after = scope();
      client.setQueryData(["memory", ...after], other);
      for (const name of derived)
        client.setQueryData([name, ...after, "item"], []);
      view.rerender();
      expect(view.result.current.read.memory).toEqual(other);
      await act(async () => {
        finish(changed);
      });
      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(client.getQueryData(["memory", ...before])).toEqual(changed);
      expect(client.getQueryData(["memory", ...after])).toEqual(other);
      for (const name of derived) {
        expect(
          client.getQueryState([name, ...before, "item"])?.isInvalidated,
        ).toBe(true);
        expect(
          client.getQueryState([name, ...after, "item"])?.isInvalidated,
        ).toBe(false);
      }
      view.rerender();
      expect(view.result.current.read.memory).toEqual(other);
      expect(activeWrite().data).toBeUndefined();
      expect(activeWrite().variables).toBeUndefined();
    },
  );
});
