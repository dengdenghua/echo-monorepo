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
  test("keeps streaming details in the workbench instead of expanding the transcript", () => {
    const oldTrace: AIMessage = {
      id: "assistant-old",
      type: "ai",
      content: "",
      additional_kwargs: {
        public_reasoning_summary: "Inspect the old market request.",
      },
      tool_calls: [
        {
          id: "old-search",
          name: "web_search",
          args: { query: "old market query" },
        },
      ],
    };
    const latestTrace: AIMessage = {
      id: "assistant-latest",
      type: "ai",
      content: "",
      additional_kwargs: {
        public_reasoning_summary:
          "Inspect the actively streaming market request.",
      },
      tool_calls: [
        {
          id: "latest-search",
          name: "web_search",
          args: { query: "active market query" },
        },
      ],
    };
    const messages: Message[] = [
      message("user-old", "human", "first request"),
      oldTrace,
      message("user-latest", "human", "second request"),
      latestTrace,
    ];
    const thread = mockThread({
      messages,
      streamingMessage: latestTrace,
      isLoading: true,
    });

    renderMessageList({ thread });

    // Old trace renders (collapsed) + streaming trace keeps its own row;
    // conversation rows no longer duplicate the global workbench control.
    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByTestId("process-timeline-event-execution").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/old market query/)).not.toBeInTheDocument();
    // The current live process now has its own disclosure as well. Open
    // the collapsed historical trace, leaving the live trace untouched.
    fireEvent.click(screen.getByRole("button", { name: /Process replay/ }));
    expect(screen.getByText(/old market query/)).toBeInTheDocument();
    expect(screen.getAllByText(/active market query/).length).toBeGreaterThan(
      0,
    );
    // Streaming public summaries stay compact; details live in the workbench.
    expect(
      screen.getByText("Inspect the actively streaming market request."),
    ).toBeInTheDocument();
  });

  test("pins the Kimi-style stream tail to only the active answer", () => {
    const assistant = message("assistant-stream", "ai", "正在构建项目概览");
    const activeThread = mockThread({
      messages: [message("user-1", "human", "继续"), assistant],
      streamingMessage: assistant,
      isLoading: true,
    });
    const { container, rerender } = renderMessageList({ thread: activeThread });

    expect(container.querySelectorAll(".kimi-streaming-tail")).toHaveLength(1);

    rerender(
      messageListTree({
        thread: mockThread({ messages: activeThread.messages }),
      }),
    );

    expect(container.querySelector(".kimi-streaming-tail")).toBeNull();
  });

  test("keeps a short tool-backed answer in one stable streaming lane", () => {
    const assistant: AIMessage = {
      id: "assistant-stream",
      type: "ai",
      content: "正在收束结论",
      additional_kwargs: {
        message_kind: "answer",
        agent_id: "general",
        agent_display_name: "Eve",
      },
      tool_calls: [
        {
          id: "read-1",
          name: "read_file",
          args: { path: "runtime/protocol/items.py" },
        },
      ],
    };
    const thread = mockThread({
      messages: [message("user-1", "human", "继续"), assistant],
      streamingMessage: assistant,
      isLoading: true,
    });
    const { container } = renderMessageList({
      thread,
      currentAgent: {
        name: "general",
        display_name: "Eve",
        avatar_url: "/api/agents/general/avatar",
      },
    });

    expect(screen.getAllByText(renderedText("正在收束结论"))).toHaveLength(1);
    expect(container.querySelectorAll(".kimi-streaming-tail")).toHaveLength(1);
    expect(
      screen.getAllByTestId("process-timeline-event-execution").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
  });

  test("keeps the current action visible before the first answer token", () => {
    const activeThread = mockThread({
      messages: [message("user-1", "human", "帮我检查项目")],
      isLoading: true,
    });
    const { rerender } = renderMessageList({
      thread: activeThread,
      mode: "chat",
      liveToolEvents: [
        toolEvent("read_file", {
          id: "read-live",
          status: "running",
          input: { path: "src/app.ts" },
        }),
      ],
    });

    const pulse = screen.getByTestId("conversation-activity-pulse");
    expect(pulse).toHaveTextContent("Read file: app.ts");
    expect(pulse).not.toHaveTextContent("Thinking...");

    rerender(
      messageListTree({
        thread: mockThread({
          messages: [
            ...activeThread.messages,
            message("assistant-progress", "ai", "正在核对 src/app.ts"),
          ],
          isLoading: true,
        }),
        mode: "chat",
        liveToolEvents: [
          toolEvent("read_file", {
            id: "read-live",
            status: "running",
            input: { path: "src/app.ts" },
          }),
        ],
      }),
    );

    expect(screen.getByTestId("conversation-activity-pulse")).toHaveTextContent(
      "Read file: app.ts",
    );

    rerender(
      messageListTree({
        thread: mockThread({ messages: activeThread.messages }),
        mode: "chat",
      }),
    );

    expect(
      screen.queryByTestId("conversation-activity-pulse"),
    ).not.toBeInTheDocument();
  });

  test("does not mark a delivered run red for partial tool failures", () => {
    const messages: Message[] = [
      message("user-1", "human", "Write a research report"),
      message("assistant-1", "ai", "Report artifact generated."),
    ];
    const thread = mockThread({
      messages,
      error: new Error("some web searches failed"),
    });
    const { container } = renderMessageList({
      thread,
      completedAgentOutput: true,
      lastTurnToolEvents: [
        toolEvent("web_search", {
          id: "search-error",
          status: "error",
          input: { query: "source timeout" },
        }),
        toolEvent("write_file", {
          id: "write-final",
          status: "done",
          input: { path: "/tmp/workspace/output/final/report.md" },
        }),
      ],
    });

    expect(
      container.querySelector('[data-turn-marker-status="error"]'),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Report artifact generated.")).toBeInTheDocument();
  });
});

describe("streamingMessageProgressKey", () => {
  test("tracks string growth and same-length tail revisions", () => {
    const first = message("assistant-1", "ai", "A".repeat(300) + "tail-a");
    const grown = message("assistant-1", "ai", "A".repeat(301) + "tail-a");
    const revised = message("assistant-1", "ai", "A".repeat(300) + "tail-b");

    expect(streamingMessageProgressKey(first)).not.toBe(
      streamingMessageProgressKey(grown),
    );
    expect(streamingMessageProgressKey(first)).not.toBe(
      streamingMessageProgressKey(revised),
    );
  });

  test("reads text parts without including image payloads", () => {
    const withImage: Message = {
      id: "assistant-1",
      type: "ai",
      content: [
        { type: "text", text: "hello" },
        { type: "image_url", image_url: "data:image/png;base64,large" },
      ],
    };

    expect(streamingMessageProgressKey(withImage)).toBe("5:hello");
  });
});

describe("MessageList reasoning privacy", () => {
  test("does not expose raw reasoning content when no public summary exists", () => {
    const privateChineseReasoning =
      '\u7528\u6237\u95ee\u6211"\u4f60\u662f\u8c01"\uff0c\u6839\u636e\u6211\u7684\u8eab\u4efd\uff0c\u6211\u5e94\u8be5\u56de\u7b54"\u6211\u662f Echo"\u3002';
    const assistant: AIMessage = {
      id: "assistant-private-reasoning",
      type: "ai",
      content: "\u6211\u662f Echo\u3002",
      additional_kwargs: {
        reasoning_content: [
          privateChineseReasoning,
          'The user asks "who are you".',
          "Per SOUL.md and the hard system rule, I should answer as the current agent persona.",
        ].join("\n"),
      },
    };
    const thread = mockThread({
      messages: [message("user-1", "human", "\u4f60\u662f\u8c01"), assistant],
    });

    renderMessageList({ thread, locale: "zh-CN" });

    expect(screen.getByText("\u6211\u662f Echo\u3002")).toBeInTheDocument();
    expect(screen.queryByText(/用户问我/)).not.toBeInTheDocument();
    expect(screen.queryByText(/SOUL\.md/)).not.toBeInTheDocument();
  });

  test("surfaces a reasoning-only streaming message as a thinking row", () => {
    const leakedReasoning =
      "好的，用户之前发了很长一段关于我是Echo的系统指令，现在又发了当前日期，我应该先判断是否需要工具。";
    const assistant: AIMessage = {
      id: "assistant-reasoning-only",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: leakedReasoning,
      },
    };
    const thread = mockThread({
      messages: [message("user-1", "human", "请只回复收到"), assistant],
      streamingMessage: assistant,
      isLoading: true,
    });

    renderMessageList({ thread, locale: "zh-CN" });

    // Streaming UX: what the user saw live (thinking row) stays visible on
    // replay — raw reasoning is no longer hidden. The row is collapsible
    // and dimmed (inner chain-of-thought), while the pulse still indicates
    // the answer is on its way.
    expect(screen.getByText(/系统指令/)).toBeInTheDocument();
    expect(screen.getByText(/当前日期/)).toBeInTheDocument();
    expect(
      screen.getByTestId("conversation-activity-pulse"),
    ).toBeInTheDocument();
  });

  test("renders explicitly public reasoning summaries without exposing raw reasoning", () => {
    const publicSummary =
      "\u6211\u4f1a\u7b80\u8981\u8bf4\u660e\u8eab\u4efd\u3002";
    const assistant: AIMessage = {
      id: "assistant-public-summary",
      type: "ai",
      content: "\u6211\u662f Echo\u3002",
      additional_kwargs: {
        reasoning_content:
          "Per SOUL.md and the hard system rule, keep this private.",
        public_reasoning_summary: publicSummary,
      },
    };
    const thread = mockThread({
      messages: [message("user-1", "human", "\u4f60\u662f\u8c01"), assistant],
      streamingMessage: assistant,
      isLoading: true,
    });

    renderMessageList({ thread, locale: "zh-CN" });

    expect(
      screen.queryByText(/\u601d\u8003\u8fc7\u7a0b/),
    ).not.toBeInTheDocument();
    expect(screen.getByText(publicSummary)).toBeInTheDocument();
    expect(screen.queryByText(/SOUL\.md/)).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();

    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    const thinkingEvent = screen.getByTestId("assistant-thinking-event");
    // Thinking rows are pill-style badges (rounded-full + border + tinted
    // bg), mirroring the WorkBuddy thinking summary chip.
    expect(thinkingEvent.className).toMatch(/\brounded-full\b/);
    expect(thinkingEvent.className).toMatch(/\bborder\b/);
    expect(thinkingEvent).toHaveAttribute(
      "data-process-event-id",
      "assistant-public-summary",
    );
    fireEvent.click(thinkingEvent);
    expect(opened.at(-1)?.detail).toMatchObject({
      tab: "agent",
      eventId: "assistant-public-summary",
      eventKind: "thinking",
      view: "summary",
      processEvent: {
        kind: "thinking",
        summary: publicSummary,
        detail: publicSummary,
        status: "running",
        count: 1,
      },
    });
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });
});

describe("MessageList output summaries", () => {
  test("keeps intermediate file changes on the process lane until the turn ends", () => {
    const planChange: AIMessage = {
      id: "assistant-plan",
      type: "ai",
      content: `调研计划已写入 plan.md。${"下一步继续核查市场证据。".repeat(30)}`,
      tool_calls: [
        {
          id: "change-plan",
          name: "file_change",
          args: {
            changes: [
              {
                path: "data/workspaces/thread-1/output/final/plan.md",
                op: "create",
                diff: [
                  "--- /dev/null",
                  "+++ b/data/workspaces/thread-1/output/final/plan.md",
                  "@@ -0,0 +1,2 @@",
                  "+# 调研计划",
                  "+继续收集证据",
                ].join("\n"),
              },
            ],
          },
        },
      ],
    };
    const checkpoint: AIMessage = {
      id: "assistant-checkpoint",
      type: "ai",
      content: "我现在核查市场规模与增长预测。",
      additional_kwargs: { public_progress: true },
    };
    const activeSearch: AIMessage = {
      id: "assistant-search",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "search-market",
          name: "web_search",
          args: { query: "智能睡眠市场规模 2025 2026" },
        },
      ],
    };
    const activeMessages: Message[] = [
      message("user-process-change", "human", "调研智能睡眠市场"),
      planChange,
      checkpoint,
      activeSearch,
    ];
    const { rerender } = renderMessageList({
      thread: mockThread({
        messages: activeMessages,
        streamingMessage: activeSearch,
        isLoading: true,
      }),
      locale: "zh-CN",
    });

    expect(screen.queryByText("已完成改动")).not.toBeInTheDocument();
    expect(screen.queryByTestId("output-change-set")).not.toBeInTheDocument();
    const processChange = screen.getByTestId("process-change-summary");
    expect(processChange.className).not.toMatch(/\b(?:rounded|border)\b/);
    expect(processChange.querySelector(".group\\/process-row")).not.toBeNull();
    expect(screen.getByText("plan.md")).toBeInTheDocument();

    const finalAnswer = message(
      "assistant-final",
      "ai",
      "调研已完成，完整结果和计划文件已经交付。",
    );
    const settledMessages = [...activeMessages, finalAnswer];
    rerender(
      messageListTree({
        thread: mockThread({ messages: settledMessages }),
      }),
    );

    expect(screen.getByText("已完成改动")).toBeInTheDocument();
    expect(screen.getByTestId("output-change-set")).toBeInTheDocument();
  });

  test("defers current-turn file summaries until streaming finishes", () => {
    const reportWithChange: AIMessage = {
      id: "assistant-report",
      type: "ai",
      content: `# NAS research report\n\n${"final report paragraph ".repeat(40)}`,
      tool_calls: [
        {
          id: "change-1",
          name: "file_change",
          args: {
            changes: [
              {
                path: "data/workspaces/thread-1/nas_market_research_plan.md",
                op: "update",
                diff: [
                  "--- a/data/workspaces/thread-1/nas_market_research_plan.md",
                  "+++ b/data/workspaces/thread-1/nas_market_research_plan.md",
                  "@@",
                  "-old",
                  "+new",
                  "+another",
                ].join("\n"),
              },
            ],
          },
        },
      ],
    };
    const messages: Message[] = [
      message("user-1", "human", "做一个 nas 调研"),
      reportWithChange,
    ];
    const loadingThread = mockThread({
      messages,
      streamingMessage: reportWithChange,
      isLoading: true,
    });

    const { rerender } = renderMessageList({
      thread: loadingThread,
      locale: "zh-CN",
    });

    expect(
      screen.getByText(renderedText("NAS research report")),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/\u5df2\u7f16\u8f91 1 \u4e2a\u6587\u4ef6/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "data/workspaces/thread-1/nas_market_research_plan.md",
      ),
    ).not.toBeInTheDocument();

    const settledThread = mockThread({ messages });
    rerender(messageListTree({ thread: settledThread }));

    // The completed change set appears only after streaming settles. It is a
    // review surface beneath the answer, separate from tool/thinking rows.
    expect(screen.getByText("已完成改动")).toBeInTheDocument();
    expect(
      screen.getByText(/\u5df2\u7f16\u8f91 1 \u4e2a\u6587\u4ef6/),
    ).toBeInTheDocument();
    expect(screen.getByTestId("output-change-set")).toBeInTheDocument();
    expect(
      screen.getByText("data/workspaces/thread-1/nas_market_research_plan.md"),
    ).toBeInTheDocument();
    const changeSet = screen.getByTestId("output-change-set");
    const feedbackAction = screen.getByRole("button", { name: "好的回复" });
    expect(
      changeSet.compareDocumentPosition(feedbackAction) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

