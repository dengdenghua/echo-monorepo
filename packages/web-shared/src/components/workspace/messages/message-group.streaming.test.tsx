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


describe("MessageGroup streaming lifecycle", () => {
  it("interleaves thinking, answer, and execution as quiet timeline rows", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-thinking",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "先确认需求和现有上下文",
        },
      },
      {
        id: "ai-answer-and-tool",
        type: "ai",
        content: "我先给你一个方向，同时继续检查实现。",
        tool_calls: [
          {
            id: "read-1",
            name: "read_file",
            args: { path: "src/chat.tsx" },
          },
        ],
      },
    ];
    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    const thinking = screen.getByTestId("process-timeline-event-thinking");
    const answer = screen.getByText(
      renderedText("我先给你一个方向，同时继续检查实现。"),
    );
    const execution = screen.getByTestId("process-timeline-event-execution");

    expect(
      thinking.compareDocumentPosition(answer) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      answer.compareDocumentPosition(execution) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(thinking.className).not.toMatch(/\b(?:border|rounded|bg-)/);
    expect(execution.className).not.toMatch(/\b(?:border|rounded|bg-)/);
    expect(thinking).toHaveAttribute("data-process-event-id", "ai-thinking");
    expect(execution).toHaveAttribute("data-process-event-id", "read-1");

    fireEvent.click(thinking);
    expect(opened.at(-1)?.detail).toMatchObject({
      tab: "agent",
      eventId: "ai-thinking",
      eventKind: "thinking",
      view: "summary",
      processEvent: {
        kind: "thinking",
        summary: "先确认需求和现有上下文",
        detail: "先确认需求和现有上下文",
        status: "done",
        count: 1,
      },
    });
    fireEvent.click(execution);
    expect(opened.at(-1)?.detail).toMatchObject({
      tab: "agent",
      eventId: "read-1",
      eventKind: "execution",
      view: "trace",
      processEvent: {
        kind: "execution",
        status: "running",
        count: 1,
      },
    });

    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("keeps later thinking below the answer it followed", () => {
    // 正文按它产生的时刻落位：早于正文的过程在上，晚于正文的思考在下。
    const messages: AIMessage[] = [
      {
        id: "ai-think-1",
        type: "ai",
        content: "",
        additional_kwargs: { public_reasoning_summary: "先看现有实现" },
      },
      {
        id: "ai-answer",
        type: "ai",
        content: "方向是这样，我继续核对。",
        tool_calls: [
          { id: "read-1", name: "read_file", args: { path: "a.ts" } },
        ],
      },
      {
        id: "ai-think-2",
        type: "ai",
        content: "",
        additional_kwargs: { public_reasoning_summary: "再核对一处调用点" },
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    const answer = screen.getByText(renderedText("方向是这样，我继续核对。"));
    const first = screen.getByText(/先看现有实现/);
    const later = screen.getByText(/再核对一处调用点/);

    // 早于正文的思考在正文之前
    expect(
      first.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // 晚于正文的思考在正文之后，而不是被顶回上方
    expect(
      answer.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("opens right-side process details without leaked protocol or internal blocks", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-thinking",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary:
            "<read_only> </read_only>\n<TextBlock>先确认公开进展</TextBlock>\nAction: read_file\n失败原因：token=super-secret\n<ToolCallBlock>private tool args</ToolCallBlock>",
        },
      },
      {
        id: "ai-tool",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "read-1",
            name: "read_file",
            args: { path: "src/chat.tsx" },
          },
        ],
      },
    ];
    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    expect(
      screen.queryByText(/read_only|ToolCallBlock|read_file/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/super-secret/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("process-timeline-event-thinking"));

    const processEvent = opened.at(-1)?.detail.processEvent;
    expect(processEvent).toMatchObject({
      kind: "thinking",
      summary: expect.stringContaining("先确认公开进展"),
    });
    expect(processEvent?.detail).toContain("先确认公开进展");
    expect(JSON.stringify(processEvent)).not.toMatch(
      /read_only|TextBlock|ToolCallBlock|private tool args|read_file|super-secret/i,
    );

    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("cleans public progress body before rendering it in the main timeline", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-public-progress",
        type: "ai",
        content:
          "<read_only> </read_only>\n<TextBlock>已确认主线展示。</TextBlock>\nAction: read_file\nObservation: token=super-secret",
        additional_kwargs: {
          public_progress: true,
        },
      },
    ];
    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText(/已确认主线展示/)).toBeInTheDocument();
    expect(
      screen.queryByText(/read_only|TextBlock|read_file|Observation/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/super-secret/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("public-progress-event"));
    const processEvent = opened.at(-1)?.detail.processEvent;
    expect(processEvent?.summary).toContain("已确认主线展示");
    expect(JSON.stringify(processEvent)).not.toMatch(
      /read_only|TextBlock|read_file|Observation|super-secret/i,
    );

    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("keeps a thinking checkpoint visible during a long tool run", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-thinking-anchor",
        type: "ai",
        content: "",
        additional_kwargs: { public_reasoning_summary: "先梳理架构边界" },
      },
      {
        id: "ai-long-tool-run",
        type: "ai",
        content: "",
        tool_calls: Array.from({ length: 8 }, (_, index) => ({
          id: `read-${index}`,
          name: "read_file",
          args: { path: `src/file-${index}.ts` },
        })),
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByTestId("process-timeline-event-thinking"),
    ).toHaveAttribute("data-process-event-id", "ai-thinking-anchor");
    const visibleExecutions = screen.getAllByTestId(
      "process-timeline-event-execution",
    );
    expect(visibleExecutions).toHaveLength(1);
    expect(visibleExecutions[0]).toHaveAttribute(
      "data-process-event-id",
      "read-7",
    );
    expect(visibleExecutions[0]).toHaveTextContent(
      "file-5.ts · file-6.ts · file-7.ts +5",
    );

    expectInlineSteps(visibleExecutions[0]!, ["file-0.ts", "file-7.ts"]);
  });

  it("transitions from streaming to completed without losing tool calls", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "search-1",
            name: "web_search",
            args: { query: "test query" },
          },
          {
            id: "read-1",
            name: "read_file",
            args: { path: "notes.md" },
          },
        ],
      },
      {
        id: "tool-1",
        type: "tool",
        content: "search results here",
        tool_call_id: "search-1",
      },
      {
        id: "tool-2",
        type: "tool",
        content: "file content here",
        tool_call_id: "read-1",
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "en-US" },
    );

    expect(screen.getAllByText(/notes\.md/).length).toBeGreaterThan(0);

    rerender(<MessageGroup messages={messages as never} />);

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("process-timeline-event-execution"));
    expect(screen.getAllByText(/test query/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/notes\.md/).length).toBeGreaterThan(0);
  });

  it("keeps public reasoning summaries stable when streaming tokens arrive", () => {
    const makeMessages = (reasoning: string): AIMessage[] => [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: { public_reasoning_summary: reasoning },
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup
        messages={makeMessages("Thinking about phase one")}
        isLoading
      />,
      { locale: "en-US" },
    );

    expect(screen.getByText(/phase one/)).toBeInTheDocument();

    rerender(
      <MessageGroup
        messages={makeMessages("Thinking about phase one and phase two")}
        isLoading
      />,
    );

    expect(screen.getByText(/phase one and phase two/)).toBeInTheDocument();
  });

  it("handles empty message array gracefully", () => {
    const { container } = renderWithProviders(<MessageGroup messages={[]} />, {
      locale: "en-US",
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("shows error state correctly when tool fails during streaming", () => {
    const messages: Message[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "tool-1",
            name: "web_search",
            args: { query: "test" },
          },
        ],
      },
      {
        id: "tool-1",
        type: "tool",
        content: "",
        tool_call_id: "tool-1",
        additional_kwargs: { status: "error", error: "Search failed" },
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "en-US",
    });

    expect(screen.getByText(/test/)).toBeInTheDocument();
  });

  it("code mode live process strip transitions from running to completed", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "read-1",
            name: "read_file",
            args: { path: "test.ts" },
          },
        ],
      },
      {
        id: "tool-read-1",
        type: "tool",
        content: "file content",
        tool_call_id: "read-1",
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup codeMode isLoading messages={messages as never} />,
      { locale: "en-US" },
    );

    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();

    rerender(<MessageGroup codeMode messages={messages as never} />);

    expect(
      screen.getByTestId("interleaved-process-timeline"),
    ).toBeInTheDocument();
  });

  it("keeps private reasoning details stable across streaming updates", () => {
    const makeMessages = (extraText: string): AIMessage[] => [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "First thinking step that is visible.",
        },
      },
      {
        id: "ai-2",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: `Second thinking step. ${extraText}`,
        },
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup messages={makeMessages("Initial")} keepOpen />,
      { locale: "en-US" },
    );

    expect(screen.getAllByText(/Second thinking step/).length).toBeGreaterThan(
      0,
    );
    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    const thinkingRow = screen.getByTestId("process-timeline-event-thinking");
    fireEvent.click(thinkingRow);
    expect(
      screen.getByTestId("process-timeline-event-thinking"),
    ).not.toHaveTextContent("First thinking step");
    expect(opened.at(-1)?.detail.processEvent.detail).toContain(
      "First thinking step",
    );

    rerender(
      <MessageGroup
        messages={makeMessages("Updated with more content")}
        keepOpen
      />,
    );

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-thinking"),
    ).not.toHaveTextContent("First thinking step");
    expect(screen.getAllByText(/Second thinking step/).length).toBeGreaterThan(
      0,
    );
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("groups mixed content + tool calls into processing + assistant groups", () => {
    const longAnswer = [
      "# Summary of findings",
      "",
      "Here is a detailed analysis that exceeds the final-answer threshold.",
      "",
      "1. First point about the research",
      "2. Second point about the data",
      "3. Third point about the conclusion",
      "4. Fourth point with additional context",
      "",
      "This paragraph adds enough length to cross the 320-character threshold ",
      "so the message is treated as a final answer rather than a preamble. ",
      "The distinction matters because final answers render as standalone ",
      "assistant content, while short preambles fold into the process timeline.",
    ].join("\n");

    const message: AIMessage = {
      id: "ai-mixed",
      type: "ai",
      content: longAnswer,
      tool_calls: [
        {
          id: "search-1",
          name: "web_search",
          args: { query: "reference docs" },
        },
      ],
    };

    const groups = groupMessages([message], (g) => g);
    expect(groups.length).toBe(2);
    expect(groups[0]?.type).toBe("assistant:processing");
    expect(groups[1]?.type).toBe("assistant");
    expect(groups[0]?.messages).toContain(message);
    expect(groups[1]?.messages).toContain(message);

    renderWithProviders(
      <MessageGroup messages={groups[0]!.messages} isLoading />,
      {
        locale: "en-US",
      },
    );

    expect(screen.getByText(/reference docs/)).toBeInTheDocument();
  });
});

describe("MessageGroup 紧凑模式叙事保真", () => {
  // 构造 6 轮「意图 → 工具 → 事实」长任务：意图消息的 reasoning 紧跟上一轮
  // 工具调用（iteration 由此递增），事实以 public_progress checkpoint 呈现。
  function buildLongRunMessages(): AIMessage[] {
    const intentMessage = (round: number): AIMessage => ({
      id: `ai-intent-${round}`,
      type: "ai",
      content: "",
      additional_kwargs: {
        public_reasoning_summary: `第 ${round} 轮意图：读取 round-${round}.ts`,
      },
    });
    const toolsMessage = (round: number): AIMessage => ({
      id: `ai-tools-${round}`,
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: `call-${round}`,
          name: "read_file",
          args: { path: `src/round-${round}.ts` },
        },
      ],
    });
    const factMessage = (round: number): AIMessage => ({
      id: `ai-fact-${round}`,
      type: "ai",
      content: `已确认第 ${round} 轮事实`,
      additional_kwargs: { public_progress: true },
    });

    const messages: AIMessage[] = [intentMessage(1), toolsMessage(1)];
    for (let round = 2; round <= 6; round += 1) {
      messages.push(
        intentMessage(round),
        factMessage(round - 1),
        toolsMessage(round),
      );
    }
    messages.push(factMessage(6));
    return messages;
  }

  it("长任务压缩后每轮至少保留一个叙事锚点、最新事实必留", () => {
    renderWithProviders(<MessageGroup messages={buildLongRunMessages()} />, {
      locale: "zh-CN",
    });

    // Public checkpoints remain readable; only execution details fold.
    expect(screen.getAllByTestId("public-progress-event")).toHaveLength(6);
    expect(screen.getByTestId("process-replay-toggle")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    fireEvent.click(screen.getByTestId("process-replay-toggle"));

    // 6 个事实 checkpoint 全部被语义保底（每轮兜底锚点 + 最新事实）
    expect(screen.getAllByTestId("public-progress-event")).toHaveLength(6);
    for (let round = 1; round <= 6; round += 1) {
      expect(
        screen.getByLabelText(`已确认第 ${round} 轮事实`),
      ).toBeInTheDocument();
    }
    // 思考是时间线事件而非状态挂件：每轮意图都留在它发生的位置，
    // 这样成绩单读起来是 思考 → 执行 → 事实 → 思考，而不是一个
    // 永远停在原地的“最新思考”窗口。
    for (let round = 1; round <= 6; round += 1) {
      expect(
        screen.getByText(new RegExp(`第 ${round} 轮意图`)),
      ).toBeInTheDocument();
    }
    expect(
      screen.getAllByTestId("process-timeline-event-thinking"),
    ).toHaveLength(6);
    // 纯过程组没有最终回答，不出现分界
    expect(screen.queryByTestId("final-answer-boundary")).toBeNull();
  });
});

describe("selectCompactTimelineItems 语义保真采样", () => {
  // 手搓 TimelineItem：每轮 intent commentary + 工具 + fact commentary
  function buildRoundItems(withRoles: boolean) {
    const items: TimelineItem[] = [];
    const intents: TimelineItem[] = [];
    const facts: TimelineItem[] = [];
    for (let round = 1; round <= 6; round += 1) {
      const intent: TimelineItem = {
        id: `intent-${round}`,
        type: "commentary",
        step: {
          id: `intent-step-${round}`,
          type: "commentary",
          commentary: `第 ${round} 轮意图`,
          iteration: round,
        },
        ...(withRoles ? { role: "intent" as const } : {}),
      };
      const tool: TimelineItem = {
        id: `tool-${round}`,
        type: "toolCall",
        step: {
          id: `call-${round}`,
          type: "toolCall",
          name: "read_file",
          args: { path: `src/round-${round}.ts` },
          iteration: round,
        },
        ...(withRoles ? { role: "execution" as const } : {}),
      };
      const fact: TimelineItem = {
        id: `fact-${round}`,
        type: "commentary",
        step: {
          id: `fact-step-${round}`,
          type: "commentary",
          commentary: `第 ${round} 轮事实`,
          iteration: round,
        },
        ...(withRoles ? { role: "fact" as const } : {}),
      };
      items.push(intent, tool, fact);
      intents.push(intent);
      facts.push(fact);
    }
    return { items, intents, facts };
  }

  it("每个 iteration 必留 intent 条目、最新 fact 必留，且返回原引用", () => {
    const { items, intents, facts } = buildRoundItems(true);

    const result = selectCompactTimelineItems(items);

    for (const intent of intents) {
      expect(result).toContain(intent);
    }
    expect(result).toContain(facts[5]!);
    // 保底已超额，较早的 fact 不再额外补样
    expect(result).not.toContain(facts[1]!);
    expect(result).not.toContain(facts[2]!);
    // 引用相等：选择器返回原 item，不破坏下游 React memo
    for (const item of result) {
      expect(items).toContain(item);
    }
    expect(result[0]).toBe(items[0]);
  });

  it("role 缺失的旧数据按位置兜底，行为正常", () => {
    const { items, intents, facts } = buildRoundItems(false);

    const result = selectCompactTimelineItems(items);

    // 角色由 assignTimelineRoles 在判定副本上补齐：第 1 轮首个 commentary
    // 推断为 intent，其余轮按位置取首个 commentary 兜底，最新 fact 必留
    for (const intent of intents) {
      expect(result).toContain(intent);
    }
    expect(result).toContain(facts[5]!);
    for (const item of result) {
      expect(items).toContain(item);
    }
  });

  it("短对话（commentary ≤ 4）行为完全不变", () => {
    const items: TimelineItem[] = [];
    const commentaries: TimelineItem[] = [];
    for (let round = 1; round <= 4; round += 1) {
      const commentary: TimelineItem = {
        id: `commentary-${round}`,
        type: "commentary",
        step: {
          id: `commentary-step-${round}`,
          type: "commentary",
          commentary: `进展 ${round}`,
          iteration: round,
        },
        role: round === 1 ? "intent" : "fact",
      };
      commentaries.push(commentary);
      items.push(commentary);
      if (round < 4) {
        items.push({
          id: `tool-${round}`,
          type: "toolCall",
          step: {
            id: `call-${round}`,
            type: "toolCall",
            name: "read_file",
            args: { path: `src/round-${round}.ts` },
            iteration: round,
          },
          role: "execution",
        });
      }
    }

    const result = selectCompactTimelineItems(items);

    for (const commentary of commentaries) {
      expect(result).toContain(commentary);
    }
  });
});

