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
  test("renders a tool-call message's final team report only once", () => {
    const processingWithReport: AIMessage = {
      id: "team-swarm-report",
      type: "ai",
      content: "最终报告：建议保留当前协作方案。",
      additional_kwargs: { message_kind: "answer" },
      tool_calls: [
        {
          id: "team-swarm-report-call",
          name: "team_swarm",
          args: { message: "整理最终报告" },
        },
        {
          id: "subagent-report-eve",
          name: "subagent",
          args: {
            subagent_id: "general",
            name: "Eve",
            role: "cowork",
            task: "整理最终报告",
            status: "completed",
          },
        },
      ],
    };
    const thread = mockThread({
      messages: [
        message("user-team-report", "human", "整理最终报告"),
        processingWithReport,
      ],
    });

    renderMessageList({
      thread,
      mode: "chat",
      locale: "zh-CN",
      showSenderName: true,
      agentRoster: [{ name: "general", display_name: "Eve", role: "tl" }],
    });

    expect(
      screen.getAllByText("最终报告：建议保留当前协作方案。"),
    ).toHaveLength(1);
    expect(screen.queryByText("Agent 集群")).toBeNull();
  });

  test("shows only compact member states while keeping paired tasks internal", () => {
    renderWithProviders(
      <InlineSubagentCards
        variant="paired"
        settled
        agents={[
          {
            id: "coder",
            name: "Kane",
            role: "cowork",
            status: "done",
            task: "不应出现在群聊里的内部委派任务",
            filesTouchedCount: 0,
            index: 0,
          },
          {
            id: "aoi",
            name: "Zero",
            role: "cowork",
            status: "error",
            task: "另一条不应出现在群聊里的内部委派任务",
            filesTouchedCount: 0,
            index: 1,
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByRole("button", {
        name: /Kane · 已回应 · 查看执行画面/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /Zero · 异常 · 查看执行画面/,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/不应出现在群聊里的内部委派任务/)).toBeNull();
  });

  test("keeps model strategy and token metadata out of the main transcript", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "总结一下"),
        {
          id: "assistant-1",
          type: "ai",
          content: "已完成总结。",
          additional_kwargs: {
            echo: {
              strategy: "react_loop",
              success: true,
              input_tokens: 1200,
              output_tokens: 480,
              duration_ms: 8300,
              rounds: 3,
            },
          },
        } as Message,
      ],
    });

    renderMessageList({ thread, mode: "chat", locale: "zh-CN" });

    expect(screen.getByText("已完成总结。")).toBeInTheDocument();
    expect(
      screen.queryByText(/ReAct|直答|反射|缓存|投票/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/1\.2k|480|8\.3s|rounds|tokens/i),
    ).not.toBeInTheDocument();
  });

  test("copies only visible public assistant text, never raw reasoning", () => {
    const assistant = {
      id: "assistant-private",
      type: "ai",
      content:
        "<details><summary>Thinking</summary>private chain</details><read_only> </read_only>\n<TextBlock>已确认事实。</TextBlock>",
      additional_kwargs: {
        reasoning_content: "PRIVATE_REASONING_DO_NOT_COPY",
      },
    } as unknown as Message;

    expect(messageClipboardText(assistant)).toBe("已确认事实。");

    const reasoningOnly = {
      id: "assistant-reasoning-only",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "PRIVATE_REASONING_DO_NOT_COPY",
      },
    } as unknown as Message;
    expect(messageClipboardText(reasoningOnly)).toBe("");

    const publicSummaryOnly = {
      id: "assistant-public-summary",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "PRIVATE_REASONING_DO_NOT_COPY",
        public_reasoning_summary: "我先核对两个文件。",
      },
    } as unknown as Message;
    expect(messageClipboardText(publicSummaryOnly)).toBe("我先核对两个文件。");

    const untrustedAlias = {
      id: "assistant-untrusted-summary-alias",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_summary: "接下来我会检查配置。",
      },
    } as AIMessage;
    expect(messageClipboardText(untrustedAlias)).toBe("");
  });

  test("shows the assistant avatar before the first model event arrives", () => {
    const thread = mockThread({
      messages: [message("user-1", "human", "分析这两个文件")],
      isLoading: true,
      streamingMessage: null,
    });

    renderMessageList({
      thread,
      currentAgent: {
        name: "general",
        display_name: "Eve",
        avatar_url: "/api/agents/general/avatar",
      },
    });

    expect(
      screen.getByTestId("conversation-activity-pulse"),
    ).toBeInTheDocument();
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
  });

  test("shows the assistant avatar even before the optimistic user row mounts", () => {
    const thread = mockThread({
      messages: [],
      isLoading: true,
      streamingMessage: null,
    });

    renderMessageList({
      thread,
      currentAgent: {
        name: "general",
        display_name: "Eve",
        avatar_url: "/api/agents/general/avatar",
      },
    });

    expect(
      screen.getByTestId("conversation-activity-pulse"),
    ).toBeInTheDocument();
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
  });

  test("keeps waiting status attached to the existing assistant lane", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "继续核对"),
        {
          id: "assistant-progress",
          type: "ai",
          content: "我先核对相关上下文。",
          additional_kwargs: {
            public_progress: true,
            agent_id: "general",
            agent_display_name: "Eve",
          },
        } as AIMessage,
      ],
      isLoading: true,
      streamingMessage: null,
    });

    renderMessageList({
      thread,
      locale: "zh-CN",
      currentAgent: {
        name: "general",
        display_name: "Eve",
        avatar_url: "/api/agents/general/avatar",
      },
    });

    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
    const continuation = screen.getByTestId("assistant-continuation-activity");
    expect(continuation).toHaveClass("ml-11");
    expect(
      screen.getByTestId("conversation-activity-pulse"),
    ).toBeInTheDocument();
  });

  test("shows one avatar across adjacent process and answer groups from the same agent", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "检查两个文件"),
        {
          id: "assistant-progress",
          type: "ai",
          content: "我先核对两个文件。",
          additional_kwargs: {
            public_progress: true,
            agent_id: "general",
            agent_display_name: "Eve",
          },
        } as AIMessage,
        {
          id: "assistant-final",
          type: "ai",
          content: "两个文件的字段定义一致。",
          additional_kwargs: {
            agent_id: "general",
            agent_display_name: "Eve",
          },
        } as AIMessage,
      ],
    });

    renderMessageList({
      thread,
      currentAgent: {
        name: "general",
        display_name: "Eve",
        avatar_url: "/api/agents/general/avatar",
      },
    });

    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
    expect(screen.getByText("我先核对两个文件。")).toBeInTheDocument();
    expect(screen.getByText("两个文件的字段定义一致。")).toBeInTheDocument();
  });

  test("keeps one avatar when final answer identity metadata arrives incomplete", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "检查两个文件"),
        {
          id: "assistant-progress",
          type: "ai",
          content: "我先核对两个文件。",
          additional_kwargs: {
            public_progress: true,
            agent_id: "general",
            agent_display_name: "Eve",
            agent_avatar_url: "/api/agents/general/avatar",
          },
        } as AIMessage,
        message("assistant-final", "ai", "两个文件的字段定义一致。"),
      ],
    });

    const { container } = renderMessageList({ thread });

    expect(
      container.querySelectorAll('button[aria-label$="view member profile"]'),
    ).toHaveLength(1);
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
    expect(screen.getByText("我先核对两个文件。")).toBeInTheDocument();
    expect(screen.getByText("两个文件的字段定义一致。")).toBeInTheDocument();
  });

  test("keeps one evidence cluster inside each conversational interval", () => {
    const agentMetadata = {
      agent_id: "general",
      agent_display_name: "Eve",
    };
    const thread = mockThread({
      messages: [
        message("user-1", "human", "检查结构化时间线"),
        {
          id: "progress-opening",
          type: "ai",
          content: "我先核对前端如何归并三条事件通道。",
          additional_kwargs: {
            public_progress: true,
            timeline_sequence: 1,
            ...agentMetadata,
          },
        } as AIMessage,
        {
          id: "tools-frontend",
          type: "ai",
          content: "",
          additional_kwargs: agentMetadata,
          tool_calls: [
            {
              id: "read-adapter",
              name: "read_file",
              args: { path: "frontend/src/core/threads/realtime-adapter.ts" },
              timelineSequence: 2,
            },
            {
              id: "read-group",
              name: "read_file",
              args: {
                path: "frontend/src/components/workspace/messages/message-group.tsx",
              },
              timelineSequence: 3,
            },
          ],
        } as AIMessage,
        {
          id: "progress-finding",
          type: "ai",
          content: "前端边界已经确认，现在转向服务端事件桥。",
          additional_kwargs: {
            public_progress: true,
            timeline_sequence: 4,
            ...agentMetadata,
          },
        } as AIMessage,
        {
          id: "tools-runtime",
          type: "ai",
          content: "",
          additional_kwargs: agentMetadata,
          tool_calls: [
            {
              id: "read-bridge",
              name: "read_file",
              args: {
                path: "runtime/sensing/gateway/realtime_event_bridge.py",
              },
              timelineSequence: 5,
            },
          ],
        } as AIMessage,
        {
          id: "assistant-final",
          type: "ai",
          content: "三条通道最终按结构化坐标合并。",
          additional_kwargs: agentMetadata,
        } as AIMessage,
      ],
    });

    renderMessageList({
      thread,
      locale: "zh-CN",
      currentAgent: {
        name: "general",
        display_name: "Eve",
        avatar_url: "/api/agents/general/avatar",
      },
    });

    for (const toggle of screen.queryAllByTestId("process-replay-toggle")) {
      if (toggle.getAttribute("aria-expanded") === "false")
        fireEvent.click(toggle);
    }
    const commentary = screen.getAllByTestId("public-progress-event");
    const execution = screen.getAllByTestId("process-timeline-event-execution");
    const answer = screen.getByText("三条通道最终按结构化坐标合并。");

    expect(commentary).toHaveLength(2);
    expect(execution).toHaveLength(2);
    expect(execution[0]).toHaveTextContent(
      "realtime-adapter.ts · message-group.tsx",
    );
    expect(execution[1]).toHaveTextContent("realtime_event_bridge.py");
    expect(
      commentary[0]!.compareDocumentPosition(execution[0]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      execution[0]!.compareDocumentPosition(commentary[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      commentary[1]!.compareDocumentPosition(execution[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      execution[1]!.compareDocumentPosition(answer) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
  });

  test("keeps intent and final fact anchors when compacting a long public timeline", () => {
    const agentMetadata = {
      agent_id: "general",
      agent_display_name: "Eve",
    };
    const messages: Message[] = [message("user-1", "human", "跑一个长任务")];
    for (let index = 0; index < 6; index += 1) {
      messages.push({
        id: `progress-${index}`,
        type: "ai",
        content:
          index === 0
            ? "我先判断任务边界。"
            : index === 5
              ? "已确认关键事实，可以收束。"
              : `中间公开检查点 ${index}`,
        additional_kwargs: {
          public_progress: true,
          timeline_sequence: index * 2 + 1,
          ...agentMetadata,
        },
      } as AIMessage);
      messages.push({
        id: `tool-${index}`,
        type: "ai",
        content: "",
        additional_kwargs: agentMetadata,
        tool_calls: [
          {
            id: `read-${index}`,
            name: "read_file",
            args: { path: `frontend/src/file-${index}.ts` },
            timelineSequence: index * 2 + 2,
          },
        ],
      } as AIMessage);
    }
    messages.push({
      id: "assistant-final",
      type: "ai",
      content: "最终回答。",
      additional_kwargs: agentMetadata,
    } as AIMessage);

    const thread = mockThread({ messages });
    renderMessageList({ thread, locale: "zh-CN" });

    // Completed long traces are intentionally folded by default. Expand the
    // replay before asserting its internal semantic sampling contract.
    fireEvent.click(screen.getByTestId("process-replay-toggle"));

    const commentary = screen.getAllByTestId("public-progress-event");
    const execution = screen.getAllByTestId("process-timeline-event-execution");
    expect(commentary).toHaveLength(4);
    expect(execution.length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("我先判断任务边界。")).toBeInTheDocument();
    expect(screen.getByText("已确认关键事实，可以收束。")).toBeInTheDocument();
    expect(screen.queryByText("中间公开检查点 2")).not.toBeInTheDocument();
    expect(screen.queryByText("中间公开检查点 3")).not.toBeInTheDocument();
    expect(screen.getByText("最终回答。")).toBeInTheDocument();
  });

  test("does not repeat an avatar when visual metadata arrives mid-turn", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "检查文件"),
        {
          id: "assistant-progress",
          type: "ai",
          content: "正在检查。",
          additional_kwargs: {
            public_progress: true,
            agent_id: "general",
            agent_display_name: "Eve",
          },
        } as AIMessage,
        {
          id: "assistant-final",
          type: "ai",
          content: "检查完成。",
          additional_kwargs: {
            agent_id: "general",
            agent_display_name: "Eve",
            agent_avatar_url: "/api/agents/general/avatar-v2",
          },
        } as AIMessage,
      ],
    });

    renderMessageList({
      thread,
      currentAgent: {
        name: "general",
        display_name: "Eve",
        avatar_url: "/api/agents/general/avatar-v1",
      },
    });

    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
  });

  test("shows a new avatar when the speaking agent changes within a turn", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "协作检查"),
        {
          id: "assistant-progress",
          type: "ai",
          content: "Eve 正在核对。",
          additional_kwargs: {
            public_progress: true,
            agent_id: "general",
            agent_display_name: "Eve",
          },
        } as AIMessage,
        {
          id: "assistant-final",
          type: "ai",
          content: "Coder 已完成复核。",
          additional_kwargs: {
            agent_id: "coder",
            agent_display_name: "Coder",
          },
        } as AIMessage,
      ],
    });

    renderMessageList({
      thread,
      showSenderName: true,
      agentRoster: [
        {
          name: "general",
          display_name: "Eve",
          avatar_url: "/api/agents/general/avatar",
        },
        {
          name: "coder",
          display_name: "Coder",
          avatar_url: "/api/agents/coder/avatar",
        },
      ],
    });

    // "coder" is a builtin runtime id, so the persona layer presents it as
    // Kane regardless of the roster's legacy display_name.
    expect(screen.getByAltText("Eve")).toBeInTheDocument();
    expect(screen.getByAltText("Kane")).toBeInTheDocument();
  });

  test("does not render a completed process trace block in chat answers", () => {
    const messages = [
      message("user-1", "human", "What is NAS?"),
      message("assistant-1", "ai", "NAS is network-attached storage."),
    ];
    const thread = mockThread({ messages });

    renderMessageList({
      thread,
      lastTurnToolEvents: [
        toolEvent("read_file", {
          id: "read-1",
          input: { path: "notes/nas.md" },
        }),
      ],
      mode: "chat",
    });

    expect(
      screen.getByText("NAS is network-attached storage."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Open details/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Thinking process/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Read notes\/nas\.md/)).not.toBeInTheDocument();
  });

  test("keeps completed process traces compact even when they are the latest turn", () => {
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
        public_reasoning_summary: "Inspect the latest market request.",
      },
      tool_calls: [
        {
          id: "latest-search",
          name: "web_search",
          args: { query: "latest market query" },
        },
      ],
    };
    const messages: Message[] = [
      message("user-old", "human", "first request"),
      oldTrace,
      message("user-latest", "human", "second request"),
      latestTrace,
    ];
    const thread = mockThread({ messages });

    renderMessageList({ thread });

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("process-timeline-event-execution"),
    ).not.toBeInTheDocument();
    for (const toggle of screen.getAllByTestId("process-replay-toggle"))
      fireEvent.click(toggle);
    const savedStepRows = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    expect(savedStepRows).toHaveLength(2);
    expect(screen.getByText(/old market query/)).toBeInTheDocument();
    // Explicit public summaries render as compact one-line process rows.
    expect(
      screen.getByText("Inspect the old market request."),
    ).toBeInTheDocument();
    expect(screen.getByText(/latest market query/)).toBeInTheDocument();
    expect(
      screen.getByText("Inspect the latest market request."),
    ).toBeInTheDocument();

    fireEvent.click(savedStepRows[0]!);

    expect(screen.getAllByText(/old market query/).length).toBeGreaterThan(0);
    expect(screen.getByText(/latest market query/)).toBeInTheDocument();
  });

});
