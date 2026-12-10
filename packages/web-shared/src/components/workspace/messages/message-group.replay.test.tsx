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


describe("MessageGroup 最终回答视觉分层", () => {
  const longAnswer = [
    "# 调查结论",
    "",
    "这是一段足够长的最终回答，用于触发最终回答判定阈值。",
    "",
    "1. 第一点结论",
    "2. 第二点结论",
    "3. 第三点结论",
    "4. 第四点结论",
    "",
    "这一段继续补充正文长度，确保超过 320 字符的最终回答阈值，",
    "使该消息被视为最终回答而不是过程旁白，从而在下方独立渲染。",
  ].join("\n");

  const answerMessage: AIMessage = {
    id: "ai-answer-with-tools",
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

  it("流式结束后过程段落与最终回答之间出现分界", () => {
    renderWithProviders(<MessageGroup messages={[answerMessage]} />, {
      locale: "zh-CN",
    });

    expect(screen.getByTestId("final-answer-boundary")).toBeInTheDocument();
  });

  it("流式进行中不渲染分界，避免跳动", () => {
    renderWithProviders(<MessageGroup messages={[answerMessage]} isLoading />, {
      locale: "zh-CN",
    });

    expect(screen.queryByTestId("final-answer-boundary")).toBeNull();
  });
});

describe("MessageGroup 收敛摘要行", () => {
  // 构造两个 phase 的流式任务：phase-1 已完成（含 commentary + 3 个 read_file），
  // phase-2 进行中。公开 commentary 必须保持完整，只有工具活动收敛。
  function buildMultiPhaseMessages(): AIMessage[] {
    return [
      // phase-1: commentary (phase intent) + 3 个 read_file
      {
        id: "ai-phase1-intent",
        type: "ai",
        content: "了解代码结构",
        additional_kwargs: {
          public_progress: true,
          phase_id: "turn-1:progress:1",
        },
      },
      {
        id: "ai-phase1-tools",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "read-1",
            name: "read_file",
            args: { path: "src/auth.ts" },
            phaseId: "turn-1:progress:1",
          },
          {
            id: "read-2",
            name: "read_file",
            args: { path: "src/middleware.ts" },
            phaseId: "turn-1:progress:1",
          },
          {
            id: "read-3",
            name: "read_file",
            args: { path: "src/config.ts" },
            phaseId: "turn-1:progress:1",
          },
        ],
      },
      // phase-2: 进行中
      {
        id: "ai-phase2-intent",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "开始修改代码",
          phase_id: "turn-1:progress:2",
        },
      },
    ];
  }

  it("公开进度保持完整，不生成重复的阶段折叠行", () => {
    renderWithProviders(
      <MessageGroup messages={buildMultiPhaseMessages() as never} isLoading />,
      { locale: "zh-CN" },
    );

    const commentary = screen.getByTestId("public-progress-event");
    expect(commentary).toHaveTextContent("了解代码结构");
    expect(commentary).toHaveClass("narrative-progress-row", "text-foreground");
    expect(screen.queryByTestId("collapsed-history-phase")).toBeNull();
    // 工具自身仍可聚合，不借用公开进度文案充当折叠标题。
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toHaveTextContent("查看了 3 个文件");
  });

  it("展开工具详情不会折叠公开进度", () => {
    renderWithProviders(
      <MessageGroup messages={buildMultiPhaseMessages() as never} isLoading />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByTestId("aggregated-group-toggle"));
    expect(screen.getByTestId("aggregated-group-children")).toHaveAttribute(
      "data-state",
      "open",
    );
    expect(screen.getByTestId("public-progress-event")).toHaveTextContent(
      "了解代码结构",
    );
  });
});

describe("reasoning duration replay", () => {
  it("深度思考按钮只有一次标题，图标不重复朗读", () => {
    const message = {
      id: "ai-deep-thinking-label",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "深入分析需求与执行证据。".repeat(60),
        reasoning_duration_ms: 12_000,
      },
    } as AIMessage;

    renderWithProviders(<MessageGroup messages={[message]} />, {
      locale: "zh-CN",
    });

    const thinkingRow = screen.getByTestId("process-timeline-event-thinking");
    expect(thinkingRow).toHaveAccessibleName(/^深度思考思考了 12\.0s/);
    expect(thinkingRow).not.toHaveAccessibleName(/深度思考.*深度思考/);
  });

  it("回放时显示后端持久化的思考耗时", () => {
    const message = {
      id: "ai-1",
      type: "ai",
      content: "",
      additional_kwargs: {
        reasoning_content: "分析需求",
        reasoning_duration_ms: 3500,
      },
    } as AIMessage;

    renderWithProviders(<MessageGroup messages={[message]} />, {
      locale: "zh-CN",
    });

    const thinkingRow = screen.getByTestId("process-timeline-event-thinking");
    expect(thinkingRow).toHaveTextContent("思考了 3.5s");
  });

  it("不把 provider 的英文计划标签当作公开思考展示", () => {
    const message = {
      id: "ai-provider-heading",
      type: "ai",
      content: "已完成核对。",
      additional_kwargs: {
        reasoning_content:
          "**Planning patent analysis report****Creating detailed task list**",
        public_progress: true,
      },
    } as AIMessage;

    renderWithProviders(<MessageGroup messages={[message]} />, {
      locale: "zh-CN",
    });

    expect(screen.getByText("已完成核对。")).toBeInTheDocument();
    expect(screen.queryByText(/Planning patent analysis report/)).toBeNull();
  });

  it("reasoning_duration_ms 为 0 时不显示耗时", () => {
    const message = {
      id: "ai-1",
      type: "ai",
      content: "",
      additional_kwargs: {
        public_reasoning_summary: "分析需求",
        reasoning_duration_ms: 0,
      },
    } as AIMessage;

    renderWithProviders(<MessageGroup messages={[message]} />, {
      locale: "zh-CN",
    });

    const thinkingRow = screen.getByTestId("process-timeline-event-thinking");
    expect(thinkingRow).not.toHaveTextContent(/思考了/);
  });

  it("缺少 reasoning_duration_ms 时不显示耗时", () => {
    const message = {
      id: "ai-1",
      type: "ai",
      content: "",
      additional_kwargs: {
        public_reasoning_summary: "分析需求",
      },
    } as AIMessage;

    renderWithProviders(<MessageGroup messages={[message]} />, {
      locale: "zh-CN",
    });

    const thinkingRow = screen.getByTestId("process-timeline-event-thinking");
    expect(thinkingRow).not.toHaveTextContent(/思考了/);
  });
});

describe("reasoning live timer from backend timestamp", () => {
  it("starts the live timer from reasoning_started_at", () => {
    vi.useFakeTimers();
    try {
      // 用 public_reasoning_summary 让最后一条 compact timeline item 是
      // reasoningGroup，从而 isCurrentlyThinking=true。reasoning_started_at
      // 指向 3.5 秒前；推进 1.5 秒后首个 interval tick 落在 +1s 处，
      // elapsed = (T0+1s) - (T0-3.5s) = 4.5s，越过 200ms 阈值，应渲染
      // `t.messageGrouping.thinkingDuration` 即「思考了 ...」。
      const message = {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content: "分析需求证据",
          reasoning_started_at: new Date(Date.now() - 3500).toISOString(),
        },
      } as AIMessage;

      renderWithProviders(<MessageGroup messages={[message]} isLoading />, {
        locale: "zh-CN",
      });

      act(() => {
        vi.advanceTimersByTime(1500);
      });

      const thinking = screen.getByTestId("process-timeline-event-thinking");
      expect(thinking).toBeInTheDocument();
      expect(thinking).toHaveTextContent("思考了");
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to Date.now() when reasoning_started_at is missing", () => {
    vi.useFakeTimers();
    try {
      // 旧数据没有 reasoning_started_at，计时器回退到 Date.now()；
      // 推进时间后不崩溃，thinking 行仍可定位。
      const message = {
        id: "ai-1",
        type: "ai",
        content: "",
        additional_kwargs: {
          public_reasoning_summary: "正在分析",
        },
      } as AIMessage;

      renderWithProviders(<MessageGroup messages={[message]} isLoading />, {
        locale: "zh-CN",
      });

      act(() => {
        vi.advanceTimersByTime(1500);
      });

      expect(
        screen.getByTestId("process-timeline-event-thinking"),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a live execution output window while running, folds after settle", () => {
    const messages: AIMessage[] = [
      {
        id: "ai-exec",
        type: "ai",
        content: "",
        tool_calls: [
          {
            id: "tc-exec",
            name: "npm test",
            args: {
              command: "npm test",
              output: "PASS test1\nPASS test2\nrunning...",
            },
            type: "tool_call",
          },
        ],
      },
    ];

    const { rerender } = renderWithProviders(
      <MessageGroup messages={messages as never} isLoading />,
      { locale: "en-US" },
    );

    // While running: live stdout typewriter window is visible.
    const stream = screen.getByTestId("live-exec-stream");
    expect(stream).toHaveTextContent("PASS test1");

    // Once settled: window folds away, summary row remains.
    rerender(<MessageGroup messages={messages as never} />);
    expect(screen.queryByTestId("live-exec-stream")).not.toBeInTheDocument();
  });
});

describe("conversation detail level (对话细节级别)", () => {
  const SETTINGS_KEY = "echo.local-settings";

  function seedDetailLevel(level: "low" | "medium" | "high") {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ display: { conversation_detail_level: level } }),
    );
  }

  function detailMessages(): Message[] {
    return [
      {
        id: "ai-think",
        type: "ai",
        content: "",
        additional_kwargs: {
          reasoning_content:
            "权衡:用户可能期望方案 A 更快落地,但方案 B 在长期维护上更稳妥。" +
            "如果选择 A,后续扩展需要重构,模块边界需要重新设计,测试也要补齐。" +
            "如果选择 B,首轮开发成本更高,但后续每次迭代都会更省力,风险更低。" +
            "综合团队当前节奏、交付压力与长期可维护性,还需要再权衡一次," +
            "不能因为交付压力就草率决定,至少要把两边的隐性成本都列清楚。",
        },
      } as AIMessage,
      {
        id: "ai-tool",
        type: "ai",
        content: "",
        tool_calls: [
          { id: "tc-1", name: "read_file", args: { path: "src/a.ts" } },
        ],
      } as AIMessage,
      {
        id: "ai-final",
        type: "ai",
        content: "最终结果:已读取 src/a.ts 并确认结构。",
      } as AIMessage,
    ];
  }

  it("low hides thinking/tool rows (process lane empty)", () => {
    seedDetailLevel("low");
    renderWithProviders(<MessageGroup messages={detailMessages()} />, {
      locale: "zh-CN",
    });

    expect(
      screen.queryByTestId("process-timeline-event-thinking"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("process-timeline-event-execution"),
    ).not.toBeInTheDocument();
    // No thinking/execution/commentary rows survive in the process lane.
    const lanes = screen.queryAllByTestId("interleaved-process-timeline");
    for (const lane of lanes) {
      expect(lane.textContent ?? "").toBe("");
    }
  });

  it("high shows thinking/tool rows but keeps private thinking collapsed", () => {
    seedDetailLevel("high");
    renderWithProviders(<MessageGroup messages={detailMessages()} />, {
      locale: "zh-CN",
    });

    // Thinking + execution rows are visible.
    expect(
      screen.getByTestId("process-timeline-event-thinking"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("process-timeline-event-execution"),
    ).toBeInTheDocument();
    // Even high detail keeps private reasoning closed until the user asks;
    // public progress is already rendered separately as normal prose.
    expect(screen.getByTestId("thinking-row-content")).toHaveAttribute(
      "data-state",
      "closed",
    );
    fireEvent.click(screen.getByTestId("thinking-row-toggle"));
    expect(screen.getByTestId("thinking-row-content")).toHaveAttribute(
      "data-state",
      "open",
    );
    expect(
      screen.getByTestId("thinking-row-content").firstElementChild,
    ).toHaveClass("ml-4");
  });

  it("high still folds a large aggregate until the user expands it", () => {
    seedDetailLevel("high");
    const messages: Message[] = [
      {
        id: "ai-large-tool-run",
        type: "ai",
        content: "",
        tool_calls: Array.from({ length: 9 }, (_, index) => ({
          id: `read-${index + 1}`,
          name: "read_file",
          args: { path: `src/file-${index + 1}.ts` },
        })),
      } as AIMessage,
    ];

    renderWithProviders(<MessageGroup messages={messages} />, {
      locale: "zh-CN",
    });

    expect(screen.getByTestId("aggregated-group-children")).toHaveAttribute(
      "data-state",
      "closed",
    );
    fireEvent.click(screen.getByTestId("aggregated-group-toggle"));
    expect(screen.getByTestId("aggregated-group-children")).toHaveAttribute(
      "data-state",
      "open",
    );
  });

  it("medium keeps rows visible but collapses the thinking detail (default)", () => {
    seedDetailLevel("medium");
    renderWithProviders(<MessageGroup messages={detailMessages()} />, {
      locale: "zh-CN",
    });

    expect(
      screen.getByTestId("process-timeline-event-thinking"),
    ).toBeInTheDocument();
    // Medium collapses the detail by default (Radix keeps the node in the
    // DOM but marks it closed + hidden).
    expect(screen.getByTestId("thinking-row-content")).toHaveAttribute(
      "data-state",
      "closed",
    );
  });
});
