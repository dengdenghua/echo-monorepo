import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Message } from "@/core/api/types";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";
import { visibleConversationMessages } from "@/core/threads/background-resume";
import { RETRY_PENDING_MESSAGE_EVENT } from "@/core/threads/optimistic-messages";
import { emptyVitals } from "@/core/realtime/stream-vitals";
import { consumePendingNewSession, writePendingNewSession } from "@/core/threads/pending-new-session";
import { toast } from "sonner";
import { useRealtimeSubmit } from "./use-realtime-submit";

import {
  useConversationTurnSenders,
  useDirectTurnSenders,
  usePendingNewSessionSend,
} from "./use-turn-lifecycle";
import type { RealtimeThread } from "./realtime-page-types";

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({ locale: "zh-CN" }),
}));

const messages: Message[] = [
  { id: "request-1", type: "human", content: "生成自行车动画" },
  { id: "partial-1", type: "ai", content: "已完成链条建模。" },
];

function setup(
  overrides: {
    messages?: Message[];
    isLoading?: boolean;
    readyForMutations?: boolean;
  } = {},
) {
  const props = {
    threadId: "thread-1",
    isLoading: false,
    readyForMutations: true,
    sendMessage: vi.fn(),
    markSidebarThreadRunning: vi.fn(),
    messages,
    ...overrides,
  };
  const hook = renderHook((input) => useDirectTurnSenders(input), {
    initialProps: props,
  });
  return { ...hook, props };
}

describe("shared task recovery", () => {
  it("drops an approval hand-off only after reconnecting", () => {
    const sendMessage = vi.fn();
    const markSidebarThreadRunning = vi.fn();
    const info = vi.spyOn(toast, "info").mockImplementation(() => "");
    vi.useFakeTimers();
    try {
      writePendingNewSession("确认生成文件");
      const { rerender } = renderHook((readyForMutations: boolean) =>
        usePendingNewSessionSend({
          threadId: "fresh", isNewThread: true, readyForMutations,
          sendMessage, markSidebarThreadRunning,
        }), { initialProps: false },
      );
      act(() => { vi.runOnlyPendingTimers(); });
      expect(info).not.toHaveBeenCalled();
      rerender(true);
      act(() => { vi.runOnlyPendingTimers(); });
      expect(info).toHaveBeenCalledWith(expect.stringContaining("手动确认"));
      expect(sendMessage).not.toHaveBeenCalled();
      expect(markSidebarThreadRunning).not.toHaveBeenCalled();
      expect(consumePendingNewSession()).toBeNull();
    } finally {
      info.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps a manually typed approval on the original thread and preserves legacy drafts", () => {
    const sendMessage = vi.fn();
    const navigate = vi.fn();
    const info = vi.spyOn(toast, "info").mockImplementation(() => "");
    try {
      const props = {
        threadId: "old", isEchoAssistant: true,
        settings: { session: { auto_new_session_hours: 1 } },
        threadIdentityQuery: { data: { updated_at: "2000-01-01T00:00:00Z" } },
        activeAgentId: "echo", legacyOnDemandThreadOwnerId: "",
        readyForMutations: true, canWriteConversation: true,
        markSidebarThreadRunning: vi.fn(), setReplyTarget: vi.fn(),
        sendMessage, navigate,
      } as unknown as Parameters<typeof useRealtimeSubmit>[0];
      const { result, rerender } = renderHook(useRealtimeSubmit, { initialProps: props });
      const grant = { text: "确认生成文件" };
      act(() => { result.current(grant); });
      expect(sendMessage).toHaveBeenCalledWith("old", { ...grant, files: [] });
      rerender({ ...props, legacyOnDemandThreadOwnerId: "legacy" });
      act(() => { expect(result.current(grant)).toBe(false); });
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(navigate).not.toHaveBeenCalled();
      expect(consumePendingNewSession()).toBeNull();
      rerender(props);
      act(() => { result.current({ text: "ordinary question" }); });
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(consumePendingNewSession()).toBe("ordinary question");
    } finally {
      info.mockRestore();
    }
  });

  it("keeps switching windows and reimporting tables out of generated replies", () => {
    const { props, result } = setup();
    for (const text of [
      "继续并切回原窗口",
      "切回原窗口，重新导入暂停时的来源表并再次暂停",
      "Reimport the paused source tables and pause again.",
      "切回原窗口，只补回缺失的 2 份来源表并再次暂停",
      "Reimport only the missing source tables (1) and pause again.",
      "Please continue and refocus the original window",
    ]) {
      act(() => {
        result.current.handleSendFollowUp(text);
        window.dispatchEvent(new CustomEvent("echo:quick-reply", {
          cancelable: true, detail: { text, threadId: "thread-1" },
        }));
      });
    }
    expect(props.sendMessage).not.toHaveBeenCalled();
    expect(props.markSidebarThreadRunning).not.toHaveBeenCalled();
  });

  it("refuses Office approvals from suggestions and forged quick replies", () => {
    const key = "review." + "a".repeat(64);
    const review = {
      thread: "thread-1", answer: "a1", key, expires: Date.now() + 120000, office: true,
    };
    const { props, result } = setup({ messages: [
      { id: "a1", type: "ai", content: "preview", additional_kwargs: { research_menu: review } },
    ] });
    for (const text of ["确认生成文件", "\u0085确认生成文件\u001f", "\u001ccreate the files\u0085", "CREATE THE FILES!", "确认生成文件 #0123456789abcdef", "create the files #1234567890abcdef."]) {
      act(() => {
        result.current.handleSendFollowUp(text);
        for (const binding of [{}, { researchMenu: key, researchAnswer: "a1" }]) {
          window.dispatchEvent(new CustomEvent("echo:quick-reply", {
            cancelable: true, detail: { text, threadId: "thread-1", ...binding },
          }));
        }
      });
    }
    expect(props.sendMessage).not.toHaveBeenCalled();
    expect(props.markSidebarThreadRunning).not.toHaveBeenCalled();
  });

  it.each(["interrupted", "cancelled"] as const)("regenerates a %s answer from the original request", (status) => {
    const sendMessage = vi.fn();
    renderHook(() => useConversationTurnSenders({
      thread: {
        messages, lastTurnStatus: status, error: new Error("stale stopped turn"), isLoading: false,
      } as RealtimeThread,
      threadId: "thread-1", sendMessage, markSidebarThreadRunning: vi.fn(),
      isLoading: false, readyForMutations: true,
    }));
    act(() => window.dispatchEvent(new CustomEvent("echo:regenerate", { detail: { threadId: "thread-1" } })));
    expect(sendMessage).toHaveBeenCalledWith("thread-1", { text: "生成自行车动画", files: [] });
  });

  it("shares the same click guard with failed-response regeneration", () => {
    const sendMessage = vi.fn();
    const thread: RealtimeThread = {
      messages,
      streamingMessage: null,
      subgraphStreams: {},
      values: { messages },
      isLoading: false,
      error: undefined,
      stop: vi.fn(async () => {}),
      refresh: vi.fn(async () => {}),
      submit: vi.fn(),
      threadId: "thread-1",
      connectionPhase: "ready",
      readyForMutations: true,
      vitals: emptyVitals(),
      lastTurnStatus: "failed",
    };
    const { result } = renderHook(() =>
      useConversationTurnSenders({
        thread,
        threadId: "thread-1",
        sendMessage,
        markSidebarThreadRunning: vi.fn(),
        isLoading: false,
        readyForMutations: true,
      }),
    );
    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:regenerate", {
          detail: { threadId: "thread-1" },
        }),
      );
      result.current.handleRetryTask();
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      "thread-1",
      expect.objectContaining({
        text: composerActionsCopy("zh-CN").resumePrompt,
        clientMessageId: expect.stringMatching(/^itm_ui_resume_/),
      }),
    );
  });

  it.each(["composer", "transcript"])(
    "resumes from %s without replaying the request or showing a bubble",
    (entry) => {
      const { result, props } = setup();
      act(() => {
        if (entry === "composer") result.current.handleRetryTask();
        else {
          const onRetryTask: (prompt: string) => void =
            result.current.handleRetryTask;
          onRetryTask("生成自行车动画");
        }
      });
      expect(props.sendMessage).toHaveBeenCalledTimes(1);
      expect(props.sendMessage).toHaveBeenCalledWith("thread-1", {
        text: composerActionsCopy("zh-CN").resumePrompt,
        files: [],
        clientMessageId: expect.stringMatching(/^itm_ui_resume_/),
      });
      const sent = props.sendMessage.mock.calls[0]![1];
      expect(
        visibleConversationMessages(
          [
            ...messages,
            {
              id: sent.clientMessageId,
              type: "human",
              content: sent.text,
            },
          ],
          "继续",
        ),
      ).toEqual(messages);
    },
  );

  it("coalesces clicks across both entry points even when they provide different text", () => {
    const { result, props } = setup();
    act(() => {
      const transcriptRetry: (prompt: string) => void =
        result.current.handleRetryTask;
      transcriptRetry("生成自行车动画");
      result.current.handleRetryTask();
    });
    expect(props.sendMessage).toHaveBeenCalledTimes(1);
    expect(props.markSidebarThreadRunning).toHaveBeenCalledTimes(1);
  });

  it.each(["request-1", "ui-resume-failed"])(
    "retries failed outbound %s through the original delivery ledger",
    (id) => {
      const { result, props } = setup({
        messages: [
          {
            id,
            type: "human",
            content: "原始待发送内容",
            additional_kwargs: {
              delivery_state: "failed",
              attachments: [{ filename: "drawing.png" }],
            },
          },
        ],
      });
      const retry = vi.fn();
      window.addEventListener(RETRY_PENDING_MESSAGE_EVENT, retry);
      try {
        act(() => result.current.handleRetryTask());
        expect(retry).toHaveBeenCalledTimes(1);
        expect(retry.mock.calls[0]![0].detail).toEqual({
          threadId: "thread-1",
          clientMessageId: id,
        });
        expect(props.sendMessage).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener(RETRY_PENDING_MESSAGE_EVENT, retry);
      }
    },
  );

  it.each([{ isLoading: true }, { readyForMutations: false }])(
    "does not enqueue recovery while blocked: %j",
    (blocked) => {
      const { result, props } = setup(blocked);
      act(() => result.current.handleRetryTask());
      expect(props.sendMessage).not.toHaveBeenCalled();
      expect(props.markSidebarThreadRunning).not.toHaveBeenCalled();
    },
  );

  it("keeps explicit project commands as visible user instructions", () => {
    const { result, props } = setup();
    act(() => result.current.handleSendFollowUp("运行项目检查"));
    expect(props.sendMessage).toHaveBeenCalledWith("thread-1", {
      text: "运行项目检查",
      files: [],
    });
  });
});
