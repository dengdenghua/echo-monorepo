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


describe("MessageList stalled-run warning", () => {
  test("renders verification-gate failures as an inline actionable banner", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "Edit the code"),
        message("assistant-1", "ai", "Updated the file."),
      ],
      error: new Error(
        "Code changes were produced but no verification step was recorded before final answer.",
      ),
    });

    renderMessageList({ thread });

    expect(
      screen.getByText(/no verification result was produced/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/This reply was interrupted/i),
    ).not.toBeInTheDocument();
  });

  test("distinguishes a verifier failure from missing verification evidence", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "Edit the code"),
        message("assistant-1", "ai", "Updated the file."),
      ],
      error: new Error("Auto verification failed."),
    });

    renderMessageList({ thread });

    expect(
      screen.getByText(/Automatic verification ran and failed/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/no verification result was produced/i),
    ).not.toBeInTheDocument();
  });

  test("keeps a quiet interruption receipt inside the existing process group", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "Inspect the runtime"),
        {
          id: "assistant-1",
          type: "ai",
          content: "",
          additional_kwargs: {
            response_state: "interrupted",
            interrupted_draft: 'str = ""',
          },
          tool_calls: [
            {
              id: "read-1",
              name: "read_file",
              args: { path: "runtime/protocol/items.py" },
            },
          ],
        } as AIMessage,
      ],
    });

    renderMessageList({ thread });

    expect(
      screen.getByText(/This response was interrupted during generation/i),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("process-interrupted-receipt"),
    ).toBeInTheDocument();
    expect(screen.queryByText('str = ""')).not.toBeInTheDocument();
  });

  test("keeps cancelled receipts and an unfinished answer retryable outside the process fold", () => {
    const stopped: AIMessage = { id: "stopped", type: "ai", content: "Partial maintenance answer",
      additional_kwargs: { message_kind: "answer", response_state: "cancelled" } };
    renderMessageList({ thread: mockThread({ messages: [message("q", "human", "Read report"), stopped] }) });
    expect(screen.getByText("Partial maintenance answer")).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "Regenerate response" });
    const listener = vi.fn();
    window.addEventListener("echo:regenerate", listener);
    fireEvent.click(retry);
    window.removeEventListener("echo:regenerate", listener);
    expect(listener).toHaveBeenCalledOnce();
  });

  test("shows the agent avatar when a turn is interrupted before first token", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "Research the market"),
        {
          id: "turn-1-interrupted-receipt",
          type: "ai",
          content: "",
          additional_kwargs: {
            response_state: "interrupted",
            interrupt_reason: "connection closed",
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

    expect(screen.getByAltText("Eve")).toBeInTheDocument();
    expect(
      screen.getByText(/This response was interrupted during generation/i),
    ).toBeInTheDocument();
  });

  test("keeps late process callbacks above the interrupted terminal receipt", () => {
    const agentMetadata = {
      agent_id: "general",
      agent_display_name: "Eve",
    };
    const thread = mockThread({
      messages: [
        message("user-1", "human", "Inspect the runtime"),
        {
          id: "assistant-progress",
          type: "ai",
          content: "Starting the inspection.",
          additional_kwargs: {
            public_progress: true,
            ...agentMetadata,
          },
        } as AIMessage,
        {
          id: "assistant-interrupted",
          type: "ai",
          content: "",
          additional_kwargs: {
            response_state: "interrupted",
            ...agentMetadata,
          },
        } as AIMessage,
        {
          id: "assistant-late-tool",
          type: "ai",
          content: "",
          additional_kwargs: agentMetadata,
          tool_calls: [
            {
              id: "read-late",
              name: "read_file",
              args: { path: "runtime/late.ts" },
            },
          ],
        } as AIMessage,
        {
          id: "tool-late",
          type: "tool",
          content: "late result",
          tool_call_id: "read-late",
        },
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

    const receipt = screen.getByText(
      /This response was interrupted during generation/i,
    );
    expect(receipt).toBeVisible();
    for (const toggle of screen.queryAllByTestId("process-replay-toggle"))
      fireEvent.click(toggle);
    const execution = screen.getByTestId("process-timeline-event-execution");
    expect(execution).toHaveTextContent("late.ts");
    expect(
      execution.compareDocumentPosition(receipt) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByAltText("Eve")).toHaveLength(1);
  });

  test("does not leave an orphan assistant avatar for hidden auto-verification steps", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "continue"),
        {
          id: "ai-verify",
          type: "ai",
          content: "",
          tool_calls: [
            {
              id: "verify-1",
              name: "verification",
              args: {},
            },
          ],
        } as AIMessage,
        {
          id: "tool-verify-1",
          type: "tool",
          content: "verification required",
          tool_call_id: "verify-1",
        },
      ],
    });

    renderMessageList({
      thread,
      currentAgent: {
        name: "general",
        display_name: "Echo",
        avatar_url: "/api/agents/general/avatar",
        icon: null,
      },
    });

    expect(
      screen.queryByText(/verification required/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByAltText("Echo")).not.toBeInTheDocument();
  });

  test("does not leave an orphan assistant avatar for leaked control-only text", () => {
    const thread = mockThread({
      messages: [
        message("user-1", "human", "只读比较两个文件"),
        {
          id: "ai-control-only",
          type: "ai",
          content: "<read_only> </read_only>",
          additional_kwargs: {
            agent_id: "general",
            agent_display_name: "Echo",
          },
        } as AIMessage,
      ],
    });

    renderMessageList({
      thread,
      currentAgent: {
        name: "general",
        display_name: "Echo",
        avatar_url: "/api/agents/general/avatar",
        icon: null,
      },
    });

    expect(screen.queryByText(/read_only/i)).not.toBeInTheDocument();
    expect(screen.queryByAltText("Echo")).not.toBeInTheDocument();
  });

  test("warns only after a loading run stops making visible progress", async () => {
    vi.useFakeTimers();
    try {
      const messages = [
        message("user-1", "human", "Write a report"),
        message("assistant-1", "ai", "Planning"),
      ];
      const thread = mockThread({
        messages,
        streamingMessage: messages[1],
        isLoading: true,
      });

      const onStop = vi.fn(() => new Promise<void>(() => undefined));
      const { rerender } = renderMessageList({ thread, onStop });

      act(() => {
        vi.advanceTimersByTime(MESSAGE_LIST_TIMEOUT_WARNING_MS - 1_000);
      });
      expect(screen.queryByText(/No progress for/)).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(2_000);
      });
      expect(screen.getByText(/No progress for/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      await act(async () => Promise.resolve());
      expect(onStop).toHaveBeenCalledTimes(1);

      rerender(messageListTree({ thread, onStop, isStopping: true }));
      const stoppingButton = screen.getByRole("button", {
        name: "Stopping…",
      });
      expect(stoppingButton).toBeDisabled();
      expect(stoppingButton).toHaveAttribute("aria-busy", "true");
    } finally {
      vi.useRealTimers();
    }
  });

  test("leaves a slow first response to the inline lane instead of a banner", () => {
    vi.useFakeTimers();
    try {
      const messages = [message("user-1", "human", "nihao")];
      const waiting = {
        ...mockThread({ messages, isLoading: true }),
        vitals: {
          phase: "waiting",
          ttftMs: null,
          lastDeltaAgeMs: Infinity,
          sinceActivityMs: Infinity,
          elapsedMs: MESSAGE_LIST_STALL_HINT_MS + 5_000,
          maxDeltaGapMs: 0,
          stalled: false,
        } satisfies StreamVitals,
      };
      const { unmount } = renderMessageList({ thread: waiting });
      act(() => {
        vi.advanceTimersByTime(MESSAGE_LIST_STALL_HINT_MS + 2_000);
      });
      expect(screen.getByTestId("conversation-activity-pulse")).toHaveAttribute(
        "data-first-response-delayed",
        "true",
      );
      expect(screen.queryByText(/no new output for/)).not.toBeInTheDocument();
      unmount();

      // A stream without vitals has no inline wording for the silence, so
      // the banner still speaks up.
      renderMessageList({ thread: mockThread({ messages, isLoading: true }) });
      act(() => {
        vi.advanceTimersByTime(MESSAGE_LIST_STALL_HINT_MS + 2_000);
      });
      expect(screen.getByText(/no new output for/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test("resets the warning timer when streaming content advances", () => {
    vi.useFakeTimers();
    try {
      // Reduced-motion disables the body typewriter (which would otherwise
      // register its own setInterval and pollute the spy count below).
      vi.mocked(window.matchMedia).mockImplementation(
        (query: string) =>
          ({
            matches: true,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          }) as MediaQueryList,
      );
      const intervalSpy = vi.spyOn(window, "setInterval");
      const firstMessages = [
        message("user-1", "human", "Write a report"),
        message("assistant-1", "ai", "Planning"),
      ];
      const firstThread = mockThread({
        messages: firstMessages,
        streamingMessage: firstMessages[1],
        isLoading: true,
      });
      const { rerender } = renderMessageList({ thread: firstThread });

      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      const nextMessages = [
        firstMessages[0]!,
        message("assistant-1", "ai", "Planning\nCollecting sources"),
      ];
      const nextThread = mockThread({
        messages: nextMessages,
        streamingMessage: nextMessages[1],
        isLoading: true,
      });

      rerender(messageListTree({ thread: nextThread }));

      expect(intervalSpy).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.queryByText(/No progress for/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test("streams the body through the typewriter buffer while loading", () => {
    vi.useFakeTimers();
    try {
      // Typewriter enabled (reduced-motion off).
      vi.mocked(window.matchMedia).mockImplementation(
        (query: string) =>
          ({
            matches: false,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          }) as MediaQueryList,
      );

      const user = message("user-1", "human", "hi");
      const partial = message("assistant-1", "ai", "Plan");
      const firstThread = mockThread({
        messages: [user, partial],
        streamingMessage: partial,
        isLoading: true,
      });
      const { rerender } = renderMessageList({ thread: firstThread });

      // The body grows while streaming; the buffer plays back the delta.
      const grown = message(
        "assistant-1",
        "ai",
        "Planning and collecting sources",
      );
      const grownThread = mockThread({
        messages: [user, grown],
        streamingMessage: grown,
        isLoading: true,
      });
      rerender(messageListTree({ thread: grownThread }));

      // The full text is NOT visible yet — the buffer is mid-playback.
      expect(
        screen.queryByText(renderedText("Planning and collecting sources")),
      ).not.toBeInTheDocument();

      // Advancing the ticker drains the buffer to the full body.
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(
        screen.getByText(renderedText("Planning and collecting sources")),
      ).toBeInTheDocument();

      // Stream settles: full text shown immediately, no lingering buffer.
      const settledThread = mockThread({
        messages: [user, grown],
      });
      rerender(messageListTree({ thread: settledThread }));
      expect(
        screen.getByText(renderedText("Planning and collecting sources")),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test("environment-blocked banner offers network authorization", () => {
    const user = message("user-env", "human", "跑一下测试");
    const failed: AIMessage = {
      id: "assistant-env",
      type: "ai",
      content: "我已完成代码修改。",
      additional_kwargs: {
        agent_id: "general",
        agent_display_name: "Eve",
        error: {
          message: "验证命令因环境受限未能执行 (网络不可用)",
          info: {
            failure_kind: "environment",
            disposition: "failed",
            code: "environment_blocked",
          },
        },
      },
    };
    const onAuthorizeNetwork = vi.fn();
    renderMessageList({
      thread: mockThread({
        messages: [user, failed],
        error: new Error("turn failed"),
      }),
      mode: "code",
      locale: "zh-CN",
      onAuthorizeNetwork,
    });

    const commonButton = screen.getByText("授权「常用域名」并重试");
    const fullButton = screen.getByText("授权完整网络并重试");
    expect(commonButton).toBeInTheDocument();
    expect(fullButton).toBeInTheDocument();

    fireEvent.click(commonButton);
    expect(onAuthorizeNetwork).toHaveBeenCalledWith("common");
    fireEvent.click(fullButton);
    expect(onAuthorizeNetwork).toHaveBeenCalledWith("full");
  });
});

test("keeps inline visuals visible when the completed process trace is folded", () => {
  const messages: Message[] = [
    message("user-visual", "human", "解释结构"),
    {
      id: "visual-call",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "show-one",
          name: "show_visual",
          args: {
            title: "结构图",
            code: "<svg><text>Example</text></svg>",
            format: "svg",
          },
        },
      ],
    } as AIMessage,
    {
      id: "visual-result",
      type: "tool",
      tool_call_id: "show-one",
      content: JSON.stringify({
        ok: true,
        kind: "echo.visual.v1",
        visual_id: "one",
        receipt_token: "test-token",
        thread_id: "thread-1",
      }),
    } as Message,
    message("visual-final", "ai", "结构如图。"),
  ];
  renderMessageList({ thread: mockThread({ messages }), locale: "zh-CN" });
  expect(screen.getByTestId("inline-visual")).toBeVisible();
  expect(screen.getByTitle("结构图")).toHaveAttribute(
    "sandbox",
    "allow-scripts",
  );
  for (const toggle of screen.queryAllByTestId("process-replay-toggle")) {
    fireEvent.click(toggle);
    expect(screen.getByTestId("inline-visual")).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByTestId("inline-visual")).toBeVisible();
  }
});
