import { waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { BaseStream } from "@/core/api/use-stream-types";
import type { AgentThreadState } from "@/core/threads";
import { renderWithProviders } from "@/test/harness";

import { ThreadTitle } from "./thread-title";

function makeStream(
  overrides: Partial<BaseStream<AgentThreadState>> = {},
): BaseStream<AgentThreadState> {
  return {
    messages: [],
    streamingMessage: null,
    subgraphStreams: {},
    values: { title: "", messages: [], artifacts: [] },
    isLoading: false,
    isThreadLoading: false,
    error: undefined,
    stop: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    submit: vi.fn(),
    threadId: null,
    ...overrides,
  };
}

describe("ThreadTitle", () => {
  it("shows New Chat instead of flashing Loading when creating a new thread", async () => {
    renderWithProviders(
      <ThreadTitle threadId="new" thread={makeStream({ isThreadLoading: true })} />,
      {
        initialRoute: "/workspace/realtime/new",
        locale: "en-US",
      },
    );

    await waitFor(() => {
      expect(document.title).toBe("New chat - ECHO AI");
    });
    expect(document.title).not.toContain("Loading");
  });

  it("keeps an already-resolved title during thread loading", async () => {
    renderWithProviders(
      <ThreadTitle
        threadId="thread-1"
        thread={makeStream({ isThreadLoading: true })}
        title="Resolved Title"
      />,
      {
        initialRoute: "/workspace/realtime/thread-1",
        locale: "en-US",
      },
    );

    await waitFor(() => {
      expect(document.title).toBe("Resolved Title - ECHO AI");
    });
  });
});
