import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import type { AIMessage, Message } from "@/core/api/types";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { StreamVitals } from "@/core/realtime/stream-vitals";
import type { AgentThreadState } from "@/core/threads";
import { SubtasksProvider } from "@/core/tasks/context";
import { renderedText, renderWithProviders } from "@/test/harness";

import type { LiveToolEvent } from "../live-tool-timeline";
import {
  AGENT_WORKBENCH_FOCUS_EVENT,
  AGENT_WORKBENCH_OPEN_EVENT,
  type AgentWorkbenchFocusDetail,
} from "../agent-workbench-events";
import { ThreadProviders } from "./context";
import {
  MESSAGE_LIST_STALL_HINT_MS,
  MESSAGE_LIST_TIMEOUT_WARNING_MS,
  MessageList,
  streamingMessageProgressKey,
} from "./message-list";
import { messageClipboardText } from "./message-list-item";
import {
  deriveInlineSubagents,
  deriveSubagentMissionFromMessages,
  deriveSubagentsFromMessages,
  InlineSubagentCards,
} from "./inline-subagent-cards";

import {
  message,
  messageListTree,
  mockThread,
  renderMessageList,
  toolEvent,
} from "./message-list.process-trace.test-helpers";

vi.mock("../artifacts", () => ({
  useArtifacts: () => ({
    setOpen: vi.fn(),
    autoOpen: false,
    autoSelect: false,
    selectedArtifact: null,
    select: vi.fn(),
  }),
}));

vi.mock("@/core/settings", () => ({
  useLocalSettings: () => [
    {
      display: {
        chat_font_size: "medium",
      },
    },
    vi.fn(),
  ],
}));


describe("MessageList process trace lifecycle", () => {
  test("shows recorded engines independently of the current persona and omits legacy guesses", () => {
    const { container } = renderMessageList({
      mode: "chat",
      currentAgent: { name: "analyst", display_name: "Analyst" },
      thread: mockThread({
        messages: [
          message("user-1", "human", "Task one"),
          {
            ...message("answer-1", "ai", "First result"),
            additional_kwargs: { execution_engine: "codex" },
          },
          message("user-2", "human", "Task two"),
          {
            ...message("answer-2", "ai", "Second result"),
            additional_kwargs: { execution_engine: "echo" },
          },
          message("user-3", "human", "Old task"),
          message("answer-3", "ai", "Legacy result"),
        ],
      }),
    });
    expect(
      Array.from(container.querySelectorAll("[data-execution-engine]")).map(
        (node) => node.getAttribute("data-execution-engine"),
      ),
    ).toEqual(["codex", "echo"]);
  });

  test("keeps a legacy member failure sticky across duplicate completion markers", () => {
    const failed: AIMessage = {
      id: "failed-member",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "failed-general",
          name: "subagent",
          args: {
            subagent_id: "general",
            name: "Eve",
            role: "cowork",
            status: "failed",
            error: "该成员当时未能生成有效回复。",
          },
        },
      ],
    };
    const staleCompletion: AIMessage = {
      id: "stale-completion",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "completed-general",
          name: "subagent",
          args: {
            subagent_id: "general",
            name: "Eve",
            role: "cowork",
            status: "completed",
          },
        },
      ],
    };

    expect(deriveSubagentsFromMessages([failed, staleCompletion])).toEqual([
      expect.objectContaining({
        id: "general",
        name: "Eve",
        status: "error",
        error: "该成员当时未能生成有效回复。",
      }),
    ]);
  });

  test("does not repaint a failed persisted member from a stale live done marker", () => {
    renderWithProviders(
      <InlineSubagentCards
        settled
        agents={[
          {
            id: "general",
            name: "Eve",
            role: "cowork",
            status: "error",
            task: "你们都在线么",
            error: "该成员当时未能生成有效回复。",
            filesTouchedCount: 0,
            index: 0,
          },
        ]}
        events={[
          toolEvent("subagent", {
            id: "finish-general",
            lifecycle: "finished",
            status: "done",
            agentId: "general",
            subagentCodename: "general",
          }),
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByRole("button", { name: /Eve.*异常|Eve.*失败/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("1 个子智能体 · 1 已完成"),
    ).not.toBeInTheDocument();
  });

  test("does not settle an inline agent from child tool completion", () => {
    const base = [
      toolEvent("subagent", {
        id: "spawn-reader",
        lifecycle: "spawned",
        status: "running",
        agentId: "reader",
        subagentCodename: "Quark-d9c",
      }),
      toolEvent("report", {
        id: "report-reader",
        status: "done",
        agentId: "reader",
        subagentCodename: "Quark-d9c",
      }),
      toolEvent("read_file", {
        id: "read-reader",
        status: "error",
        agentId: "reader",
        subagentCodename: "Quark-d9c",
        output: "missing file",
      }),
    ];

    expect(deriveInlineSubagents(base)).toEqual([
      expect.objectContaining({
        id: "reader",
        name: "Quark-d9c",
        status: "running",
        error: undefined,
      }),
    ]);

    expect(
      deriveInlineSubagents([
        ...base,
        toolEvent("subagent", {
          id: "finish-reader",
          lifecycle: "finished",
          status: "done",
          agentId: "reader",
          subagentCodename: "Quark-d9c",
        }),
      ])[0]?.status,
    ).toBe("done");
  });

  test("does not manufacture Agent cards for a batch rejected before spawn", () => {
    const failedDispatch: AIMessage = {
      id: "failed-dispatch",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "parallel-invalid",
          name: "call_agent_parallel",
          args: {
            specs: [
              { role: "reader", goal: "read README" },
              { role: "reader", goal: "read pyproject" },
            ],
            output:
              '(工具失败) status=success error=structured_error\n{"ok":false,"count":0}',
          },
        },
      ],
    };

    expect(deriveSubagentsFromMessages([failedDispatch])).toEqual([]);
  });

  test("replays successful legacy role/goal specs with stable identities", () => {
    const legacyDispatch: AIMessage = {
      id: "legacy-dispatch",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "parallel-legacy",
          name: "call_agent_parallel",
          args: {
            specs: [
              { role: "schema_reader", goal: "读取 schema" },
              { role: "final_reader", goal: "读取 final" },
            ],
            output: '{"ok":true,"count":2,"succeeded":2,"failed":0}',
          },
        },
      ],
    };

    expect(deriveSubagentsFromMessages([legacyDispatch])).toEqual([
      expect.objectContaining({
        id: "schema_reader",
        name: "schema_reader",
        task: "读取 schema",
        status: "done",
      }),
      expect.objectContaining({
        id: "final_reader",
        name: "final_reader",
        task: "读取 final",
        status: "done",
      }),
    ]);
  });

  test("decodes stringified parallel specs without creating an anonymous extra Agent", () => {
    const legacyDispatch: AIMessage = {
      id: "legacy-stringified-dispatch",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "parallel-stringified",
          name: "call_agent_parallel",
          args: {
            specs: JSON.stringify([
              { agent_id: "security-review", prompt: "审计后端" },
              { agent_id: "reviewer", prompt: "审计前端" },
              { agent_id: "explorer", prompt: "审计构建" },
            ]),
            output: '{"ok":true,"count":3,"succeeded":3,"failed":0}',
          },
        },
      ],
    };

    const agents = deriveSubagentsFromMessages([legacyDispatch]);
    expect(agents).toHaveLength(3);
    expect(agents.map((agent) => agent.id)).toEqual([
      "security-review",
      "reviewer",
      "explorer",
    ]);
  });

  test("keeps same-role parallel lanes distinct and merges lifecycle aliases", () => {
    renderWithProviders(
      <InlineSubagentCards
        settled
        agents={[
          {
            id: "reader_readme",
            name: "README 检查",
            role: "explorer",
            status: "running",
            task: "读取 README.md",
            filesTouchedCount: 0,
          },
          {
            id: "reader_pyproject",
            name: "配置检查",
            role: "explorer",
            status: "running",
            task: "读取 pyproject.toml",
            filesTouchedCount: 0,
          },
        ]}
        events={[
          toolEvent("subagent", {
            id: "spawn-readme",
            lifecycle: "spawned",
            status: "running",
            agentId: "reader_readme",
            subAgentRole: "explorer",
            subagentCodename: "Spark-4f6",
          }),
          toolEvent("subagent", {
            id: "finish-readme",
            lifecycle: "finished",
            status: "done",
            agentId: "Spark-4f6",
            subAgentRole: "explorer",
            subagentCodename: "Spark-4f6",
          }),
          toolEvent("subagent", {
            id: "spawn-pyproject",
            lifecycle: "spawned",
            status: "running",
            agentId: "reader_pyproject",
            subAgentRole: "explorer",
            subagentCodename: "Aurora-108",
          }),
          toolEvent("subagent", {
            id: "finish-pyproject",
            lifecycle: "finished",
            status: "done",
            agentId: "Aurora-108",
            subAgentRole: "explorer",
            subagentCodename: "Aurora-108",
          }),
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("2 个子智能体 · 2 已完成")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /README 检查/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /配置检查/ }),
    ).toBeInTheDocument();
  });

  test("keeps iteration and file counts in details rather than the compact row", () => {
    renderWithProviders(
      <InlineSubagentCards
        settled
        agents={[
          {
            id: "schema_reader",
            name: "Rune-3f8",
            role: "explorer",
            status: "done",
            task: "读取 agent-regression.json",
            filesTouchedCount: 3,
            iterationCount: 2,
            index: 0,
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.queryByTestId("agent-card-stats-0")).not.toBeInTheDocument();
    const stats = screen.getByTestId("agent-hover-0");
    expect(stats).toHaveTextContent("2 次迭代");
    expect(stats).toHaveTextContent("3 文件修改");
  });

  test("expands a completed agent card to reveal the full report", () => {
    const fullReport = `这是一份很长的研究报告，${"深入分析了浙江自然(605080)的行业格局、估值与风险。".repeat(3)}`;
    renderWithProviders(
      <InlineSubagentCards
        settled
        agents={[
          {
            id: "analyst",
            name: "行业分析师",
            role: "analyst",
            status: "done",
            task: "分析浙江自然",
            summary: fullReport,
            filesTouchedCount: 0,
            index: 0,
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.queryByTestId("agent-report-0")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /查看报告/ }));

    const panel = screen.getByTestId("agent-report-0");
    expect(panel).toHaveTextContent(fullReport);
    expect(screen.queryByTestId("agent-hover-0")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /收起报告/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /收起报告/ }));
    expect(screen.queryByTestId("agent-report-0")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /查看报告/ }));
    fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
    expect(screen.queryByTestId("agent-report-0")).not.toBeInTheDocument();
  });

  test("labels a conversational cowork result as a reply, not a report", () => {
    renderWithProviders(
      <InlineSubagentCards
        settled
        agents={[
          {
            id: "coder",
            name: "Kane",
            role: "cowork",
            status: "done",
            task: "回应群聊",
            summary: "在线，随时可以开始。",
            filesTouchedCount: 0,
            index: 0,
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByRole("button", { name: /查看回复/ }));
    expect(screen.getByTestId("agent-report-0")).toHaveTextContent(
      "在线，随时可以开始。",
    );
    expect(
      screen.getByRole("button", { name: /收起回复/ }),
    ).toBeInTheDocument();
  });

  test("shows a failed agent reason without requiring expansion", () => {
    renderWithProviders(
      <InlineSubagentCards
        settled
        agents={[
          {
            id: "contrarian",
            name: "逆向投资者",
            role: "contrarian",
            status: "error",
            task: "给出反方观点",
            error: "时间窗口不足，未能完成多空验证",
            filesTouchedCount: 0,
            index: 0,
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    // A failed agent renders the reason in the error block, which has no
    // report test id — assert the reason itself is visible up front. The
    // reason legitimately appears in both the compact row and the detail
    // block, so match every occurrence rather than requiring exactly one.
    expect(
      screen.getAllByText(/时间窗口不足，未能完成多空验证/).length,
    ).toBeGreaterThan(0);
  });

  test("folds persisted spec, spawn and finish rows into two compact cards", () => {
    const history: AIMessage = {
      id: "ai-real-history",
      type: "ai",
      content: "done",
      tool_calls: [
        {
          id: "parallel-real",
          name: "call_agent_parallel",
          args: {
            specs: [
              { agent_id: "ui_reader_a", prompt: "读取 README.md 第一行" },
              {
                agent_id: "ui_reader_b",
                prompt: "读取 pyproject.toml 第一行",
              },
            ],
            output: "2/2 sub-agents succeeded",
          },
        },
        {
          id: "spawn-a",
          name: "runtime.__subagent_spawned__",
          args: {
            requested_agent_id: "ui_reader_a",
            agent_id: "explorer",
            role: "explorer",
            codename: "Volt-f84",
            status: "inProgress",
            prompt_preview:
              "# Role: ui_reader_a\n\nInternal role wrapper.\n\n---\n\n读取 README.md 第一行",
          },
        },
        {
          id: "finish-a",
          name: "runtime.__subagent_finished__",
          args: {
            requested_agent_id: "ui_reader_a",
            agent_id: "explorer",
            role: "explorer",
            codename: "Volt-f84",
            ok: true,
            output: "# Echo-Agent",
          },
        },
        {
          id: "spawn-b",
          name: "runtime.__subagent_spawned__",
          args: {
            requested_agent_id: "ui_reader_b",
            agent_id: "explorer",
            role: "explorer",
            codename: "Zenith-6b7",
            status: "inProgress",
            prompt_preview:
              "# Role: ui_reader_b\n\nInternal role wrapper.\n\n---\n\n读取 pyproject.toml 第一行",
          },
        },
        {
          id: "finish-b",
          name: "runtime.__subagent_finished__",
          args: {
            requested_agent_id: "ui_reader_b",
            agent_id: "explorer",
            role: "explorer",
            codename: "Zenith-6b7",
            ok: true,
            output: "[project]",
          },
        },
        {
          id: "auto-failure",
          name: "subagent",
          args: {
            subagent_id: "task-auto-failed",
            role: "general-purpose",
            status: "failed",
            error: "empty_result_contract_violation",
          },
        },
      ],
    };

    const agents = deriveSubagentsFromMessages([history]);
    expect(agents).toHaveLength(2);
    expect(agents.map((agent) => agent.id)).toEqual([
      "ui_reader_a",
      "ui_reader_b",
    ]);
    expect(agents.map((agent) => agent.name)).toEqual([
      "Volt-f84",
      "Zenith-6b7",
    ]);
    expect(agents.map((agent) => agent.task)).toEqual([
      "读取 README.md 第一行",
      "读取 pyproject.toml 第一行",
    ]);
  });

  test.each([true, false])(
    "uses HUB identity and success=%s from embedded receipts",
    (success) => {
      const history = {
        id: "hub-receipt",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "hub-call",
            name: "call_agent",
            args: {
              agent_id: "hub-health",
              prompt: "Check the role",
              output: JSON.stringify({
                success,
                display_name: "健康顾问",
                avatar_url: "/health.png",
                identity_source: "agent-market",
                output: "HUB_RESULT",
                error: success ? null : "Child failed",
              }),
            },
          },
        ],
      } as AIMessage;
      expect(deriveSubagentsFromMessages([history])).toEqual([
        expect.objectContaining({
          id: "hub-health",
          name: "健康顾问",
          avatarUrl: "/health.png",
          status: success ? "done" : "error",
          summary: "HUB_RESULT",
        }),
      ]);
    },
  );

  test("groups delegated agents into one cluster instead of repeating delegation rows", () => {
    const focusEvents: AgentWorkbenchFocusDetail[] = [];
    const handleFocus = (event: Event) => {
      focusEvents.push(
        (event as CustomEvent<AgentWorkbenchFocusDetail>).detail,
      );
    };
    window.addEventListener(AGENT_WORKBENCH_FOCUS_EVENT, handleFocus);

    const user = message("user-cluster", "human", "并行审计项目");
    const processing: AIMessage = {
      id: "ai-cluster",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "delegate-reviewer",
          name: "delegate_agent",
          args: {
            agent_id: "reviewer",
            name: "Prism-fcc",
            role: "reviewer",
            prompt: "审查前端交互与视觉回归",
          },
        },
        {
          id: "read-project",
          name: "read_file",
          args: { path: "README.md" },
        },
      ],
    };
    const thread = mockThread({
      messages: [user, processing],
      isLoading: true,
      streamingMessage: processing,
    });

    renderMessageList({
      thread,
      mode: "chat",
      locale: "zh-CN",
      liveToolEvents: [
        toolEvent("subagent", {
          id: "subagent-reviewer",
          status: "running",
          lifecycle: "spawned",
          agentId: "reviewer-runtime",
          subAgentRole: "reviewer",
          subagentCodename: "Prism-fcc",
          input: { prompt: "审查前端交互与视觉回归" },
        }),
      ],
    });

    expect(screen.queryByText("Agent 集群")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Prism-fcc/ }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("审查前端交互与视觉回归").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("委派任务")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Prism-fcc/ }));
    expect(focusEvents).toEqual([
      {
        agentId: "reviewer",
        agent: expect.objectContaining({
          id: "reviewer",
          name: "Prism-fcc",
          role: "reviewer",
          status: "running",
          task: "审查前端交互与视觉回归",
        }),
        turnIndex: 0,
        tab: "agent",
        view: "screen",
      },
    ]);
    expect(screen.queryByTestId("agent-hover-0")).not.toBeInTheDocument();

    window.removeEventListener(AGENT_WORKBENCH_FOCUS_EVENT, handleFocus);
  });

});
