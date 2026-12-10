import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  DelegationDispatchCards,
  extractDelegationDispatches,
} from "./delegation-dispatch-cards";
import { renderWithProviders } from "@/test/harness";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline-types";

const mockNav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => mockNav.navigate };
});

const mockAgents = vi.hoisted(() => ({
  list: [
    {
      name: "kane",
      display_name: "Kane",
      description: "工程搭档",
      model: "auto",
      tool_groups: null,
      icon: "🛠️",
    },
    {
      name: "eve",
      display_name: "Eve",
      description: "首席助理",
      model: "auto",
      tool_groups: null,
      icon: "📋",
    },
  ],
}));

vi.mock("@/core/agents", () => ({
  useAgents: () => ({ agents: mockAgents.list, isLoading: false }),
}));

describe("DelegationDispatchCards", () => {
  it("keeps out-of-order named results with the agent that delivered them", () => {
    const dispatches = extractDelegationDispatches([{
      id: "parallel", name: "call_agent_parallel", status: "done", startedAt: 1000, iteration: 1,
      input: {specs: [{agent_id: "zero"}, {agent_id: "luna"}, {agent_id: "zero"}]},
      output: {results: [{agent_id: "luna", answer: "Presentation draft"}, {agent_id: "zero", answer: "Research notes"}, {agent_id: "zero", answer: "Source links"}]},
    }]);
    expect(dispatches.map(d => [d.agentId, d.outputPreview])).toEqual([
      ["zero", "Research notes"], ["luna", "Presentation draft"], ["zero", "Source links"],
    ]);
  });

  it("extracts single and parallel dispatches and supports takeover + squad actions", () => {
    mockNav.navigate.mockReset();

    const events: LiveToolEvent[] = [
      {
        id: "ev-1",
        name: "call_agent",
        status: "done",
        startedAt: 1000,
        finishedAt: 2500,
        iteration: 1,
        input: {
          agent_id: "kane",
          prompt: "检查登录接口 500 错误并补充单测",
        },
        output: {
          output: "已定位到 token 解析空指针并修复",
        },
      },
      {
        id: "ev-2",
        name: "mcp:call_agent_parallel",
        status: "running",
        startedAt: 3000,
        iteration: 2,
        input: {
          specs: [
            { agent_id: "eve", prompt: "整理今日待办清单" },
            { agent_id: "zero", prompt: "梳理论文实验结论" },
          ],
        },
      },
    ];

    const extracted = extractDelegationDispatches(events);
    expect(extracted).toHaveLength(3);
    expect(extracted[0]?.status).toBe("completed");
    expect(extracted[1]?.agentId).toBe("eve");
    expect(extracted[2]?.agentId).toBe("zero");

    renderWithProviders(<DelegationDispatchCards events={events} />, {
      locale: "zh-CN",
    });

    expect(screen.getByTestId("delegation-dispatch-cards")).toBeInTheDocument();
    expect(screen.getByText("角色派工动态 (3)")).toBeInTheDocument();
    expect(screen.getByText("Kane")).toBeInTheDocument();
    expect(screen.getByText("已完成")).toBeInTheDocument();
    expect(screen.getAllByText("执行中")).toHaveLength(2);

    // A delivered result is visible on its owner's card.
    expect(
      screen.getByText("已定位到 token 解析空指针并修复"),
    ).toBeInTheDocument();

    // Takeover navigates directly to specialist
    const takeoverButtons = screen.getAllByRole("button", { name: /接管对话/ });
    fireEvent.click(takeoverButtons[0]!);
    expect(mockNav.navigate).toHaveBeenCalledWith(
      expect.stringContaining("/workspace/realtime/new?prompt="),
    );
    expect(mockNav.navigate).toHaveBeenCalledWith(
      expect.stringContaining("agent=kane"),
    );

    // Group handoff navigates with cluster leader route
    const squadButtons = screen.getAllByRole("button", { name: /拉群协作/ });
    fireEvent.click(squadButtons[0]!);
    expect(mockNav.navigate).toHaveBeenLastCalledWith(
      expect.stringContaining("agent=kane"),
    );
  });
});
