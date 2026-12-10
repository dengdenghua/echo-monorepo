import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AIMessage, Message } from "@/core/api/types";
import { renderedText, renderWithProviders } from "@/test/harness";

import { groupMessages } from "@/core/messages/utils";


import { AGENT_WORKBENCH_OPEN_EVENT } from "../agent-workbench-events";
import {
  hasVisibleMessageGroupContent,
  MessageGroup,
  convertToSteps,
  getLiveStreamWindowHeight,
  groupConsecutiveReasoningSteps,
  selectCompactTimelineItems,
  type TimelineItem,
} from "./message-group";

import {
  expectInlineSteps,
  setupMatchMediaBeforeEach,
} from "./message-group.test-helpers";

beforeEach(() => setupMatchMediaBeforeEach());

vi.mock("../artifacts", () => ({
  useArtifacts: () => ({
    setOpen: vi.fn(),
    autoOpen: false,
    autoSelect: false,
    selectedArtifact: null,
    select: vi.fn(),
  }),
}));


describe("MessageGroup reasoning grouping", () => {
  it("keeps legacy reasoning private regardless of phase wording", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-lead-in",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary:
            "这个问题需要先确认赛道边界，否则机会点会太泛。",
        },
      },
      {
        id: "ai-current",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "先拆分候选细分赛道。",
          phase_id: "turn-1:progress:1",
        },
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} keepOpen />,
      {
        locale: "zh-CN",
      },
    );

    const reasoning = screen.getByTestId("process-timeline-event-thinking");
    expect(reasoning).not.toHaveTextContent(
      "这个问题需要先确认赛道边界，否则机会点会太泛。",
    );
    expect(reasoning).toHaveTextContent("先拆分候选细分赛道。");
    expect(reasoning).toHaveClass("text-muted-foreground");
    expect(screen.queryByTitle(/过程回放/)).not.toBeInTheDocument();
  });

  it("does not open a questionnaire for ordinary clarification text inside reasoning steps", () => {
    const message: AIMessage = {
      id: "ai-clarify",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: [
          "先问一个关键问题再动手，避免方向偏了：",
          "",
          "你有偏好的行业方向或资源背景吗？ 比如：",
          "",
          "- 你在某个行业有供应链/技术/渠道资源？",
          "- 关注消费品、B2B SaaS、硬件，还是其他？",
          "- 预算规模和团队能力大致是什么量级？",
          "",
          "一句话告诉我方向，我直接开挖。",
        ].join("\n"),
      },
    };

    renderWithProviders(
      <MessageGroup enableClarificationActions messages={[message]} />,
      {
        locale: "zh-CN",
      },
    );

    expect(
      screen.queryByRole("region", { name: "请回答以下问题" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("更想看哪个行业方向？")).not.toBeInTheDocument();
  });

  it("uses a live status dot without synthetic thinking labels", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "先确认搜索目标。",
      },
      tool_calls: [
        {
          id: "search-1",
          name: "web_search",
          args: { query: "smart sleep market" },
        },
      ],
    };

    renderWithProviders(<MessageGroup messages={[message]} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.queryByTitle(/过程回放/)).not.toBeInTheDocument();
    expect(
      screen.getAllByTestId("process-timeline-event-execution").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("思考中")).not.toBeInTheDocument();

    expect(screen.getByText(/smart sleep market/)).toBeInTheDocument();
    expect(screen.queryByText("思考中")).not.toBeInTheDocument();
  });

  it("groups consecutive tool calls into a collapsible execution summary", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-1",
            name: "web_search",
            args: { query: "laser engraving market 2025" },
          },
        ],
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      {
        locale: "zh-CN",
      },
    );

    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toBeInTheDocument();
    expect(screen.getByText(/laser engraving market 2025/)).toBeInTheDocument();
  });

  it("keeps search results out of the compact main timeline", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-1",
            name: "web_search",
            args: { query: "laser engraving market 2025" },
          },
        ],
      },
      {
        id: "tool-1",
        type: "tool",
        content: JSON.stringify({
          results: [
            {
              title: "OpenClaw GitHub repo",
              url: "https://github.com/openclaw/openclaw",
            },
            { title: "OpenClaw docs", url: "https://openclaw.dev/docs" },
          ],
        }),
        tool_call_id: "search-1",
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      {
        locale: "zh-CN",
      },
    );

    expect(screen.queryByText("已搜索到 2 个网页")).not.toBeInTheDocument();
    expect(screen.queryByText("OpenClaw GitHub repo")).not.toBeInTheDocument();
    expect(screen.queryByText("OpenClaw docs")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toBeInTheDocument();
  });

  it("keeps unknown Action callback text out of the public timeline", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content:
            '先整理报告结构。\n\nAction: ipython({"code":"print(\'write file\')"})\n\n继续检查输出文件。',
        },
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      {
        locale: "zh-CN",
      },
    );

    expect(screen.queryByText("已调用")).not.toBeInTheDocument();
    expect(screen.queryByText(/ipython/)).not.toBeInTheDocument();
    // The raw reasoning trace is now surfaced as a thinking row (streaming
    // UX: what the user saw live stays visible on replay), but only the
    // Thought narration survives — the Action callback body is stripped.
    expect(screen.queryByText("继续检查输出文件。")).not.toBeInTheDocument();
    expect(screen.getByText("先整理报告结构。")).toBeInTheDocument();
    expect(screen.queryByText("执行动作")).not.toBeInTheDocument();
    expect(screen.queryByText("整理调研结果")).not.toBeInTheDocument();
    expect(screen.queryByText(/ipython/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Action:/)).not.toBeInTheDocument();
    expect(screen.queryByText("执行中")).not.toBeInTheDocument();
  });

  it("does not infer a second narration lane from ordinary tool-bearing content", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-read",
        type: "ai",
        content: "我先读取消息组件，再把证据串起来。",
        tool_calls: [
          {
            id: "read-message-group",
            name: "read_file",
            args: { path: "frontend/src/messages/message-group.tsx" },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    expect(
      screen.queryByText("我先读取消息组件，再把证据串起来。"),
    ).not.toBeInTheDocument();
    const executions = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    const execution = executions[0]!;
    expect(execution).toHaveTextContent("message-group.tsx");
    expect(execution).not.toHaveTextContent("查看文件");
    expect(execution).not.toHaveTextContent("执行动作");
    expect(
      screen.queryByTestId("process-timeline-event-thinking"),
    ).not.toBeInTheDocument();
  });

  it("collapses consecutive tool targets into one quiet evidence row", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "ls-1",
            name: "ls",
            args: { path: "src" },
          },
          {
            id: "read-1",
            name: "read_file",
            args: { path: "src/app.tsx" },
          },
          {
            id: "write-1",
            name: "write_file",
            args: { path: "plan.md" },
          },
        ],
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      {
        locale: "zh-CN",
      },
    );

    expect(screen.queryByText("已浏览目录")).not.toBeInTheDocument();
    expect(screen.queryByText("已读取")).not.toBeInTheDocument();
    const executions = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    expect(executions).toHaveLength(1);
    expect(executions[0]).toHaveTextContent("app.tsx");
    expect(executions[0]).not.toHaveTextContent("plan.md");
    expectInlineSteps(executions[0]!, ["src", "app.tsx"]);
    expect(screen.queryByText("已浏览目录")).not.toBeInTheDocument();
    expect(screen.queryByText("已读取")).not.toBeInTheDocument();
  });

  it("keeps crawler transport files out of the conversation lane", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-crawler",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "grep-crawler-cache",
            name: "grep_text",
            args: { path: "working/US10792461B2-full.jsonl" },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages as never} />, {
      locale: "zh-CN",
    });

    expect(screen.queryByText("US10792461B2-full.jsonl")).toBeNull();
  });

  it("reduces shell workarounds to concrete evidence without leaking local paths", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "root-1",
            name: "list_cwd",
            args: { path: "../.." },
          },
          {
            id: "read-group-1",
            name: "read_file",
            args: {
              path: "/Users/example/Public/echo/echo-ai/frontend/src/components/workspace/messages/message-group.tsx",
            },
          },
          {
            id: "read-1",
            name: "read_file",
            args: {
              path: "/Users/example/Public/echo/echo-ai/runtime/protocol/items.py",
            },
          },
          {
            id: "cat-1",
            name: "exec_shell",
            args: {
              command:
                "cat /Users/example/Public/echo/echo-ai/runtime/protocol/items.py",
            },
          },
          {
            id: "copy-1",
            name: "exec_shell",
            args: {
              command:
                "cp /Users/example/Public/echo/echo-ai/runtime/protocol/items.py /tmp/_items_readonly_copy.py",
            },
          },
          {
            id: "read-reducer-1",
            name: "exec_shell",
            args: {
              command:
                "sed -n '1,240p' /Users/example/Public/echo/echo-ai/frontend/src/core/realtime/reducer.ts",
            },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    const executions = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    const execution = executions[0]!;
    expect(execution).toHaveTextContent(
      "message-group.tsx · items.py · reducer.ts",
    );
    expect(execution).not.toHaveTextContent("/Users/");
    expect(execution).not.toHaveTextContent("../..");
    expect(execution).not.toHaveTextContent("cat ");
    expect(execution).not.toHaveTextContent("cp ");
    expect(execution).not.toHaveTextContent("_items_readonly_copy.py");
    // Shell file-read workarounds and concrete read_file calls are folded into
    // one evidence cluster so the transcript stays concise.
    expect(executions).toHaveLength(1);
  });

  it("attributes every execution inside a commentary interval to its visible anchor", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-progress",
        type: "ai",
        content: "我先核对这几个文件。",
        additional_kwargs: {
          public_progress: true,
          timeline_sequence: 1,
        },
      },
      {
        id: "ai-reads",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "read-a",
            name: "read_file",
            args: { path: "src/a.ts" },
            timelineSequence: 2,
          },
          {
            id: "read-b",
            name: "read_file",
            args: { path: "src/b.ts" },
            timelineSequence: 3,
          },
          {
            id: "read-c",
            name: "read_file",
            args: { path: "src/c.ts" },
            timelineSequence: 4,
          },
        ],
      },
      {
        id: "ai-final",
        type: "ai",
        content: "核对完成。",
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    const executions = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    expect(executions).toHaveLength(1);
    expect(executions[0]).toHaveTextContent("a.ts · b.ts · c.ts");
    expectInlineSteps(executions[0]!, ["a.ts", "b.ts", "c.ts"]);
  });

  it("folds mixed-kind execution into one conversational receipt", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-progress",
        type: "ai",
        content: "读取并验证。",
        additional_kwargs: {
          public_progress: true,
          timeline_sequence: 1,
        },
      },
      {
        id: "ai-tools",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "read-a",
            name: "read_file",
            args: { path: "src/a.ts" },
            timelineSequence: 2,
          },
          {
            id: "read-b",
            name: "read_file",
            args: { path: "src/b.ts" },
            timelineSequence: 3,
          },
          {
            id: "run-test",
            name: "exec_shell",
            args: { command: "npm test" },
            timelineSequence: 4,
          },
        ],
      },
      {
        id: "ai-final",
        type: "ai",
        content: "完成。",
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    const executions = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    expect(executions).toHaveLength(1);
    expect(executions[0]).toHaveTextContent("a.ts · b.ts");
    expect(executions[0]).toHaveTextContent("执行了 3 个操作");
  });

  it("never shows realtime tool names as the targets of a web-read run", () => {
    // Realtime command items without their own command argument carry the
    // tool name in ``command``/``tool`` (realtime-tool-compat).
    const webRead = (id: string, name: string, sequence: number) => ({
      id,
      name,
      args: {
        url: "https://example.com",
        command: name,
        tool: name,
        networkAccess: false,
      },
      timelineSequence: sequence,
    });
    const messages: AIMessage[] = [
      {
        id: "ai-web-tools",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "bash-1",
            name: "opencode.bash",
            args: { command: "curl -sI https://example.com" },
            timelineSequence: 1,
          },
          webRead("fetch-1", "fetch_url", 2),
          webRead("fetch-2", "web_fetch", 3),
          webRead("read-1", "platform_read", 4),
        ],
      },
      { id: "ai-final", type: "ai", content: "HTTP 状态码：200" },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    const executions = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    expect(executions).toHaveLength(1);
    expect(executions[0]).toHaveTextContent("执行了 4 个操作");
    expect(executions[0]).not.toHaveTextContent(/operation|platform_read/);
  });

  it("does not render raw shell commands for a single shell tool call", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-shell",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "shell-1",
            name: "exec_shell",
            args: {
              command: "cat ~/.ssh/id_rsa && npm run typecheck",
            },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.getByText("运行")).toBeInTheDocument();
    expect(screen.queryByText(/cat ~\/.ssh\/id_rsa/)).not.toBeInTheDocument();
    expect(screen.queryByText(/npm run typecheck/)).not.toBeInTheDocument();
  });

  it("uses a public fallback for unknown tool names", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-unknown-tool",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "custom-1",
            name: "mcp_secret_probe",
            args: {
              token: "sk-test-should-not-render",
            },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.getByText("执行操作")).toBeInTheDocument();
    expect(screen.queryByText(/mcp_secret_probe/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sk-test/)).not.toBeInTheDocument();
  });

  it("renders capability tools as a localized human action", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-capability-tool",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "capability-1",
            name: "use_capability",
            args: { capability: "deep_research" },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.getByText("使用能力")).toBeInTheDocument();
    expect(screen.getByText("deep_research")).toBeInTheDocument();
    expect(screen.queryByText("use_capability")).not.toBeInTheDocument();
  });

  it("keeps explicit human descriptions for unknown tools", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-described-tool",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "custom-2",
            name: "mcp_custom_bridge",
            args: {
              description: "同步外部任务状态",
            },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.getByText("同步外部任务状态")).toBeInTheDocument();
    expect(screen.queryByText(/mcp_custom_bridge/)).not.toBeInTheDocument();
  });
});

