import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { ProactiveBriefingFeed } from "./proactive-briefing-feed";
import { FinalArtifactCompletionNotice } from "./realtime/final-artifact-completion-notice";

const mocks = vi.hoisted(() => ({
  listActivity: vi.fn(),
  listAutomations: vi.fn(),
  createAutomation: vi.fn(),
  loadMemory: vi.fn(),
}));

vi.mock("@/core/assistant/activity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/assistant/activity")>();
  return {
    ...actual,
    useAssistantActivity: () => ({
      data: mocks.listActivity(),
      isFetching: false,
      isError: false,
    }),
  };
});

vi.mock("@/core/automation/agent-automations-api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/core/automation/agent-automations-api")>();
  return {
    ...actual,
    listAutomations: mocks.listAutomations,
    createAutomation: mocks.createAutomation,
  };
});

vi.mock("@/core/memory/api", () => ({
  loadMemory: mocks.loadMemory,
}));

describe("Echo AI Proactive Briefing & Playbook Distillation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listActivity.mockReturnValue({
      schema: "echo.assistant_activity.v1",
      items: [
        {
          id: "run-1",
          source: "run",
          title: "飞书消息日报汇总",
          status: "waiting",
          state: "attention",
          updated_at: "2026-12-07T08:00:00Z",
          thread_id: "thread-1",
          project_id: null,
          room_id: null,
          task_id: null,
          run_id: "run-1",
          agent_ids: ["echo"],
          project_name: null,
          room_name: null,
          reason: "待确认外发邮件草稿",
        },
      ],
      summary: { working: 0, attention: 1, completed: 0 },
      has_more: false,
    });
    mocks.listAutomations.mockResolvedValue({
      automations: [],
      summary: { total: 2, enabled: 2, unread_runs: 1, running_runs: 0 },
    });
    mocks.loadMemory.mockResolvedValue({
      version: "1",
      lastUpdated: "2026-12-07T00:00:00Z",
      user: {
        workContext: { summary: "", updatedAt: "" },
        personalContext: { summary: "", updatedAt: "" },
        topOfMind: { summary: "完成 Q4 复盘报告", updatedAt: "" },
      },
      history: {
        recentMonths: { summary: "", updatedAt: "" },
        earlierContext: { summary: "", updatedAt: "" },
        longTermBackground: { summary: "", updatedAt: "" },
      },
      facts: [
        {
          id: "fact-goal-1",
          content: "每周五下午输出团队周报（目标）",
          category: "goal",
          confidence: 0.9,
          createdAt: "2026-12-07T00:00:00Z",
          source: "manual",
        },
      ],
    });
  });

  it("surfaces pending activity, unread runs badge, and goal follow-ups", async () => {
    renderWithProviders(<ProactiveBriefingFeed />, { locale: "zh-CN" });

    expect(screen.getByText("飞书消息日报汇总")).toBeInTheDocument();
    expect(screen.getByText("待确认")).toBeInTheDocument();
    expect(await screen.findByText("1 条未读巡检")).toBeInTheDocument();
    expect(await screen.findByText("每周五下午输出团队周报（目标）")).toBeInTheDocument();
  });

  it("distills completed deliverables into a recurring automation", async () => {
    const user = userEvent.setup();
    mocks.createAutomation.mockResolvedValue({ automation: { id: "auto-1" } });

    renderWithProviders(
      <FinalArtifactCompletionNotice
        entries={[
          {
            path: "reports/weekly-summary.md",
            title: "周报摘要",
            status: "added",
          } as any,
        ]}
        onOpen={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    await user.click(screen.getByRole("button", { name: "沉淀为流程" }));
    expect(
      screen.getByRole("heading", { name: "沉淀为可复用流程" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "存为定时任务" }));
    await waitFor(() => expect(mocks.createAutomation).toHaveBeenCalledOnce());
  });
});
