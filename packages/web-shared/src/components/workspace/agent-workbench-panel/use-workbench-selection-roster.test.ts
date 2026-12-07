import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AGENT_WORKBENCH_FOCUS_EVENT } from "../agent-workbench-events";
import type { WorkBlock } from "../work-blocks";
import { useWorkbenchSelection } from "./use-workbench-selection";

function makeBlock(overrides: Partial<WorkBlock["event"]> = {}): WorkBlock {
  return {
    id: overrides.id ?? "block-1",
    kind: "tool_use",
    actionKey: overrides.name ?? "read_file",
    title: "读取文件",
    subtitle: overrides.agentName ?? "",
    target: "src/app.ts",
    status: "done",
    startedAt: 1000,
    inputText: "{}",
    outputText: "ok",
    event: {
      id: overrides.id ?? "block-1",
      name: "read_file",
      status: "done",
      startedAt: 1000,
      iteration: 1,
      ...overrides,
    },
  };
}

describe("useWorkbenchSelection roster seat matching", () => {
  it("focuses an idle roster seat and matches its historical blocks by alias/role/name", () => {
    const onSelectTab = vi.fn();
    const kaneBlock = makeBlock({
      id: "kane-block",
      subAgentRole: "coder",
      agentName: "Kane",
    });
    const lunaBlock = makeBlock({
      id: "luna-block",
      subAgentRole: "vibe_selling",
      agentName: "Luna",
    });
    const mainBlock = makeBlock({
      id: "main-block",
      agentName: undefined,
    });

    const { result } = renderHook(() =>
      useWorkbenchSelection({
        blocks: [kaneBlock, lunaBlock, mainBlock],
        currentPhase: null,
        phases: [],
        agentTiles: [],
        rosterSeats: [
          { id: "eve", name: "Eve", role: "tl", kind: "agent" },
          { id: "kane", name: "Kane", role: "member", kind: "agent" },
          { id: "luna", name: "Luna", role: "member", kind: "agent" },
        ],
        onSelectTab,
      }),
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent(AGENT_WORKBENCH_FOCUS_EVENT, {
          detail: { agentId: "kane", tab: "agent", view: "screen" },
        }),
      );
    });

    expect(result.current.selectedRosterSeat?.id).toBe("kane");
    expect(result.current.screenBlocks.map((b) => b.id)).toEqual([
      "kane-block",
    ]);
    expect(onSelectTab).toHaveBeenCalledWith("agent");

    act(() => {
      window.dispatchEvent(
        new CustomEvent(AGENT_WORKBENCH_FOCUS_EVENT, {
          detail: { agentId: "vibe_selling", tab: "agent", view: "screen" },
        }),
      );
    });

    expect(result.current.selectedRosterSeat?.id).toBe("luna");
    expect(result.current.screenBlocks.map((b) => b.id)).toEqual([
      "luna-block",
    ]);

    act(() => {
      window.dispatchEvent(
        new CustomEvent(AGENT_WORKBENCH_FOCUS_EVENT, {
          detail: { agentId: "eve", tab: "agent", view: "screen" },
        }),
      );
    });

    expect(result.current.selectedRosterSeat?.id).toBe("eve");
    expect(result.current.screenBlocks.map((b) => b.id)).toEqual([
      "main-block",
    ]);
  });

  it("syncs onInspectAgentChange when switching roster, subagent tiles, or returning to overview", () => {
    const onSelectTab = vi.fn();
    const onInspectAgentChange = vi.fn();
    const { result } = renderHook(() =>
      useWorkbenchSelection({
        blocks: [],
        currentPhase: null,
        phases: [],
        agentTiles: [
          {
            id: "coord-123",
            name: "Zero",
            profileId: "zero",
            codename: "Zero",
            label: "Zero",
            status: "running",
            blackboardWrites: [],
            filesTouched: [],
            eventCount: 0,
            startedAt: 1000,
          },
        ],
        rosterSeats: [{ id: "kane", name: "Kane", role: "member", kind: "agent" }],
        onSelectTab,
        onInspectAgentChange,
      }),
    );

    act(() => result.current.openRosterProcess("kane"));
    expect(onInspectAgentChange).toHaveBeenLastCalledWith("kane");

    act(() => result.current.openSubagentProcess("coord-123"));
    expect(onInspectAgentChange).toHaveBeenLastCalledWith("zero");

    act(() => result.current.openMainProcess());
    expect(onInspectAgentChange).toHaveBeenLastCalledWith(null);
  });
});
