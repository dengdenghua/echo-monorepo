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
  it("shows a typewriter window only for private reasoning, then folds after settle", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: { reasoning_content: "Evaluate directory evidence" },
      },
      {
        id: "ai-2",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "Compare configuration evidence",
        },
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    // While streaming: the live window carries the latest thought's full
    // text; the truncated row summary is hidden so text isn't duplicated.
    const stream = screen.getByTestId("live-thinking-stream");
    expect(stream).toHaveClass("live-thinking-window", "ml-4");
    expect(stream).toHaveClass("max-h-32");
    expect(stream).not.toHaveClass("h-32");
    expect(stream).toHaveAttribute(
      "data-height-policy",
      "inner-content-capped-history-frozen",
    );
    expect(stream).toHaveTextContent("Compare configuration evidence");
    expect(screen.getAllByText("Compare configuration evidence")).toHaveLength(
      1,
    );

    // After the stream settles, private reasoning returns to its compact row.
    rerender(<MessageGroup messages={messages as never} />);
    expect(
      screen.queryByTestId("live-thinking-stream"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-thinking"),
    ).toHaveTextContent("Compare configuration evidence");
  });

  it("caps long live thinking without forcing short thoughts to the cap", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-live-thinking-scroll",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "持续生成的深度思考内容".repeat(80),
        },
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    // 长思考不能无限把正文顶下去；短思考也不能被强制撑到 128px。
    const stream = screen.getByTestId("live-thinking-stream");
    expect(stream).toHaveClass("overflow-y-auto", "max-h-32");
    expect(stream).not.toHaveClass("h-32");
    expect(stream).toHaveTextContent("持续生成的深度思考内容");
  });

  it("shrinks a capped live window when its content becomes shorter", () => {
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.testid === "live-thinking-content") {
          return (this.textContent?.length ?? 0) > 40 ? 260 : 36;
        }
        return 0;
      });
    const longMessage: AIMessage = {
      id: "ai-live-thinking-shrink",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "很长的实时推理内容".repeat(40),
      },
    };
    const shortMessage: AIMessage = {
      ...longMessage,
      additional_kwargs: { reasoning_content: "简短结论" },
    };

    try {
      const { rerender } = renderWithProviders(
        <MessageGroup messages={[longMessage] as never} isLoading />,
        { locale: "zh-CN" },
      );
      expect(screen.getByTestId("live-thinking-stream")).toHaveStyle({
        height: "128px",
      });

      rerender(<MessageGroup messages={[shortMessage] as never} isLoading />);
      expect(screen.getByTestId("live-thinking-stream")).toHaveStyle({
        height: "36px",
      });
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it("streams thinking expanded, then collapses it once the turn settles", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-thinking-lifecycle",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "逐步核对证据链".repeat(40),
        },
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    // 流式中：窗口默认展开
    expect(screen.getByTestId("live-thinking-window")).toHaveAttribute(
      "data-state",
      "open",
    );

    // 完成后：窗口收起，思考回到紧凑行，展开区默认折叠
    rerender(<MessageGroup messages={messages as never} />);
    expect(
      screen.queryByTestId("live-thinking-stream"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("thinking-row-content")).toHaveAttribute(
      "data-state",
      "closed",
    );
  });

  it("keeps wording-based internal reasoning muted, collapsed, and markdown-formatted on demand", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-internal-next-step",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: [
            "接下来：pop stash → 跑前端测试/typecheck → 审查代码 diff。",
            "",
            "我需要继续审计任务。刚才已经确认：",
            "",
            "- 基线测试同样失败，不是本次改动引入。",
            "- 工作区改动已经恢复。",
            "",
            "然后读取 `react_loop.py` 继续核对。",
          ].join("\n"),
        },
      },
    ];

    renderWithProviders(<MessageGroup messages={messages as never} />, {
      locale: "zh-CN",
    });

    const row = screen.getByTestId("process-timeline-event-thinking");
    expect(row).not.toHaveClass("narrative-progress-row", "text-foreground");
    expect(row).toHaveClass(
      "text-[13px]",
      "text-muted-foreground",
      "min-h-7",
    );
    expect(screen.getByTestId("thinking-row-content")).toHaveAttribute(
      "data-state",
      "closed",
    );

    fireEvent.click(screen.getByTestId("thinking-row-toggle"));

    const detail = screen.getByTestId("thinking-row-content");
    expect(detail).toHaveAttribute("data-state", "open");
    expect(row).toHaveTextContent("思考过程");
    expect(row).not.toHaveTextContent("接下来：pop stash");
    expect(detail.firstElementChild).toHaveClass("whitespace-pre-wrap");
    expect(detail).toHaveTextContent("基线测试同样失败");
    expect(detail).toHaveTextContent("工作区改动已经恢复");
    expect(detail).toHaveTextContent("react_loop.py");
  });

  it("uses the protocol lane when reasoning and commentary have identical text", () => {
    const sharedText = "接下来检查前端测试，再审查代码差异。";
    const messages: AIMessage[] = [
      {
        id: "ai-private-reasoning",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: sharedText,
        },
      },
      {
        id: "ai-public-commentary",
        type: "ai",
        content: sharedText,
        additional_kwargs: {
          message_kind: "commentary",
          public_progress: true,
        },
      },
    ];

    renderWithProviders(<MessageGroup messages={messages as never} />, {
      locale: "zh-CN",
    });

    const reasoningRow = screen.getByTestId("process-timeline-event-thinking");
    const commentaryRow = screen.getByTestId("public-progress-event");
    expect(reasoningRow).toHaveTextContent(sharedText);
    expect(reasoningRow).toHaveClass("text-[13px]", "text-muted-foreground");
    expect(reasoningRow).not.toHaveClass("narrative-progress-row");
    expect(commentaryRow).toHaveTextContent(sharedText);
    expect(commentaryRow).toHaveClass(
      "narrative-progress-row",
      "text-foreground",
    );
  });

  it("keeps legacy reasoning summaries compact and preserves workbench evidence", () => {
    const messages: AIMessage[] = Array.from({ length: 4 }, (_, index) => ({
      id: `ai-${index + 1}`,
      type: "ai",
      content: "",
      additional_kwargs: {
        public_reasoning_summary: `Latest trace thought ${index + 1}.`,
      },
    }));

    renderWithProviders(
      <MessageGroup messages={messages as never} keepOpen />,
      {
        locale: "en-US",
      },
    );

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("01")).not.toBeInTheDocument();
    expect(screen.queryByText("03")).not.toBeInTheDocument();
    const reasoningTrace = screen.getByTestId(
      "process-timeline-event-thinking",
    );
    expect(reasoningTrace).not.toHaveTextContent("Latest trace thought 1.");
    expect(reasoningTrace).toHaveTextContent("Latest trace thought 4.");
    expect(reasoningTrace).toHaveClass("text-muted-foreground");

    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    fireEvent.click(reasoningTrace);

    expect(reasoningTrace).not.toHaveTextContent("Latest trace thought 1.");
    expect(opened.at(-1)?.detail.processEvent.detail).toContain(
      "Latest trace thought 1.",
    );
    expect(opened.at(-1)?.detail.processEvent.count).toBe(4);
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("keeps compact process rows visually quiet instead of card-like", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-quiet-expanded-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary:
            "第一段足够长，需要展开才能看到完整内容。\n继续说明这一段的细节。",
        },
      },
      {
        id: "ai-quiet-expanded-2",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary:
            "第二段也足够长，需要展开才能看到完整内容。\n继续说明这一段的细节。",
        },
      },
    ];

    const { container } = renderWithProviders(
      <MessageGroup messages={messages} keepOpen />,
      {
        locale: "zh-CN",
      },
    );

    const row = screen.getByTestId("process-timeline-event-thinking");
    expect(row).not.toHaveClass("rounded-md");
    expect(row).not.toHaveClass("border");
    expect(row).not.toHaveClass("bg-muted");
    expect(row).not.toHaveClass("shadow");
    expect(container.querySelector("[data-cot-connector='true']")).toBeNull();
  });

  it("never turns private reasoning tool protocol into public actions", () => {
    const message: AIMessage = {
      id: "ai-search",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: [
          "Let me search for more specific data on this.",
          "<tool_call><function=web_search><parameter=query>AI Agent SMB opportunity</parameter></function></tool_call>",
          "The search results are coming back empty for many of my queries.",
        ].join("\n\n"),
      },
    };

    renderWithProviders(<MessageGroup messages={[message]} keepOpen />, {
      locale: "en-US",
    });

    expect(
      screen.queryByTestId("process-timeline-event-execution"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Thought")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Let me search for more specific data on this."),
    ).not.toBeInTheDocument();

    expect(screen.queryByTitle(/Replay/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("Search sources: AI Agent SMB opportunity"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/web_search/)).not.toBeInTheDocument();
  });

  it("keeps long reasoning compact and sends full evidence to the workbench", () => {
    const hiddenTail = "UNIQUE_NESTED_REASONING_TAIL";
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: `First I will inspect the request and summarize the path before touching the UI. ${"extra context ".repeat(24)} ${hiddenTail}`,
        },
      },
      {
        id: "ai-2",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary:
            "Second I will choose the next interface step.",
        },
      },
    ];

    renderWithProviders(<MessageGroup messages={messages as never} />, {
      locale: "en-US",
    });

    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    fireEvent.click(screen.getByTestId("process-timeline-event-thinking"));

    expect(screen.queryByText("01")).not.toBeInTheDocument();
    expect(screen.queryByText("02")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-thinking"),
    ).not.toHaveTextContent(hiddenTail);
    expect(opened.at(-1)?.detail.processEvent.detail).toContain(hiddenTail);
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("keeps saved steps compact and opens their detail in the workbench", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "First inspect the request.",
        },
      },
      {
        id: "ai-2",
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

    renderWithProviders(<MessageGroup messages={messages as never} />, {
      locale: "en-US",
    });

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("01")).not.toBeInTheDocument();
    expect(screen.getByText(/laser engraving market 2025/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("process-timeline-event-execution"));

    expect(screen.queryByTitle("Hide saved steps")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Clarify task direction"),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/laser engraving market 2025/).length,
    ).toBeGreaterThan(0);
  });

  it("keeps completed code-mode traces concrete without action categories", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "Inspect the user request before editing.",
        },
      },
      {
        id: "ai-2",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-1",
            name: "web_search",
            args: { query: "frontend route structure" },
          },
        ],
      },
    ];

    renderWithProviders(
      <MessageGroup codeMode messages={messages as never} />,
      {
        locale: "en-US",
      },
    );

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    // Explicit public summaries render as compact chronological trace rows.
    expect(
      screen.getByText("Inspect the user request before editing."),
    ).toBeInTheDocument();
    expect(screen.getByText("frontend route structure")).toBeInTheDocument();
    expect(screen.queryByText(/Search sources/)).not.toBeInTheDocument();
  });

  it("keeps a live code-mode trace compact when the same turn becomes historical", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "Inspect the user request before editing.",
        },
      },
      {
        id: "ai-2",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-1",
            name: "web_search",
            args: { query: "frontend route structure" },
          },
        ],
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup codeMode isLoading messages={messages as never} />,
      {
        locale: "en-US",
      },
    );

    expect(screen.queryByTitle(/Replay/)).not.toBeInTheDocument();
    expect(screen.getByText(/frontend route structure/)).toBeInTheDocument();

    rerender(<MessageGroup codeMode messages={messages as never} />);

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTitle("Hide saved steps")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Clarify task direction"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
  });

  it("keeps code-mode traces compact while the turn is live", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "Inspect the user request before editing.",
        },
      },
      {
        id: "ai-2",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-1",
            name: "web_search",
            args: { query: "frontend route structure" },
          },
        ],
      },
    ];

    renderWithProviders(
      <MessageGroup codeMode isLoading messages={messages as never} />,
      {
        locale: "en-US",
      },
    );

    // Explicit public summaries remain visible while the turn is live.
    expect(
      screen.getByText("Inspect the user request before editing."),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Live process")).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Replay/)).not.toBeInTheDocument();
    expect(screen.getByText(/frontend route structure/)).toBeInTheDocument();
  });

  it("shows the current action in chat mode without duplicating the code process strip", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-chat-action",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-chat",
            name: "web_search",
            args: { query: "conversational streaming rhythm" },
          },
        ],
      },
    ];

    renderWithProviders(
      <MessageGroup isLoading messages={messages as never} />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/conversational streaming rhythm/).length,
    ).toBeGreaterThan(0);
  });

  it("keeps a confirmation action compact in the live code timeline", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "ask-1",
            name: "ask_user_question",
            args: { question: "是否继续写入文件？" },
          },
        ],
      },
    ];

    renderWithProviders(
      <MessageGroup codeMode isLoading messages={messages as never} />,
      {
        locale: "zh-CN",
      },
    );

    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toBeInTheDocument();
    expect(screen.queryByText("实时进程")).not.toBeInTheDocument();
  });

  it("renders ask_user_question tool results as a questionnaire", () => {
    const result = {
      ok: true,
      type: "clarification_questionnaire",
      title: "完善需求",
      questions: [
        {
          id: "question_1",
          title: "核心功能是什么？",
          options: ["睡眠监测", "温控"],
          multiple: false,
        },
      ],
    };
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "ask-user-1",
            name: "ask_user_question",
            args: { output: JSON.stringify(result) },
          },
        ],
      },
    ];

    renderWithProviders(
      <MessageGroup enableClarificationActions messages={messages as never} />,
      { locale: "zh-CN" },
    );

    expect(screen.getByLabelText(/补充回答：核心功能是什么？/)).toBeInTheDocument();
  });

  it("keeps only the current frame visible when latest trace is kept open", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "First inspect the request.",
        },
      },
      {
        id: "ai-2",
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
      <MessageGroup messages={messages as never} keepOpen />,
      {
        locale: "en-US",
      },
    );

    expect(screen.queryByTitle("View 2 saved steps")).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Replay/)).not.toBeInTheDocument();
    // Explicit public summaries remain in the current frame.
    expect(screen.getByText("First inspect the request.")).toBeInTheDocument();
    expect(screen.getByText(/laser engraving market 2025/)).toBeInTheDocument();

    expect(
      screen.queryByText("Clarify task direction"),
    ).not.toBeInTheDocument();
  });

});
