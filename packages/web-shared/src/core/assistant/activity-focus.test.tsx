import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantActivityItem } from "./activity";
import { rankActivity, useActivityFocus } from "./activity-focus";

const now = Date.parse("2026-12-12T09:00:00Z");
const deadline = (ms: number) => new Date(now + ms).toISOString();
function row(
  id: string,
  changes: Partial<AssistantActivityItem> = {},
): AssistantActivityItem {
  return {
    id,
    title: id,
    state: "attention",
    source: "run",
    status: "waiting_approval",
    updated_at: deadline(0),
    thread_id: id,
    run_id: id,
    task_id: null,
    agent_ids: [],
    project_id: null,
    room_id: null,
    project_name: null,
    room_name: null,
    reason: null,
    ...changes,
  };
}

describe("personal task priorities", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("ranks a real deadline above newer failures, undated approvals, input and review", () => {
    const items = [
      row("fail", { status: "failed", updated_at: deadline(30) }),
      row("input", { status: "waiting_input" }),
      row("review", { status: "waiting_review" }),
      row("undated"),
      row("later", { approval_expires_at: deadline(2000) }),
      row("linked", {
        source: "project_task",
        status: "pending",
        linked_run_status: "waiting_approval",
        approval_expires_at: deadline(1000),
        updated_at: deadline(-5000),
      }),
      row("work", { state: "working", status: "running" }),
      row("block", { status: "blocked" }),
    ];
    expect(rankActivity(items, now).map((e) => e.item.id)).toEqual([
      "linked",
      "later",
      "undated",
      "input",
      "review",
      "block",
      "work",
      "fail",
    ]);
    expect(items[0]?.id).toBe("fail");
  });

  it("does not elevate arbitrary reasons, closed records or unusable approvals", () => {
    const items = [
      row("expired", { approval_expires_at: deadline(0) }),
      row("revoked", { approval_required: false }),
      row("broken", { approval_expires_at: "not a date" }),
      row("missing", { thread_id: null }),
      row("expired-lease", {
        approval_expires_at: deadline(1000),
        approval_required: false,
      }),
      row("no-source", { thread_id: "new" }),
      row("forged", {
        source: "collaboration_task",
        status: "blocked",
        reason: "run:waiting_approval",
      }),
      row("cancel", {
        source: "project_task",
        status: "cancelled",
        linked_run_status: "waiting_approval",
      }),
      row("delivered", {
        state: "completed",
        status: "done",
        linked_run_status: "waiting_approval",
      }),
    ];
    expect(rankActivity(items, now).some((e) => e.group === "decision")).toBe(
      false,
    );
  });

  it("expires each decision without a network refresh and cleans up its timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const items = [
      row("first", { approval_expires_at: deadline(500) }),
      row("second", { approval_expires_at: deadline(800) }),
    ];
    const view = renderHook(() => useActivityFocus(items));
    expect(view.result.current[0]?.item.id).toBe("first");
    act(() => vi.advanceTimersByTime(500));
    expect(view.result.current[0]?.item.id).toBe("second");
    expect(view.result.current[1]?.status).toBe("expired");
    act(() => vi.advanceTimersByTime(300));
    expect(view.result.current.every((e) => e.status === "expired")).toBe(true);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
