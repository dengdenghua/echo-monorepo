import { useEffect } from "react";
import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { eventBus } from "@/core/events";
import {
  clearThreadAttention,
  setThreadAttention,
} from "@/core/notification/attention-store";
import { renderWithProviders } from "@/test/harness";

import { useThreadRunStatusByHref } from "./use-thread-run-status-by-href";

vi.mock("@/core/tasks/hooks", () => ({
  useTasks: () => ({ data: undefined }),
}));

vi.mock("@/core/team-tasks", () => ({
  useTeamTasks: () => ({ data: [] }),
}));

function ChildPage({ href, threadId }: { href: string; threadId: string }) {
  useEffect(() => {
    eventBus.emit("thread:run-status", {
      href,
      state: "running",
      threadId,
    });
    return () => {
      eventBus.emit("thread:run-status", {
        href,
        state: null,
        threadId,
      });
    };
  }, [href, threadId]);
  return null;
}

function SidebarHarness({
  showChild,
  threadHrefById,
}: {
  showChild: boolean;
  threadHrefById: Map<string, string>;
}) {
  const statusByHref = useThreadRunStatusByHref({
    activeTaskRoomId: null,
    threadHrefById,
  });
  return (
    <div>
      <span data-testid="status">
        {statusByHref.get("/workspace/realtime/t-1") ?? "idle"}
      </span>
      {showChild ? (
        <ChildPage href="/workspace/realtime/t-1" threadId="t-1" />
      ) : null}
    </div>
  );
}

describe("useThreadRunStatusByHref", () => {
  it("keeps receiving state: null when threadHrefById changes in the same commit as child unmount", () => {
    const href = "/workspace/realtime/t-1";
    const { rerender } = renderWithProviders(
      <SidebarHarness
        showChild={false}
        threadHrefById={new Map([["t-1", href]])}
      />,
    );

    // Child route mounts after WorkspaceSidebar and starts a turn.
    rerender(
      <SidebarHarness
        showChild
        threadHrefById={new Map([["t-1", href]])}
      />,
    );
    expect(screen.getByTestId("status")).toHaveTextContent("running");

    // Simulate navigation: parent rebuilds `threadHrefById` in the exact commit
    // that unmounts the child page and triggers `useSidebarRunStatus` cleanup.
    rerender(
      <SidebarHarness
        showChild={false}
        threadHrefById={new Map([["t-1", href]])}
      />,
    );

    expect(screen.getByTestId("status")).toHaveTextContent("idle");

    act(() => {
      setThreadAttention({
        threadId: "t-1",
        kind: "completed",
        at: Date.now(),
        unseen: true,
      });
    });

    expect(screen.getByTestId("status")).toHaveTextContent("completed");
    act(() => {
      clearThreadAttention("t-1");
    });
  });
});
