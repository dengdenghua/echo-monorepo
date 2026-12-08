import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EchoAssistantEmptyHub } from "./echo-assistant-empty-hub";
import { renderWithProviders } from "@/test/harness";

vi.mock("@/core/agents", () => ({
  useAgents: () => ({
    agents: [
      { name: "echo", display_name: "Echo", description: "self", model: "auto", tool_groups: null },
      { name: "eve", display_name: "Eve", description: "首席助理", model: "auto", tool_groups: null },
      { name: "kane", display_name: "Kane", description: "工程搭档", model: "auto", tool_groups: null },
    ],
    isLoading: false,
  }),
}));

vi.mock("@/core/assistant/activity", () => ({
  assistantActivityRoute: () => "/workspace/activity",
  useAssistantActivity: () => ({
    data: {
      schema: "echo.assistant_activity.v1",
      items: [],
      summary: { working: 1, attention: 2, completed: 0 },
      has_more: false,
    },
  }),
}));

vi.mock("@/core/automation/agent-automations-api", () => ({
  listAutomations: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/core/memory/api", () => ({
  loadMemory: vi.fn().mockResolvedValue({
    facts: [],
    user: { workContext: {}, personalContext: {}, topOfMind: {} },
    history: {},
  }),
}));

describe("EchoAssistantEmptyHub", () => {
  it("renders concierge greeting, status pills, and 4 quick action cards", () => {
    const onSelectPrompt = vi.fn();
    const onOpenTeamRoster = vi.fn();

    renderWithProviders(
      <EchoAssistantEmptyHub
        onSelectPrompt={onSelectPrompt}
        onOpenTeamRoster={onOpenTeamRoster}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByTestId("echo-assistant-empty-hub")).toBeInTheDocument();
    expect(screen.getByText(/我是 Echo 小怪兽/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /待确认 2 项/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /执行中 1 项/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /2 位角色待命中/ }));
    expect(onOpenTeamRoster).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /巡检今日日程与消息/ }));
    expect(onSelectPrompt).toHaveBeenCalledWith(
      expect.stringContaining("巡检我今天未处理的邮件"),
    );

    fireEvent.click(screen.getByRole("button", { name: /设置默认派工路由/ }));
    expect(onSelectPrompt).toHaveBeenCalledWith(
      expect.stringContaining("默认派工路由规则"),
    );
  });
});
