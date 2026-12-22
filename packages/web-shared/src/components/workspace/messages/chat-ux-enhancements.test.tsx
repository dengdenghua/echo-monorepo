import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AGENT_WORKBENCH_OPEN_EVENT } from "@/components/workspace/agent-workbench-events";
import { exportMessagesToMarkdown } from "@/core/messages/export-markdown";
import { renderWithProviders } from "@/test/harness";
import {
  buildTurnSearchItems,
  ConversationUtilityBar,
} from "./conversation-utility-bar";
import { SegmentedReasoningPanel } from "./segmented-reasoning-panel";
import { SelectionQuotePopover } from "./selection-quote-popover";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Chat UX enhancements (P1+P2+P3)", () => {
  it("SegmentedReasoningPanel expands inline while preserving workbench click", () => {
    const opened: CustomEvent[] = [];
    const listener = (e: Event) => opened.push(e as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, listener);

    renderWithProviders(
      <SegmentedReasoningPanel
        publicThinkingSummary={"Step 1: inspect AST\nStep 2: patch bug"}
        isLoading={false}
        messageId="msg-r1"
      />,
    );

    fireEvent.click(screen.getByTestId("assistant-thinking-event"));
    expect(opened.length).toBe(1);

    fireEvent.click(screen.getByTestId("assistant-thinking-inline-toggle"));
    expect(screen.getByTestId("assistant-thinking-inline-body")).toHaveTextContent(
      "Step 1: inspect AST",
    );
    window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, listener);
  });

  it("exports conversation messages cleanly to Markdown", () => {
    const md = exportMessagesToMarkdown(
      [
        { id: "1", type: "human", content: "怎么优化流式输出？" },
        { id: "2", type: "ai", content: "建议使用 rAF 合批与 Shiki 缓存。" },
      ],
      { title: "流式优化讨论", threadId: "thr-123" },
    );
    expect(md).toContain("# 流式优化讨论");
    expect(md).toContain("> Thread: `thr-123`");
    expect(md).toContain("## 用户");
    expect(md).toContain("怎么优化流式输出？");
    expect(md).toContain("## 助手");
    expect(md).toContain("建议使用 rAF 合批与 Shiki 缓存。");
  });

  it("ConversationUtilityBar searches turns, navigates matches and displays vitals", () => {
    const onSelectTurn = vi.fn();
    const messageTurns = [
      { key: "human:1", groupIndexes: [0] },
      { key: "human:2", groupIndexes: [1] },
    ];
    const groupedMessages = [
      { key: "human:1", messages: [{ id: "m1", type: "human" as const, content: "检查 alpha 模块" }] },
      { key: "human:2", messages: [{ id: "m2", type: "human" as const, content: "继续检查 alpha 性能" }] },
    ];
    const turns = buildTurnSearchItems(messageTurns, groupedMessages as never);
    expect(turns).toHaveLength(2);

    renderWithProviders(
      <ConversationUtilityBar
        threadId="thr-1"
        messages={[
          { id: "m1", type: "human", content: "检查 alpha 模块" },
          { id: "m2", type: "ai", content: "alpha 已定位" },
        ]}
        messageTurns={messageTurns}
        groupedMessages={groupedMessages as never}
        vitals={{
          phase: "streaming",
          ttftMs: 600,
          lastDeltaAgeMs: 100,
          sinceActivityMs: 100,
          elapsedMs: 3200,
          maxDeltaGapMs: 200,
          stalled: false,
        }}
        onSelectTurn={onSelectTurn}
      />,
    );

    const vitalsPill = screen.getByTestId("stream-vitals-pill");
    expect(vitalsPill).toHaveTextContent("首字 0.6s");
    expect(vitalsPill).toHaveTextContent("用时 3.2s");

    fireEvent.click(screen.getByRole("button", { name: "搜索当前对话" }));
    fireEvent.change(screen.getByLabelText("搜索对话关键词"), {
      target: { value: "alpha" },
    });
    expect(screen.getByText("1 / 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一处" }));
    expect(onSelectTurn).toHaveBeenCalledWith("human:2");
  });

  it("ConversationUtilityBar highlights matching text nodes with <mark> inside the message log", () => {
    renderWithProviders(
      <div data-message-scroll-root="true">
        <div role="log">
          <p>检查 alpha 模块与 beta 服务</p>
        </div>
        <ConversationUtilityBar
          threadId="thr-hl"
          messages={[{ id: "m1", type: "human", content: "检查 alpha 模块与 beta 服务" }]}
          messageTurns={[{ key: "human:1", groupIndexes: [0] }]}
          groupedMessages={[
            {
              key: "human:1",
              messages: [{ id: "m1", type: "human" as const, content: "检查 alpha 模块与 beta 服务" }],
            },
          ] as never}
          onSelectTurn={vi.fn()}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "搜索当前对话" }));
    fireEvent.change(screen.getByLabelText("搜索对话关键词"), {
      target: { value: "alpha" },
    });
    const mark = document.querySelector("mark[data-echo-search-hit]");
    expect(mark).not.toBeNull();
    expect(mark?.textContent).toBe("alpha");
    expect(mark).toHaveAttribute("data-echo-search-active", "true");

    fireEvent.click(screen.getByRole("button", { name: "关闭对话搜索" }));
    expect(document.querySelector("mark[data-echo-search-hit]")).toBeNull();
  });

  it("SelectionQuotePopover floats on selection and emits quote & side-question events", () => {
    const quotes: CustomEvent[] = [];
    const sides: CustomEvent[] = [];
    const onQuote = (e: Event) => quotes.push(e as CustomEvent);
    const onSide = (e: Event) => sides.push(e as CustomEvent);
    window.addEventListener("echo:quote-message", onQuote);
    window.addEventListener("echo:side-question", onSide);

    const { container } = renderWithProviders(
      <div data-message-scroll-root="true">
        <p data-testid="selectable">关键性能瓶颈位于 Shiki 重排</p>
        <SelectionQuotePopover threadId="thr-sel" allowSideQuestion />
      </div>,
    );
    const node = screen.getByTestId("selectable").firstChild!;
    const root = container.querySelector('[data-message-scroll-root="true"]')!;
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue({
      top: 0,
      left: 0,
      width: 600,
      height: 400,
      bottom: 400,
      right: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "Shiki 重排",
      getRangeAt: () =>
        ({
          commonAncestorContainer: node,
          getBoundingClientRect: () => ({
            top: 120,
            left: 100,
            width: 80,
            height: 20,
            bottom: 140,
            right: 180,
          }),
        }) as unknown as Range,
      removeAllRanges: vi.fn(),
    } as unknown as Selection);

    fireEvent.mouseUp(document);
    expect(screen.getByTestId("selection-quote-popover")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "引用" }));
    expect(quotes.at(-1)?.detail).toEqual({
      threadId: "thr-sel",
      text: "Shiki 重排",
    });

    // Re-open selection popover for side question
    fireEvent.mouseUp(document);
    fireEvent.click(screen.getByRole("button", { name: "追问" }));
    expect(sides.at(-1)?.detail).toEqual({
      threadId: "thr-sel",
      text: "Shiki 重排",
    });

    window.removeEventListener("echo:quote-message", onQuote);
    window.removeEventListener("echo:side-question", onSide);
  });
});
