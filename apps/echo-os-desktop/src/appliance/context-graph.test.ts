import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteContextNode,
  dismissContinuityTrigger,
  fetchContinuitySnapshot,
  fetchContinuitySnapshotWithStatus,
  isTriggerEnabledByRules,
  readEventTriggerRules,
  recordContextNode,
  writeEventTriggerRules,
  type ContinuitySnapshot,
} from "./context-graph";
import {
  selectAmbientContextCards,
  selectTopProactiveWhisper,
} from "./proactive-ambient-engine";

vi.mock("@/appliance/auth", () => ({
  authHeader: () => ({ Authorization: "Bearer test-token" }),
}));

describe("context-graph and event triggers", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("persists event trigger rules per actor and filters trigger kinds", () => {
    const defaults = readEventTriggerRules("alice");
    expect(defaults.approvalWatchdog).toBe(true);
    expect(isTriggerEnabledByRules("approval_pending", defaults)).toBe(true);

    const updated = writeEventTriggerRules("alice", {
      approvalWatchdog: false,
    });
    expect(updated.approvalWatchdog).toBe(false);
    expect(isTriggerEnabledByRules("approval_pending", updated)).toBe(false);
    expect(readEventTriggerRules("bob").approvalWatchdog).toBe(true);
  });

  it("fetches continuity snapshot, records context nodes, and fails soft when offline", async () => {
    const sampleSnapshot: ContinuitySnapshot = {
      schema: "echo.continuity.v1",
      generated_at: "2026-12-06T03:30:00Z",
      actor: "local:admin",
      active_tasks: [],
      pending_approvals: [],
      online_devices: 1,
      paired_devices: 1,
      context_graph: {
        nodes: [
          {
            id: "ctx-1",
            kind: "region_capture",
            label: "三份报价对比区域",
            source: "screen-region-pointer",
            summary: "供应商 B 报价偏高",
            createdAt: "2026-12-06T03:29:00Z",
            updatedAt: "2026-12-06T03:29:00Z",
          },
        ],
        edges: [],
      },
      proactive_triggers: [
        {
          id: "approval:task-apr-1",
          kind: "approval_pending",
          priority: 96,
          eyebrow: "事件自驱 · 审批等待",
          title: "任务等待确认：归档旧安装包",
          detail: "涉及 14 个文件",
          prepared_prompt: "核对归档审批详情",
          action_label: "立即审批",
          task_id: "task-apr-1",
          trigger_reason: "检测到高敏执行停留在审批门",
        },
      ],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => sampleSnapshot,
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          node: sampleSnapshot.context_graph.nodes[0],
        }),
      })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error("offline"));

    vi.stubGlobal("fetch", fetchMock);

    const snap = await fetchContinuitySnapshot();
    expect(snap?.online_devices).toBe(1);
    expect(snap?.context_graph.nodes[0]?.id).toBe("ctx-1");

    const topWhisper = selectTopProactiveWhisper(
      { continuitySnapshot: snap },
      "local:admin",
    );
    expect(topWhisper?.category).toBe("event-trigger");
    expect(topWhisper?.triggerId).toBe("approval:task-apr-1");

    const cards = selectAmbientContextCards(
      { continuitySnapshot: snap },
      "local:admin",
      Date.now(),
      3,
      new Set(topWhisper ? [topWhisper.id] : []),
    );
    expect(cards.some((c) => c.category === "context-graph")).toBe(true);

    const created = await recordContextNode({
      kind: "region_capture",
      label: "三份报价对比区域",
      source: "screen-region-pointer",
    });
    expect(created?.id).toBe("ctx-1");

    expect(await deleteContextNode("ctx-1")).toBe(true);
    expect(await dismissContinuityTrigger("approval:task-apr-1")).toBe(true);
    expect(await fetchContinuitySnapshot()).toBeNull();

    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    const blocked = await fetchContinuitySnapshotWithStatus();
    expect(blocked).toEqual({ snapshot: null, authBlocked: true });
  });
});
