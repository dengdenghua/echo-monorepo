import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EchoAssistantEmptyHub } from "./echo-assistant-empty-hub";
import { renderWithProviders } from "@/test/harness";

vi.mock("@/core/agents", () => ({
  useAgents: () => ({
    agents: [
      {
        name: "echo",
        display_name: "Echo",
        description: "self",
        model: "auto",
        tool_groups: null,
      },
      {
        name: "eve",
        display_name: "Eve",
        description: "首席助理",
        model: "auto",
        tool_groups: null,
      },
      {
        name: "kane",
        display_name: "Kane",
        description: "工程搭档",
        model: "auto",
        tool_groups: null,
      },
    ],
    isLoading: false,
  }),
}));

vi.mock("@/core/assistant/activity", () => ({
  assistantActivityRoute: () => "/workspace/activity",
  useAssistantActivity: () => ({
    data: {
      schema: "echo.assistant_activity.v1",
      items: ["a", "b"].map((id) => ({
        id, title: id, thread_id: id, source: "run",
        status: "waiting_approval", state: "attention",
      })),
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
  it("keeps common actions visible and reveals team settings on request", () => {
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
    expect(
      screen.getByRole("button", { name: /待确认 2 项/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /执行中 1 项/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /团队 · 2 位成员/ }));
    expect(onOpenTeamRoster).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /巡检今日日程与消息/ }));
    expect(onSelectPrompt).toHaveBeenCalledWith(
      expect.stringContaining("巡检我今天未处理的邮件"),
    );

    expect(
      screen.queryByRole("button", { name: /设置默认派工路由/ }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /团队设置/ }));
    fireEvent.click(screen.getByRole("button", { name: /设置默认派工路由/ }));
    expect(onSelectPrompt).toHaveBeenCalledWith(
      expect.stringContaining("默认派工路由规则"),
    );
  });

  it.each([
    ["en-US", "Review my day", "Review today's"],
    ["ja-JP", "今日の予定と連絡", "今日の未読"],
    ["ko-KR", "오늘 일정과 메시지", "오늘 미확인"],
  ] as const)("offers localized actions in %s", (locale, label, prefix) => {
    const onSelect = vi.fn();
    renderWithProviders(
      <EchoAssistantEmptyHub
        onSelectPrompt={onSelect}
        onOpenTeamRoster={vi.fn()}
      />,
      { locale },
    );
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(onSelect).toHaveBeenCalledWith(expect.stringContaining(prefix));
  });

  it("dispatches live voice and screen capture events from companion pills", () => {
    const onVoiceEvent = vi.fn();
    const onScreenEvent = vi.fn();
    window.addEventListener("echo:assistant-toggle-voice", onVoiceEvent);
    window.addEventListener("echo:assistant-capture-screen", onScreenEvent);

    renderWithProviders(
      <EchoAssistantEmptyHub
        onSelectPrompt={vi.fn()}
        onOpenTeamRoster={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByRole("button", { name: "语音聊聊" }));
    fireEvent.click(screen.getByRole("button", { name: "看屏协助" }));

    window.removeEventListener("echo:assistant-toggle-voice", onVoiceEvent);
    window.removeEventListener("echo:assistant-capture-screen", onScreenEvent);

    expect(onVoiceEvent).toHaveBeenCalledTimes(1);
    expect(onScreenEvent).toHaveBeenCalledTimes(1);
  });
});
