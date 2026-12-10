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


describe("MessageGroup todo_write rendering", () => {
  it("keeps short live output compact and caps long output", () => {
    expect(getLiveStreamWindowHeight(36)).toBe(36);
    expect(getLiveStreamWindowHeight(127.2)).toBe(128);
    expect(getLiveStreamWindowHeight(260)).toBe(128);
  });

  it("keeps same-phase reasoning on both sides of a tool in causal order", () => {
    const items = groupConsecutiveReasoningSteps([
      {
        id: "reason-before",
        type: "reasoning",
        reasoning: "先检查配置",
        phaseId: "inspect",
      },
      {
        id: "read-config",
        type: "toolCall",
        name: "read_file",
        args: { path: "config.ts" },
        phaseId: "inspect",
      },
      {
        id: "reason-after",
        type: "reasoning",
        reasoning: "配置读取完成，继续核对引用",
        phaseId: "inspect",
      },
    ]);

    expect(items.map((item) => item.type)).toEqual([
      "reasoningGroup",
      "toolCall",
      "reasoningGroup",
    ]);
  });

  it("removes recovery handoff text from public timeline steps", () => {
    const steps = convertToSteps([
      {
        id: "ai-recovery",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary:
            "所有文件读取任务已完成。Resume state: 继续核对剩余证据。",
        },
      } as AIMessage,
    ]);
    expect(
      steps.map((step) => ("reasoning" in step ? step.reasoning : "")),
    ).toEqual(["所有文件读取任务已完成。"]);
  });

  it("attributes reasoning_duration_ms once per message, not per split chunk", () => {
    // A single AI message can carry a long reasoning stream that is cut into
    // several chunks. reasoning_duration_ms is the TOTAL for the whole
    // message; it must be attached to the first chunk only, otherwise every
    // chunk (and any merged group) over-counts the thinking time by the
    // chunk count — e.g. many consecutive "思考了 38.7秒" blocks.
    const message: AIMessage = {
      id: "ai-think-1",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "第一段思考。\n\n第二段思考。\n\n第三段思考。",
        reasoning_duration_ms: 38700,
      },
    };
    const steps = convertToSteps([message]);
    const reasoningSteps = steps.filter(
      (step): step is TimelineItem & { reasoning: string } =>
        "reasoning" in step,
    );
    expect(reasoningSteps.length).toBeGreaterThan(1);
    const durations = reasoningSteps.map((step) => step.durationMs);
    expect(durations[0]).toBe(38700);
    for (let index = 1; index < durations.length; index += 1) {
      expect(durations[index]).toBeUndefined();
    }
  });

  it("hides todo_write tool calls from the execution timeline", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "todo-1",
          name: "todo_write",
          args: {
            todos: JSON.stringify([
              { text: "Confirm task", status: "completed" },
              {
                text: "Check constraints",
                status: "in_progress",
                active_form: "Checking constraints",
              },
              { text: "Output result", status: "pending" },
            ]),
          },
        },
      ],
    };

    renderWithProviders(<MessageGroup messages={[message]} />, {
      locale: "en-US",
    });

    expect(screen.queryByText("Update to-do list")).not.toBeInTheDocument();
    expect(screen.queryByText("Task plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Confirm task")).not.toBeInTheDocument();
    expect(screen.queryByText("Checking constraints")).not.toBeInTheDocument();
    expect(screen.queryByText("Output result")).not.toBeInTheDocument();
    expect(screen.queryByText(/todo_write/)).not.toBeInTheDocument();
  });

  it("hides internal blackboard writes from the public execution timeline", () => {
    const message: AIMessage = {
      id: "ai-blackboard",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "bb-1",
          name: "bb_write",
          args: {
            key: "internal.progress",
            value: "machine-only coordination state",
          },
        },
      ],
    };

    renderWithProviders(<MessageGroup messages={[message]} />, {
      locale: "en-US",
    });

    expect(screen.queryByText(/bb_write/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText("machine-only coordination state"),
    ).not.toBeInTheDocument();
  });

  it("hides auto verification tool calls from restored history", () => {
    const messages: Message[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "verify-1",
            name: "verification",
            args: {},
          },
          {
            id: "read-1",
            name: "read_file",
            args: { path: "notes.md" },
          },
        ],
      },
      {
        id: "tool-verify-1",
        type: "tool",
        content: "verification required",
        tool_call_id: "verify-1",
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "en-US",
    });

    expect(screen.queryByText(/verification/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/verification required/i),
    ).not.toBeInTheDocument();

    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("process-timeline-event-execution"));

    const processEvent = opened.at(-1)?.detail.processEvent;
    expect(processEvent?.summary).not.toBe("Open details");
    expect(processEvent?.summary).toMatch(/notes\.md/);
    expect(processEvent?.detail).toMatch(/notes\.md/);
    expect(screen.queryByText(/verification/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/verification required/i),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/notes\.md/)).toBeInTheDocument();
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

  it("treats auto-verification-only groups as empty", () => {
    const messages: Message[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "verify-1",
            name: "verification",
            args: {},
          },
        ],
      },
      {
        id: "tool-verify-1",
        type: "tool",
        content: "verification required",
        tool_call_id: "verify-1",
      },
    ];

    expect(hasVisibleMessageGroupContent(messages)).toBe(false);

    const { container } = renderWithProviders(
      <MessageGroup messages={messages} />,
      {
        locale: "en-US",
      },
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe("MessageGroup reasoning grouping", () => {
  it("keeps reasoning on both sides of a tool in separate causal disclosures", () => {
    const messages: AIMessage[] = [
      {
        id: "native-thinking",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "深度思考摘要",
          reasoning_duration_ms: 22_800,
          phase_id: "research-phase",
        },
      },
      {
        id: "read-readme",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "read-readme-call",
            name: "read_file",
            args: { path: "README.md" },
          },
        ],
      },
      {
        id: "raw-thinking",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "我需要继续深入，当前阶段信息还不足够。",
          phase_id: "research-phase",
        },
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    expect(
      screen.getAllByTestId("process-timeline-event-thinking"),
    ).toHaveLength(2);
    expect(screen.getByText("README.md")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("thinking-row-toggle"));
    expect(screen.getByTestId("thinking-row-content")).toHaveTextContent(
      "深度思考摘要",
    );
  });

  it("keeps reasoning from different structured phases separate", () => {
    const messages: AIMessage[] = [
      {
        id: "phase-a-thinking",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "第一阶段思考",
          reasoning_duration_ms: 12_000,
          phase_id: "phase-a",
        },
      },
      {
        id: "phase-b-thinking",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "第二阶段思考",
          reasoning_duration_ms: 13_000,
          phase_id: "phase-b",
        },
      },
      {
        id: "phase-tool",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "phase-tool-call",
            name: "web_search",
            args: { query: "phase boundary" },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    expect(
      screen.getAllByTestId("process-timeline-event-thinking"),
    ).toHaveLength(2);
  });

  it("keeps the earlier disclosure open when later same-phase reasoning follows a tool", () => {
    const first: AIMessage = {
      id: "stable-thinking-first",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "先核对第一批证据。",
        reasoning_duration_ms: 11_000,
        phase_id: "stable-phase",
      },
    };
    const nextMessages: AIMessage[] = [
      first,
      {
        id: "stable-search",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "stable-search-call",
            name: "web_search",
            args: { query: "additional evidence" },
          },
        ],
      },
      {
        id: "stable-thinking-second",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "再核对第二批证据。",
          reasoning_duration_ms: 9_000,
          phase_id: "stable-phase",
        },
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup messages={[first]} />,
      { locale: "zh-CN" },
    );
    fireEvent.click(screen.getByTestId("thinking-row-toggle"));
    expect(screen.getByTestId("thinking-row-content")).toHaveAttribute(
      "data-state",
      "open",
    );

    rerender(<MessageGroup messages={nextMessages} />);

    expect(
      screen.getAllByTestId("process-timeline-event-thinking"),
    ).toHaveLength(2);
    expect(screen.getByTestId("thinking-row-content")).toHaveAttribute(
      "data-state",
      "open",
    );
  });

  it("does not echo a public checkpoint as thinking when it carries completed tools", () => {
    const paths = ["a.py", "b.ts", "c.ts", "d.ts"];
    const messages: AIMessage[] = [
      {
        id: "coverage-progress",
        type: "ai",
        content: "四个目标文件均已读取完毕，关键字段一致；下一步整理最终结论。",
        additional_kwargs: {
          public_progress: true,
          progress_sequence: 1,
          timeline_sequence: 5,
        },
        tool_calls: paths.map((path, index) => ({
          id: `read-${index}`,
          name: "read_file",
          args: { path },
          timelineSequence: index + 1,
          type: "tool_call" as const,
        })),
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    expect(screen.getAllByTestId("public-progress-event")).toHaveLength(1);
    const visibleExecution = screen.getByTestId(
      "process-timeline-event-execution",
    );
    expect(visibleExecution).toHaveAttribute("data-process-event-id", "read-3");
    expect(
      screen.queryByTestId("process-timeline-event-thinking"),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("a.py")).not.toBeInTheDocument();
    expectInlineSteps(visibleExecution, paths);
  });

  it("renders identical public summary and checkpoint text only once", () => {
    const checkpoint = "正在读取事件适配器与消息组件，核对时间线顺序。";
    const messages: AIMessage[] = [
      {
        id: "progress-with-summary",
        type: "ai",
        content: checkpoint,
        additional_kwargs: {
          public_progress: true,
          public_reasoning_summary: checkpoint,
        },
        tool_calls: [
          {
            id: "read-adapter",
            name: "read_file",
            args: { path: "realtime-adapter.ts" },
          },
        ],
      },
    ];

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.getAllByText(renderedText(checkpoint))).toHaveLength(1);
    expect(screen.getAllByTestId("public-progress-event")).toHaveLength(1);
    expect(
      screen.queryByTestId("process-timeline-event-thinking"),
    ).not.toBeInTheDocument();
  });

  it("renders public checkpoints inline between thinking and execution", () => {
    const messages: AIMessage[] = [
      {
        id: "progress-1",
        type: "ai",
        content: "已确认流事件按消息、思考和执行三条通道归一化。",
        additional_kwargs: {
          public_progress: true,
          reasoning_content: "inspect the bridge",
          grounding: [
            {
              kind: "source",
              title: "realtime_event_bridge.py",
              path: "runtime/sensing/gateway/realtime_event_bridge.py",
            },
          ],
        },
      },
      {
        id: "progress-2",
        type: "ai",
        content: "进一步确认执行完成后才会开启下一轮公开结论。",
        additional_kwargs: {
          public_progress: true,
          phase_id: "turn-1:progress:2",
          parent_item_id: "read-bridge",
          progress_sequence: 2,
          timeline_sequence: 3,
          reasoning_content: "inspect the reducer",
        },
        tool_calls: [
          {
            id: "read-bridge",
            name: "read_file",
            args: { path: "realtime_event_bridge.py" },
            timelineSequence: 2,
            parentItemId: "progress-1",
            phaseId: "turn-1:progress:1",
          },
        ],
      },
    ];

    const groups = groupMessages(messages, (group) => group);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.type).toBe("assistant:processing");

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    const checkpoints = screen.getAllByTestId("public-progress-event");
    expect(checkpoints).toHaveLength(2);
    expect(checkpoints[0]).toHaveClass(
      "narrative-progress-row",
      "text-foreground",
    );
    expect(checkpoints[0]).not.toHaveClass("text-muted-foreground");
    expect(checkpoints[1]).toHaveAttribute(
      "data-phase-id",
      "turn-1:progress:2",
    );
    expect(checkpoints[1]).toHaveAttribute(
      "data-parent-item-id",
      "read-bridge",
    );
    expect(checkpoints[1]).toHaveAttribute("data-progress-sequence", "2");
    expect(checkpoints[1]).toHaveAttribute("data-timeline-sequence", "3");
    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    fireEvent.click(checkpoints[0]!);
    expect(opened.at(-1)?.detail).toMatchObject({
      eventId: "progress-1",
      eventKind: "thinking",
      view: "summary",
      processEvent: {
        kind: "thinking",
        detail: "已确认流事件按消息、思考和执行三条通道归一化。",
        status: "done",
        count: 1,
      },
    });
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    const groundingTrigger = screen.getByRole("button", {
      name: "参考 realtime_event_bridge.py",
    });
    expect(checkpoints[0]).toContainElement(groundingTrigger);
    expect(screen.queryByText("定向")).not.toBeInTheDocument();
    expect(screen.queryByText("验证")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        renderedText("已确认流事件按消息、思考和执行三条通道归一化。"),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        renderedText("进一步确认执行完成后才会开启下一轮公开结论。"),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toHaveAttribute("data-timeline-sequence", "2");
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).not.toHaveTextContent(/^执行(?:\s|·)/);
  });

  it("keeps representative public progress while bounding a long run", () => {
    const updates = [
      "先确认时间线的数据来源。",
      "第一次读取失败，正在切换路径。",
      "第二次读取仍失败，继续尝试。",
      "已经找到真实仓库位置，开始核对适配层。",
      "适配层已确认，继续检查渲染层。",
      "渲染层证据已齐，准备收束。",
      "全部证据已经完成。",
    ];
    const messages: AIMessage[] = updates.map((content, index) => ({
      id: `progress-${index + 1}`,
      type: "ai",
      content,
      additional_kwargs: {
        public_progress: true,
        progress_sequence: index + 1,
        timeline_sequence: index + 1,
      },
    }));

    renderWithProviders(<MessageGroup messages={messages} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.getAllByTestId("public-progress-event")).toHaveLength(4);
    expect(screen.getByText(renderedText(updates[0]!))).toBeInTheDocument();
    expect(screen.getByText(renderedText(updates[1]!))).toBeInTheDocument();
    expect(screen.getByText(renderedText(updates[4]!))).toBeInTheDocument();
    expect(screen.getByText(renderedText(updates[6]!))).toBeInTheDocument();
    expect(screen.queryByText(updates[2]!)).not.toBeInTheDocument();
    expect(screen.queryByText(updates[3]!)).not.toBeInTheDocument();
    expect(screen.queryByText(updates[5]!)).not.toBeInTheDocument();
  });

  it("deduplicates replayed checkpoints and tool ids in the main transcript", () => {
    const repeatedProgress = "正在读取消息组件，确认时间线的真实渲染顺序。";
    const messages: AIMessage[] = ["progress-a", "progress-b"].map((id) => ({
      id,
      type: "ai",
      content: repeatedProgress,
      additional_kwargs: { public_progress: true },
      tool_calls: [
        {
          id: "read-shared",
          name: "read_file",
          args: { path: "message-group.tsx" },
        },
      ],
    }));

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    expect(screen.getAllByTestId("public-progress-event")).toHaveLength(1);
    expect(
      screen.getAllByTestId("process-timeline-event-execution"),
    ).toHaveLength(1);
    expect(screen.getAllByText(repeatedProgress)).toHaveLength(1);
  });

  it("keeps legacy reasoning summaries compact and private while streaming", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: { public_reasoning_summary: "先扫一遍上下文" },
      },
      {
        id: "ai-2",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "再整理成可执行步骤",
        },
      },
    ];

    renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      {
        locale: "zh-CN",
      },
    );

    const thinkingEvent = screen.getByTestId("process-timeline-event-thinking");
    expect(thinkingEvent).toBeInTheDocument();
    expect(thinkingEvent).not.toHaveTextContent(/^思考过程(?:\s|·)/);
    expect(
      screen.queryByTestId("process-details-trigger"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("live-thinking-stream")).toHaveTextContent(
      "再整理成可执行步骤",
    );
    expect(thinkingEvent).not.toHaveTextContent("先扫一遍上下文");
    expect(thinkingEvent).toHaveClass(
      "text-[13px]",
      "text-muted-foreground",
      "min-h-7",
    );
    expect(thinkingEvent).not.toHaveClass("narrative-progress-row");
    expect(screen.queryByText("01")).not.toBeInTheDocument();
    expect(screen.queryByText("02")).not.toBeInTheDocument();

    const opened: CustomEvent[] = [];
    const handleOpen = (event: Event) => opened.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
    fireEvent.click(thinkingEvent);

    expect(thinkingEvent).not.toHaveTextContent("先扫一遍上下文");
    expect(opened.at(-1)?.detail).toMatchObject({
      eventKind: "thinking",
      view: "summary",
      processEvent: { count: 2 },
    });
    expect(opened.at(-1)?.detail.processEvent.detail).toContain(
      "先扫一遍上下文",
    );
    expect(screen.getByTestId("live-thinking-stream")).toHaveTextContent(
      "再整理成可执行步骤",
    );
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, handleOpen);
  });

});
