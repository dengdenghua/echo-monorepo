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
  test("recovers a replayed cluster mission and settles stale running agents", () => {
    const orchestration: AIMessage = {
      id: "orchestration-history",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "run-history",
          name: "run_orchestration",
          args: {
            goal: "对 echo-ai 仓库做深度审计（只读，禁止写任何文件）。后续细节不应挤进卡片。",
          },
        },
      ],
    };
    const mission = deriveSubagentMissionFromMessages([orchestration]);

    expect(mission).toBe("对 echo-ai 仓库做深度审计（只读，禁止写任何文件）。");
    renderWithProviders(
      <InlineSubagentCards
        settled
        mission={mission}
        agents={[
          {
            id: "historic-agent",
            name: "Prism-history",
            role: "reviewer",
            status: "running",
            task: "",
            summary: "ConnectError: upstream connection failed",
            filesTouchedCount: 0,
            index: 0,
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.queryByText("Agent 集群")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /Prism-history.*对 echo-ai 仓库做深度审计.*异常/,
      }),
    ).toBeInTheDocument();
  });

  test.each([true, false])(
    "keeps main narration, delegation and results in order (live=%s)",
    (live) => {
      const user = message("order-user", "human", "审查项目并汇总");
      const intro: AIMessage = {
        id: "order-intro",
        type: "ai",
        content: "先明确审查范围，再请审查员核对实现。",
        additional_kwargs: { public_progress: true },
      };
      const delegate: AIMessage = {
        id: "order-delegate",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "order-call",
            name: "call_agent",
            args: {
              agent_id: "reviewer",
              name: "审查员",
              prompt: "核对实现",
              ...(live
                ? {}
                : { output: { success: true, output: "实现已核对" } }),
            },
          },
        ],
      };
      const after: AIMessage = {
        id: "order-after",
        type: "ai",
        content: "审查已返回，我将核对结论中的依据。",
        additional_kwargs: { public_progress: true },
      };
      const { rerender } = renderMessageList({
        thread: mockThread({
          messages: [user, intro],
          isLoading: true,
          streamingMessage: intro,
        }),
        mode: "chat",
        locale: "zh-CN",
      });
      expect(
        screen.queryByTestId("delegation-timeline-slot"),
      ).not.toBeInTheDocument();
      rerender(
        messageListTree({
          thread: mockThread({
            messages: [user, intro, delegate, after],
            isLoading: live,
            streamingMessage: live ? after : null,
          }),
          mode: "chat",
        }),
      );
      const assertOrder = () => {
        const before = screen.getByText(renderedText(intro.content as string));
        const card = screen.getByRole("button", { name: /^审查员 ·/ });
        const following = screen.getByText(
          renderedText(after.content as string),
        );
        expect(
          before.compareDocumentPosition(card) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(
          card.compareDocumentPosition(following) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(screen.getAllByTestId("delegation-timeline-slot")).toHaveLength(
          1,
        );
      };
      assertOrder();
      if (!live) {
        fireEvent.click(screen.getByTestId("process-replay-toggle"));
        assertOrder();
        fireEvent.click(screen.getByTestId("process-replay-toggle"));
        assertOrder();
      }
    },
  );

  test("collapses large agent clusters to six rows and restores the full list", () => {
    const user = message("user-large-cluster", "human", "并行执行七项检查");
    const processing: AIMessage = {
      id: "ai-large-cluster",
      type: "ai",
      content: "",
      tool_calls: Array.from({ length: 7 }, (_, index) => ({
        id: `delegate-${index + 1}`,
        name: "delegate_agent",
        args: {
          agent_id: `agent-${index + 1}`,
          name: `Agent ${String(index + 1).padStart(2, "0")}`,
          role: "researcher",
          prompt: `执行检查 ${index + 1}`,
        },
      })),
    };

    renderMessageList({
      thread: mockThread({
        messages: [user, processing],
        isLoading: true,
        streamingMessage: processing,
      }),
      mode: "chat",
      locale: "zh-CN",
    });

    expect(
      screen.getByRole("button", { name: /Agent 06/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Agent 07/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "展开其余 1 个智能体" }),
    );
    expect(
      screen.getByRole("button", { name: /Agent 07/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "收起智能体" }));
    expect(
      screen.queryByRole("button", { name: /Agent 07/ }),
    ).not.toBeInTheDocument();
  });

  test("keeps one coherent assistant lane across a long-task lifecycle", () => {
    const agent = {
      name: "general",
      display_name: "Eve",
      avatar_url: "/api/agents/general/avatar",
    };
    const user = message("user-long", "human", "完成一项多阶段市场调研");
    const initialThread = mockThread({
      messages: [user],
      isLoading: true,
    });
    const { rerender } = renderMessageList({
      thread: initialThread,
      mode: "chat",
      locale: "zh-CN",
      currentAgent: agent,
    });

    expect(
      screen.getByTestId("conversation-activity-pulse"),
    ).toBeInTheDocument();
    expect(screen.getByRole("log", { name: "对话消息" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getByRole("log")).toHaveAttribute(
      "aria-relevant",
      "additions",
    );
    expect(screen.getByRole("log")).not.toContainElement(
      screen.getByRole("status"),
    );
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);

    const planning: AIMessage = {
      id: "assistant-plan",
      type: "ai",
      content: "我先确定赛道，再核对市场与竞品证据。",
      additional_kwargs: {
        public_progress: true,
        phase_id: "turn-long:phase-1",
        agent_id: "general",
        agent_display_name: "Eve",
      },
    };
    const searchCall: AIMessage = {
      id: "assistant-search",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "search-long",
          name: "web_search",
          args: { query: "2026 AI mental health market" },
          phaseId: "turn-long:phase-1",
        },
      ],
      additional_kwargs: {
        agent_id: "general",
        agent_display_name: "Eve",
      },
    };
    rerender(
      messageListTree({
        thread: mockThread({
          messages: [user, planning, searchCall],
          isLoading: true,
        }),
        mode: "chat",
        currentAgent: agent,
        liveToolEvents: [
          toolEvent("web_search", {
            id: "search-long",
            status: "running",
            input: { query: "2026 AI mental health market" },
          }),
        ],
      }),
    );

    expect(
      screen.getByText(renderedText("我先确定赛道，再核对市场与竞品证据。")),
    ).toBeInTheDocument();
    expect(screen.getByText("搜索网页")).toBeInTheDocument();
    expect(
      screen.getByTestId("conversation-activity-pulse"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/web_search/)).not.toBeInTheDocument();
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);

    const searchResult = {
      id: "search-result-long",
      type: "tool",
      content: '{"success":true,"count":8}',
      tool_call_id: "search-long",
    } as Message;
    const finalAnswer: AIMessage = {
      id: "assistant-final-long",
      type: "ai",
      content: "调研完成：建议优先进入校园心理健康基础设施赛道。",
      additional_kwargs: {
        agent_id: "general",
        agent_display_name: "Eve",
      },
    };
    rerender(
      messageListTree({
        thread: mockThread({
          messages: [user, planning, searchCall, searchResult, finalAnswer],
        }),
        mode: "chat",
        currentAgent: agent,
        completedAgentOutput: true,
        lastTurnToolEvents: [
          toolEvent("web_search", {
            id: "search-long",
            status: "done",
            input: { query: "2026 AI mental health market" },
            output: { success: true, count: 8 },
          }),
        ],
      }),
    );

    expect(
      screen.getByText("调研完成：建议优先进入校园心理健康基础设施赛道。"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("conversation-activity-pulse"),
    ).not.toBeInTheDocument();
    // Keep the navigable log semantics, but release its queued additions only
    // after the streamed turn has settled.
    expect(screen.getByRole("log")).toHaveAttribute("aria-busy", "false");
    expect(screen.getByRole("log")).toHaveAttribute(
      "aria-relevant",
      "additions",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
  });

  test("keeps hidden user actions out of the document flow", () => {
    const thread = mockThread({
      messages: [message("user-1", "human", "继续")],
    });

    renderMessageList({ thread });

    const editButton = screen.getByRole("button", {
      name: "Edit and resend",
    });
    expect(editButton.parentElement).toHaveClass("absolute", "top-full");
  });

  test("uses team roster avatars for assistant messages without avatar metadata", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "你好"),
        message("assistant-1", "ai", "你好，我是 Eve。"),
      ],
    });

    renderMessageList({
      thread,
      mode: "chat",
      showSenderName: true,
      agentRoster: [
        {
          name: "general",
          display_name: "Eve",
          avatar_url: "/api/agents/general/avatar",
          role: "tl",
        },
      ],
    });

    expect(screen.getByText("Eve")).toBeInTheDocument();
    expect(screen.getByText("Lead")).toBeInTheDocument();
    // The roster avatar_url is honoured, but withAgentAvatarVersion() rewrites
    // the runtime id to its canonical persona id (general -> eve) so one agent
    // never serves two avatar URLs.
    expect(screen.getByAltText("Eve")).toHaveAttribute(
      "src",
      expect.stringContaining("/api/agents/eve/avatar"),
    );
  });

  test("opens the HUD-derived member profile from a main conversation avatar", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "请汇总一下"),
        message("assistant-1", "ai", "我会完成汇总。"),
      ],
    });

    renderMessageList({
      thread,
      mode: "chat",
      showSenderName: true,
      agentRoster: [
        {
          name: "writer",
          display_name: "Luna",
          role: "member",
          description: "负责把多方结论整理成清晰的交付内容。",
          model: "deepseek-v4",
          toolGroups: ["文档", "搜索"],
        },
      ],
    });

    const avatar = screen.getByRole("button", {
      name: "Luna · view member profile",
    });
    fireEvent.pointerDown(avatar, { button: 0, ctrlKey: false });

    expect(screen.getByLabelText("Luna 的成员信息")).toBeInTheDocument();
    expect(
      screen.getByText("负责把多方结论整理成清晰的交付内容。"),
    ).toBeInTheDocument();
    expect(screen.getByText("deepseek-v4")).toBeInTheDocument();
    expect(
      screen.getByText("知识整理与内容沉淀、资料检索与事实核验"),
    ).toBeInTheDocument();
  });

  test("keeps a legacy member reply when its redundant group trace is hidden", () => {
    const thread = mockThread({
      messages: [
        message("user-legacy-group", "human", "你们都在线么"),
        {
          id: "legacy-coder-trace",
          type: "ai",
          content: "",
          tool_calls: [
            {
              id: "legacy-coder-subagent",
              name: "subagent",
              args: {
                subagent_id: "coder",
                name: "coder",
                role: "cowork",
                status: "failed",
                error: "该成员当时未能生成有效回复。",
              },
            },
          ],
        } as AIMessage,
        {
          id: "legacy-coder-message",
          type: "ai",
          content: "我在线。",
          additional_kwargs: {
            agent_id: "coder",
            agent_display_name: "coder",
          },
        } as AIMessage,
      ],
    });

    renderMessageList({
      thread,
      mode: "chat",
      locale: "zh-CN",
      showSenderName: true,
      agentRoster: [
        {
          agent_id: "coder",
          name: "coder",
          display_name: "Kane",
          avatar_url: "/api/agents/coder/avatar",
          role: "member",
        },
      ],
    });

    expect(screen.getByText("我在线。")).toBeInTheDocument();
    expect(screen.queryByText("Agent 集群")).not.toBeInTheDocument();
    expect(screen.queryByText("coder")).not.toBeInTheDocument();
  });

  test("binds a compact status control to each matching agent reply", () => {
    const subagentMessage = (
      id: string,
      name: string,
      status: "completed" | "failed",
    ): AIMessage => ({
      id: `trace-${id}`,
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: `subagent-${id}`,
          name: "subagent",
          args: {
            subagent_id: id,
            name,
            role: "cowork",
            description: "内部委派任务",
            status,
            ...(status === "failed"
              ? { error: "该成员当时未能生成有效回复。" }
              : { summary: `${name} 已完成` }),
          },
        },
      ],
    });
    const reply = (id: string, name: string, content: string): AIMessage => ({
      id: `reply-${id}`,
      type: "ai",
      content,
      additional_kwargs: {
        agent_id: id,
        agent_display_name: name,
      },
    });
    const thread = mockThread({
      messages: [
        message("user-paired", "human", "分别回答"),
        subagentMessage("coder", "Kane", "completed"),
        subagentMessage("aoi", "Zero", "failed"),
        reply("coder", "Kane", "Kane 的实际回答"),
        reply("aoi", "Zero", "⚠️ 该成员当时未能生成有效回复。"),
      ],
    });

    renderMessageList({
      thread,
      mode: "chat",
      locale: "zh-CN",
      showSenderName: true,
      agentRoster: [
        {
          agent_id: "coder",
          name: "coder",
          display_name: "Kane",
          avatar_url: "/api/agents/coder/avatar",
        },
        {
          agent_id: "aoi",
          name: "aoi",
          display_name: "Zero",
          avatar_url: "/api/agents/aoi/avatar",
        },
      ],
    });

    const zeroCard = screen.getByRole("button", {
      name: /Zero · 异常 · 查看执行画面/,
    });
    const zeroReply = screen.getByText("⚠️ 该成员当时未能生成有效回复。");
    expect(
      zeroCard.compareDocumentPosition(zeroReply) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const zeroStrip = screen.getByTestId("agent-task-strip-aoi");
    expect(zeroStrip.querySelector("img")).toBeNull();
    expect(zeroStrip).not.toHaveTextContent("内部委派任务");
    expect(screen.queryByText("Agent 集群")).toBeNull();
    expect(screen.queryByText(/1 个子智能体/)).toBeNull();
    expect(screen.queryByText("2 个子智能体 · 1 已完成 · 1 异常")).toBeNull();
  });

  test("keeps team execution clusters in the right workbench, not the chat", () => {
    const processing: AIMessage = {
      id: "team-swarm-trace",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "team-swarm",
          name: "team_swarm",
          args: { message: "上面中断任务啊" },
        },
        {
          id: "subagent-eve",
          name: "subagent",
          args: {
            subagent_id: "general",
            name: "Eve",
            role: "cowork",
            task: "上面中断任务啊",
            status: "running",
          },
        },
        {
          id: "subagent-zero",
          name: "subagent",
          args: {
            subagent_id: "aoi",
            name: "Zero",
            role: "cowork",
            task: "上面中断任务啊",
            status: "running",
          },
        },
      ],
    };
    const thread = mockThread({
      messages: [
        message("user-team-swarm", "human", "上面中断任务啊"),
        processing,
      ],
      isLoading: true,
      streamingMessage: processing,
    });

    renderMessageList({
      thread,
      mode: "chat",
      locale: "zh-CN",
      showSenderName: true,
      agentRoster: [
        { name: "general", display_name: "Eve" },
        { name: "aoi", display_name: "Zero" },
      ],
    });

    expect(screen.queryByText("Agent 集群")).toBeNull();
    expect(screen.queryByText(/2 个子智能体/)).toBeNull();
    expect(
      screen.queryByText("上面中断任务啊", { selector: "button" }),
    ).toBeNull();
  });

  test("keeps every member's main avatar after replay hides the execution lane", () => {
    const processing: AIMessage = {
      id: "replayed-team-swarm-trace",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "replayed-team-swarm",
          name: "team_swarm",
          args: { message: "请五位成员分别介绍职责" },
        },
        ...[
          ["general", "Eve"],
          ["coder", "Kane"],
          ["desktop_operator", "Raven"],
          ["aoi", "Zero"],
          ["vibe_selling", "Luna"],
        ].map(([id, name]) => ({
          id: `subagent-${id}`,
          name: "subagent",
          args: {
            subagent_id: id,
            name,
            role: "cowork",
            task: "请五位成员分别介绍职责",
            status: "completed",
          },
        })),
      ],
    };
    const members = [
      ["general", "Eve"],
      ["coder", "Kane"],
      ["desktop_operator", "Raven"],
      ["aoi", "Zero"],
      ["vibe_selling", "Luna"],
    ] as const;
    const thread = mockThread({
      messages: [
        message("user-replayed-team", "human", "请五位成员分别介绍职责"),
        processing,
        ...members.map(
          ([id, name]) =>
            ({
              id: `answer-${id}`,
              type: "ai",
              content: `${name} 的职责说明。`,
              additional_kwargs: {
                agent_id: id,
                agent_display_name: name,
                message_kind: "answer",
              },
            }) as AIMessage,
        ),
      ],
    });

    renderMessageList({
      thread,
      mode: "chat",
      locale: "zh-CN",
      showSenderName: true,
      agentRoster: members.map(([id, name]) => ({
        agent_id: id,
        name: id,
        display_name: name,
        avatar_url: `/api/agents/${id}/avatar`,
      })),
    });

    for (const [, name] of members) {
      expect(screen.getByAltText(name)).toBeInTheDocument();
      expect(screen.getByText(`${name} 的职责说明。`)).toBeInTheDocument();
    }
    expect(screen.queryByText("Agent 集群")).toBeNull();
  });

});
