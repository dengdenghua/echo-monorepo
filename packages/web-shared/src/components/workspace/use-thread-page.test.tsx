import { act, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { describe, expect, it, vi } from "vitest";

import type { Message } from "@/core/api/types";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { AgentThreadState } from "@/core/threads";

import { untypedApi } from "@/core/api/request";
import {
  clearThreadBranches,
  computeBranchAnchor,
  getSlotBranches,
} from "@/core/threads/message-branches";
import { ADOPT_COMPARE_WINNER_EVENT } from "@/components/workspace/realtime/split-compare-dialog";

import {
  useAdoptCompareWinnerHandler,
  usePlanActionHandler,
  useRegenerateHandler,
} from "./use-thread-page";

function threadWithStop(
  stop: BaseStream<AgentThreadState>["stop"],
): BaseStream<AgentThreadState> {
  const messages: Message[] = [
    { id: "human-1", type: "human", content: "retry this request" },
  ];
  return {
    messages,
    streamingMessage: null,
    subgraphStreams: {},
    values: { messages },
    isLoading: true,
    error: undefined,
    stop,
    refresh: vi.fn(),
    submit: vi.fn(),
    threadId: "thread-1",
  };
}

describe("useRegenerateHandler", () => {
  it.each([
    ["确认生成文件 #0123456789abcdef", false],
    ["create the files", true],
    ["继续并切回原窗口", true],
    ["Reimport the paused source tables and pause again.", false],
  ] as const)("prevents a new grant after regeneration of %s", (text, isLoading) => {
    const sendMessage = vi.fn();
    const info = vi.spyOn(toast, "info").mockImplementation(() => "");
    const thread = { ...threadWithStop(vi.fn()), isLoading };
    thread.messages[0]!.content = text;
    try {
      renderHook(() => {
        useRegenerateHandler(thread, sendMessage, "thread-1");
        usePlanActionHandler(sendMessage, "thread-1");
      });
      act(() => {
        window.dispatchEvent(new CustomEvent("echo:regenerate", {
          detail: { threadId: "thread-1" },
        }));
        window.dispatchEvent(new CustomEvent("echo:plan-action", {
          detail: { text, additionalKwargs: {} },
        }));
      });
      expect(info).toHaveBeenCalledTimes(1);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(thread.stop).not.toHaveBeenCalled();
      act(() => {
        window.dispatchEvent(new CustomEvent("echo:plan-action", {
          detail: { text: "Approve plan", additionalKwargs: {} },
        }));
      });
      expect(sendMessage).toHaveBeenCalledTimes(1);
    } finally {
      info.mockRestore();
    }
  });

  it("uses shared recovery for a failed turn instead of replaying the last request", () => {
    const sendMessage = vi.fn();
    const retryFailedTask = vi.fn();
    const thread = { ...threadWithStop(vi.fn()), isLoading: false };
    renderHook(() =>
      useRegenerateHandler(thread, sendMessage, "thread-1", retryFailedTask),
    );
    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:regenerate", {
          detail: { threadId: "thread-1" },
        }),
      );
    });
    expect(retryFailedTask).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(thread.stop).not.toHaveBeenCalled();
  });

  it("waits for an active turn to stop before sending the regenerated prompt", async () => {
    let resolveStop!: () => void;
    const stop = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve;
        }),
    );
    const sendMessage = vi.fn();

    renderHook(() =>
      useRegenerateHandler(threadWithStop(stop), sendMessage, "thread-1"),
    );
    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:regenerate", {
          detail: { threadId: "thread-1" },
        }),
      );
    });

    expect(stop).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();

    await act(async () => {
      resolveStop();
      await Promise.resolve();
    });
    expect(sendMessage).toHaveBeenCalledWith("thread-1", {
      text: "retry this request",
      files: [],
    });
  });

  it("does not regenerate when stopping the active turn is rejected", async () => {
    const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => "");
    const stop = vi.fn().mockRejectedValue(new Error("worker rejected stop"));
    const sendMessage = vi.fn();

    renderHook(() =>
      useRegenerateHandler(threadWithStop(stop), sendMessage, "thread-1"),
    );
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("echo:regenerate", {
          detail: { threadId: "thread-1" },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(stop).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith("worker rejected stop");
    errorSpy.mockRestore();
  });

  it("ignores duplicate regenerate events while an active turn is stopping", async () => {
    let resolveStop!: () => void;
    const stop = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve;
        }),
    );
    const sendMessage = vi.fn();

    renderHook(() =>
      useRegenerateHandler(threadWithStop(stop), sendMessage, "thread-1"),
    );
    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:regenerate", {
          detail: { threadId: "thread-1" },
        }),
      );
      window.dispatchEvent(
        new CustomEvent("echo:regenerate", {
          detail: { threadId: "thread-1" },
        }),
      );
    });

    expect(stop).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveStop();
      await Promise.resolve();
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("leaves an edited question or a stale source to the quote handler", () => {
    const thread = { ...threadWithStop(vi.fn()), isLoading: false };
    thread.messages.push({ type: "ai", id: "new", content: "Current answer" });
    clearThreadBranches("thread-1");
    renderHook(() => useAdoptCompareWinnerHandler(thread, "thread-1"));
    for (const detail of [
      { prompt: "New question", sourceMessageId: "new" },
      { prompt: "retry this request", sourceMessageId: "earlier" },
      { prompt: "retry this request", sourceMessageId: null },
    ]) {
      const event = new CustomEvent(ADOPT_COMPARE_WINNER_EVENT, {
        cancelable: true,
        detail: { ...detail, threadId: "thread-1", answer: "Unrelated winner" },
      });
      expect(window.dispatchEvent(event)).toBe(true);
    }
    expect(getSlotBranches("thread-1", "m:new").archived).toHaveLength(0);
  });

  it("adopts a split-compare winner directly into message branches", () => {
    vi.spyOn(untypedApi, "post").mockResolvedValue({});
    clearThreadBranches("thread-adopt");
    const messages: Message[] = [
      { id: "h-1", type: "human", content: "Compare algorithms" },
      { id: "a-1", type: "ai", content: "Original answer" },
    ];
    const thread: BaseStream<AgentThreadState> = {
      messages,
      streamingMessage: null,
      subgraphStreams: {},
      values: { messages },
      isLoading: false,
      error: undefined,
      stop: vi.fn(),
      refresh: vi.fn(),
      submit: vi.fn(),
      threadId: "thread-adopt",
    };

    renderHook(() => useAdoptCompareWinnerHandler(thread, "thread-adopt"));

    const event = new CustomEvent(ADOPT_COMPARE_WINNER_EVENT, {
      cancelable: true,
      detail: {
        threadId: "thread-adopt",
        prompt: "Compare algorithms",
        answer: "Adopted winner answer",
        modelLabel: "Codex Engine",
      },
    });
    let dispatchResult = true;
    const quote = vi.fn();
    window.addEventListener("echo:quote-message", quote, { once: true });
    act(() => {
      dispatchResult = window.dispatchEvent(event);
    });

    expect(dispatchResult).toBe(false);
    const anchor = computeBranchAnchor("a-1", "Compare algorithms")!;
    const slot = getSlotBranches("thread-adopt", anchor);
    expect(slot.archived.map((v) => v.content)).toContain(
      "Adopted winner answer",
    );
    expect(slot.selectedIndex).toBe(0);
    expect(quote.mock.calls[0]?.[0].detail).toEqual({
      threadId: "thread-adopt", text: "Adopted winner answer",
    });
    expect(getSlotBranches("thread-adopt", computeBranchAnchor("a-2", "Compare algorithms")).archived).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
