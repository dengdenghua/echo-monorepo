import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { ProactiveBriefingFeed } from "./proactive-briefing-feed";
import { FinalArtifactCompletionNotice } from "./realtime/final-artifact-completion-notice";

const mocks = vi.hoisted(() => ({
  host: "host-a",
  actor: "first",
  listActivity: vi.fn(),
  listAutomations: vi.fn(),
  createAutomation: vi.fn(),
  loadMemory: vi.fn(),
  pulseData: vi.fn(),
  generatePulse: vi.fn(),
  resolveBriefing: vi.fn(),
  runResearch: vi.fn(),
  addTopic: vi.fn(),
  deleteTopic: vi.fn(),
  setSchedule: vi.fn(),
}));

vi.mock("@/core/assistant/scope", () => ({
  useAssistantScope: (resource: string) => ({
    available: Boolean(mocks.actor),
    baseURL: mocks.host,
    queryKey: [resource, mocks.host, "local", mocks.actor],
  }),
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

vi.mock("@/core/assistant/control", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/assistant/control")>();
  return {
    ...actual,
    useAssistantDuties: () => ({ data: { briefing_items: [] } }),
    useAssistantPulse: () => ({
      data: mocks.pulseData(),
      isFetching: false,
      isError: false,
    }),
    useGenerateAssistantPulse: () => ({
      isPending: false,
      mutate: mocks.generatePulse,
    }),
    useResolveBriefing: () => ({
      isPending: false,
      mutate: mocks.resolveBriefing,
    }),
    useRunPulseResearch: () => ({
      isPending: false,
      mutate: mocks.runResearch,
    }),
    useAddPulseTopic: () => ({
      isPending: false,
      mutate: mocks.addTopic,
    }),
    useDeletePulseTopic: () => ({
      isPending: false,
      mutate: mocks.deleteTopic,
    }),
    useSetPulseSchedule: () => ({
      isPending: false,
      mutate: mocks.setSchedule,
    }),
  };
});

describe("Echo AI Proactive Briefing & Playbook Distillation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.host = "host-a";
    mocks.actor = "first";
    window.localStorage.clear();
    mocks.pulseData.mockReturnValue({ cards: [
      { id: "goal:fact-goal-1", kind: "goal", category: "goal", title: "目标跟进",
        summary: "每周五下午输出团队周报（目标）", follow_up_prompt: "查看进展" },
    ] });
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
          content: "不应展示的已归档目标",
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
    expect(mocks.loadMemory).not.toHaveBeenCalled();
    expect(screen.queryByText("不应展示的已归档目标")).not.toBeInTheDocument();
  });

  it("brings a new approval back after reading the same task's progress", async () => {
    const user = userEvent.setup();
    const prior = mocks.listActivity();
    const row = prior.items[0];
    mocks.pulseData.mockReturnValue({cards: []});
    mocks.listActivity.mockReturnValue({
      ...prior,
      items: [{...row, status:"running", state:"working", reason:null}],
    });
    const view = renderWithProviders(<ProactiveBriefingFeed />, {locale:"zh-CN"});
    await user.click(screen.getByRole("button", {name:"已读"}));
    expect(screen.queryByText(row.title)).not.toBeInTheDocument();
    mocks.listActivity.mockReturnValue({
      ...prior,
      items: [
        {...row, id:"expired", title:"失效审批", status:"waiting_approval", approval_required:false},
        {...row, id:"error", title:"旧失败", status:"failed", reason:"network_error"},
        {...row, status:"waiting_approval", approval_required:true},
      ],
    });
    view.rerender(<ProactiveBriefingFeed />);
    const cards = screen.getAllByTestId("pulse-briefing-card");
    expect(cards[0]).toHaveTextContent(row.title);
    expect(cards[1]).toHaveTextContent("失败记录");
    expect(screen.queryByText("失效审批")).not.toBeInTheDocument();
  });

  it.each([
    {
      locale: "zh-CN",
      catchUp: true,
      title: "本地巡检",
      badge: "已补跑",
      counts: "2 项待确认 · 3 个目标",
      action: "标为已读",
    },
    {
      locale: "en-US",
      catchUp: false,
      title: "Local check-in",
      badge: "Last check",
      counts: "2 pending · 3 goals",
      action: "Mark read",
    },
  ] as const)(
    "keeps approvals first and exposes only a read receipt for a $locale local patrol",
    async ({ locale, catchUp, title, badge, counts, action }) => {
      const user = userEvent.setup();
      mocks.pulseData.mockReturnValue({
        cards: [
          {
            id: "pulse:patrol-1",
            kind: "briefing",
            category: "briefing",
            duty_id: "echo_local_patrol",
            source_item_id: "patrol-1",
            can_resolve: true,
            title: "internal check",
            summary: "raw report",
            follow_up_prompt: "unsupported action",
            action_route: "/unused",
            patrol: { counts: { pending: 2, goals: 3 }, catch_up: catchUp },
          },
        ],
      });
      renderWithProviders(<ProactiveBriefingFeed />, { locale });
      const cards = screen.getAllByTestId("pulse-briefing-card");
      expect(cards).toHaveLength(2);
      expect(cards[0]).toHaveTextContent("飞书消息日报汇总");
      const report = within(cards[1]!);
      expect(report.getByText(title)).toBeInTheDocument();
      expect(report.getByText(badge)).toBeInTheDocument();
      expect(report.getByText(counts)).toBeInTheDocument();
      expect(report.queryByText("raw report")).not.toBeInTheDocument();
      expect(report.getAllByRole("button")).toHaveLength(1);
      await user.click(report.getByRole("button", { name: action }));
      expect(mocks.resolveBriefing).toHaveBeenCalledOnce();
      expect(mocks.resolveBriefing).toHaveBeenCalledWith({
        itemId: "patrol-1",
        status: "dismissed",
        send_now: false,
      });
      expect(mocks.loadMemory).not.toHaveBeenCalled();
    },
  );

  it.each(["host", "actor"] as const)(
    "keeps read state, topic drafts and unread badges separate when %s changes",
    async (field) => {
      const user = userEvent.setup();
      const original = mocks[field];
      mocks.pulseData.mockReturnValue({ cards: [] });
      const view = renderWithProviders(<ProactiveBriefingFeed />, {
        locale: "zh-CN",
        queryClient: new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }),
      });
      expect(await screen.findByText("1 条未读巡检")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "已读" }));
      await user.click(screen.getByRole("button", { name: "关注主题" }));
      await user.type(screen.getByLabelText("新增关注主题"), "private");
      mocks[field] = "other";
      mocks.listAutomations.mockResolvedValue({
        automations: [],
        summary: { total: 2, enabled: 2, unread_runs: 5, running_runs: 0 },
      });
      view.rerender(<ProactiveBriefingFeed />);
      expect(screen.queryByText("1 条未读巡检")).not.toBeInTheDocument();
      expect(screen.queryByTestId("pulse-topics-tray")).not.toBeInTheDocument();
      expect(screen.getByText("飞书消息日报汇总")).toBeInTheDocument();
      expect(await screen.findByText("5 条未读巡检")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "关注主题" }));
      expect(screen.getByLabelText("新增关注主题")).toHaveValue("");
      mocks[field] = original;
      view.rerender(<ProactiveBriefingFeed />);
      expect(screen.queryByText("飞书消息日报汇总")).not.toBeInTheDocument();
      expect(screen.getByText("1 条未读巡检")).toBeInTheDocument();
      mocks.actor = "";
      view.rerender(<ProactiveBriefingFeed />);
      expect(screen.queryByTestId("proactive-briefing-feed")).not.toBeInTheDocument();
      expect(mocks.listAutomations).toHaveBeenCalledTimes(2);
    },
  );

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

  it("renders Echo Pulse cards, filters categories, reviews drafts, and triggers refresh", async () => {
    const user = userEvent.setup();
    mocks.listActivity.mockReturnValue({
      schema: "echo.assistant_activity.v1",
      items: [],
      summary: { working: 0, attention: 0, completed: 0 },
      has_more: false,
    });
    mocks.listAutomations.mockResolvedValue({
      automations: [],
      summary: { total: 0, enabled: 0, unread_runs: 0, running_runs: 0 },
    });
    mocks.loadMemory.mockResolvedValue({
      version: "1",
      lastUpdated: "2026-12-12T00:00:00Z",
      user: {
        workContext: { summary: "", updatedAt: "" },
        personalContext: { summary: "", updatedAt: "" },
        topOfMind: { summary: "", updatedAt: "" },
      },
      history: {},
      facts: [],
    });
    mocks.pulseData.mockReturnValue({
      schema: "echo.assistant_pulse.v1",
      period: "morning",
      generated_at: "2026-12-12T08:30:00Z",
      global_paused: false,
      stats: {
        unread_briefings: 2,
        enabled_duties: 3,
        active_goals: 1,
        connected_channels: 1,
      },
      cards: [
        {
          id: "pulse:brf_1",
          kind: "email_draft",
          category: "attention",
          priority: "high",
          title: "客户报价回复草稿",
          summary: "等待确认折扣金额后外发",
          created_at: "2026-12-12T08:15:00Z",
          source_item_id: "brf_1",
          duty_id: "duty_1",
          can_resolve: true,
          follow_up_prompt: "展开处理客户报价回复草稿",
          action_route: null,
        },
        {
          id: "goal:fact_1",
          kind: "goal",
          category: "goal",
          priority: "normal",
          title: "目标跟进",
          summary: "周五前完成年度复盘 PPT",
          created_at: "2026-12-12T08:00:00Z",
          source_item_id: null,
          duty_id: null,
          can_resolve: false,
          follow_up_prompt: "跟进目标：周五前完成年度复盘 PPT",
          action_route: null,
        },
      ],
    });

    const { container } = renderWithProviders(<ProactiveBriefingFeed />, {
      locale: "zh-CN",
    });

    expect(screen.getByText(/Echo Pulse/)).toBeInTheDocument();
    expect(screen.getByText("晨间简报")).toBeInTheDocument();
    expect(screen.getByText("2 条未读巡检")).toBeInTheDocument();
    expect(screen.getByText("客户报价回复草稿")).toBeInTheDocument();
    expect(screen.getByText("周五前完成年度复盘 PPT")).toBeInTheDocument();
    expect(container.textContent).not.toContain("回芽");

    await user.click(screen.getByRole("button", { name: "审核草稿" }));
    expect(screen.getByText(/无法核实/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "批准并发送" })).not.toBeInTheDocument();
    expect(mocks.resolveBriefing).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("tab", { name: "目标跟进" }));
    expect(screen.queryByText("客户报价回复草稿")).not.toBeInTheDocument();
    expect(screen.getByText("周五前完成年度复盘 PPT")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "刷新简报" }));
    expect(mocks.generatePulse).toHaveBeenCalledOnce();
  });

  it("uses Echo 小怪兽 instead of legacy naming in empty state", () => {
    mocks.listActivity.mockReturnValue({
      schema: "echo.assistant_activity.v1",
      items: [],
      summary: { working: 0, attention: 0, completed: 0 },
      has_more: false,
    });
    mocks.loadMemory.mockResolvedValue({
      version: "1",
      lastUpdated: "2026-12-12T00:00:00Z",
      user: {
        workContext: { summary: "", updatedAt: "" },
        personalContext: { summary: "", updatedAt: "" },
        topOfMind: { summary: "", updatedAt: "" },
      },
      history: {},
      facts: [],
    });

    mocks.pulseData.mockReturnValue(undefined);
    const { container } = renderWithProviders(<ProactiveBriefingFeed />, {
      locale: "zh-CN",
    });

    expect(container.textContent).not.toContain("回芽");
    expect(container.textContent).toContain("Echo 小怪兽");
  });

  it("renders web citations, manages Pulse research topics, and toggles nightly schedule", async () => {
    const user = userEvent.setup();
    mocks.listActivity.mockReturnValue({
      schema: "echo.assistant_activity.v1",
      items: [],
      summary: { working: 0, attention: 0, completed: 0 },
      has_more: false,
    });
    mocks.loadMemory.mockResolvedValue({
      version: "1",
      lastUpdated: "2026-12-12T00:00:00Z",
      user: {
        workContext: { summary: "", updatedAt: "" },
        personalContext: { summary: "", updatedAt: "" },
        topOfMind: { summary: "", updatedAt: "" },
      },
      history: {},
      facts: [],
    });
    mocks.pulseData.mockReturnValue({
      schema: "echo.assistant_pulse.v1",
      period: "morning",
      generated_at: "2026-12-12T07:00:00Z",
      global_paused: false,
      stats: {
        unread_briefings: 1,
        enabled_duties: 1,
        active_goals: 0,
        connected_channels: 0,
      },
      topics: [
        {
          id: "top_1",
          label: "AI Agent 动态",
          query: "AI Agent 2026",
          enabled: true,
          created_at: "2026-12-12T06:00:00Z",
        },
      ],
      nightly_research: { enabled: false, schedule: "0 7 * * *" },
      cards: [
        {
          id: "pulse:res_1",
          kind: "briefing",
          category: "briefing",
          priority: "normal",
          title: "联网研报 · AI Agent 动态",
          summary: "• Echo 2026 Benchmark：Multi-agent orchestration leads.",
          created_at: "2026-12-12T07:00:00Z",
          source_item_id: "res_1",
          duty_id: null,
          can_resolve: true,
          follow_up_prompt: "展开研报",
          action_route: null,
          citations: [
            {
              title: "Echo Benchmark",
              url: "https://example.com/report",
              snippet: "Multi-agent orchestration",
            },
          ],
        },
      ],
    });

    renderWithProviders(<ProactiveBriefingFeed />, { locale: "zh-CN" });

    const citeLink = screen.getByRole("link", { name: "example.com" });
    expect(citeLink).toHaveAttribute("href", "https://example.com/report");

    await user.click(screen.getByRole("button", { name: "联网研报" }));
    expect(mocks.runResearch).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: /关注主题/ }));
    expect(screen.getByTestId("pulse-topics-tray")).toBeInTheDocument();
    expect(screen.getByText("AI Agent 动态")).toBeInTheDocument();

    await user.type(screen.getByLabelText("新增关注主题"), "MCP 协议进展");
    await user.click(screen.getByRole("button", { name: "订阅" }));
    expect(mocks.addTopic).toHaveBeenCalledWith(
      { label: "MCP 协议进展" },
      expect.any(Object),
    );

    await user.click(screen.getByRole("button", { name: "每日 07:00 自动联网研报" }));
    expect(mocks.setSchedule).toHaveBeenCalledWith({
      enabled: true,
      schedule: "0 7 * * *",
    });

    await user.click(screen.getByRole("button", { name: "移除主题 AI Agent 动态" }));
    expect(mocks.deleteTopic).toHaveBeenCalledWith("top_1");
  });

  it("guides users to subscribe a topic before running web research or enabling nightly schedule", async () => {
    const user = userEvent.setup();
    mocks.listActivity.mockReturnValue({
      schema: "echo.assistant_activity.v1",
      items: [],
      summary: { working: 0, attention: 0, completed: 0 },
      has_more: false,
    });
    mocks.pulseData.mockReturnValue({
      schema: "echo.assistant_pulse.v1",
      period: "morning",
      generated_at: "2026-12-12T07:00:00Z",
      global_paused: false,
      stats: {
        unread_briefings: 0,
        enabled_duties: 0,
        active_goals: 0,
        connected_channels: 0,
      },
      topics: [],
      nightly_research: { enabled: false, schedule: "0 7 * * *" },
      cards: [],
    });

    renderWithProviders(<ProactiveBriefingFeed />, { locale: "zh-CN" });

    // Clicking Web Pulse with 0 topics opens the topics tray & explains privacy-first requirement
    await user.click(screen.getByRole("button", { name: "联网研报" }));
    expect(mocks.runResearch).not.toHaveBeenCalled();
    expect(screen.getByTestId("pulse-topics-tray")).toBeInTheDocument();
    expect(screen.getByTestId("pulse-topic-notice")).toHaveTextContent("请先在下方添加至少 1 个关注主题");
    expect(screen.getByTestId("pulse-topics-tray")).toHaveTextContent("只检索你明确订阅的主题");

    // Clicking nightly schedule with 0 topics warns instead of falsely lighting green
    await user.click(screen.getByRole("button", { name: "每日 07:00 自动联网研报" }));
    expect(mocks.setSchedule).not.toHaveBeenCalled();
    expect(screen.getByTestId("pulse-topic-notice")).toHaveTextContent("请先订阅至少 1 个关注主题");
  });
});
