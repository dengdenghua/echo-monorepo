import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  CommandExecutionItem,
  Conversation,
  Turn,
} from "@/core/realtime/items";
import { useRealtimeThread } from "@/core/realtime";

import { useThreadStreamRealtime } from "./use-thread-stream-realtime";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

vi.mock("@/core/realtime", () => ({
  useRealtimeThread: vi.fn(),
}));

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({
    t: {
      agentWorkbenchPages: {
        inputsUploadedFiles: (count: number) => `${count} file(s) uploaded`,
      },
      chatInputBox: { uploadFailed: "Upload failed" },
      conversation: {
        previousMessagePending:
          "The previous message is still sending. Wait for confirmation, then retry.",
        steeringTurnUnavailable:
          "The original task is no longer running. Send this again as a new message.",
      },
    },
  }),
}));

const BASE_TS = "2026-05-09T00:00:00.000Z";
const DONE_TS = "2026-05-09T00:00:02.000Z";

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeConversation(turns: Turn[]): Conversation {
  return {
    threadId: "th-test",
    turns,
    pendingApprovals: [],
    tokenUsage: null,
    resumeState: "resumed",
  };
}

function makeTurn(items: Turn["items"], id = "turn-1"): Turn {
  return {
    id,
    threadId: "th-test",
    status: "completed",
    startedAt: BASE_TS,
    completedAt: DONE_TS,
    items,
    error: null,
  };
}

function commandItem(
  overrides: Partial<CommandExecutionItem> = {},
): CommandExecutionItem {
  return {
    id: "cmd-1",
    type: "commandExecution",
    status: "completed",
    createdAt: BASE_TS,
    command: "list_cwd",
    inputPreview: { path: "." },
    cwd: "/repo",
    aggregatedOutput: "listed files",
    exitCode: 0,
    processId: null,
    networkAccess: false,
    ...overrides,
  };
}

describe("useThreadStreamRealtime tool-end and steering permissions", () => {
  it("emits tool-end only for live transitions within the same thread", async () => {
    const onToolEnd = vi.fn();
    const withTool = (
      threadId: string,
      status: CommandExecutionItem["status"],
    ): Conversation => ({
      ...makeConversation([
        {
          ...makeTurn([commandItem({ id: "shared-tool", status })]),
          threadId,
        },
      ]),
      threadId,
    });
    let stateA = withTool("thread-a", "completed");
    let stateB = withTool("thread-b", "completed");
    vi.mocked(useRealtimeThread).mockImplementation(({ threadId }) => ({
      state: threadId === "thread-a" ? stateA : stateB,
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      steer: vi.fn().mockResolvedValue(undefined),
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    }));
    const { rerender } = renderHook(
      ({ threadId }) => useThreadStreamRealtime({ threadId, onToolEnd }),
      { initialProps: { threadId: "thread-a" } },
    );
    await act(async () => undefined);
    expect(onToolEnd).not.toHaveBeenCalled();

    stateA = withTool("thread-a", "inProgress");
    rerender({ threadId: "thread-a" });
    await act(async () => undefined);
    expect(onToolEnd).not.toHaveBeenCalled();

    stateA = withTool("thread-a", "completed");
    rerender({ threadId: "thread-a" });
    await waitFor(() => expect(onToolEnd).toHaveBeenCalledTimes(1));

    // Historical completion in B must neither be suppressed forever by A's
    // id nor emitted during B's hydration.
    rerender({ threadId: "thread-b" });
    await act(async () => undefined);
    expect(onToolEnd).toHaveBeenCalledTimes(1);

    stateB = withTool("thread-b", "inProgress");
    rerender({ threadId: "thread-b" });
    await act(async () => undefined);
    stateB = withTool("thread-b", "failed");
    rerender({ threadId: "thread-b" });
    await waitFor(() => expect(onToolEnd).toHaveBeenCalledTimes(2));
    expect(onToolEnd.mock.calls[1]?.[0]).toMatchObject({
      name: "list_cwd",
      data: { id: "shared-tool", status: "failed" },
    });
  });

  it("emits tool-end when a quick tool starts and completes in one render batch", async () => {
    const onToolEnd = vi.fn();
    let state = makeConversation([]);
    vi.mocked(useRealtimeThread).mockImplementation(() => ({
      state,
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      steer: vi.fn().mockResolvedValue(undefined),
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    }));
    const { rerender } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "thread-a", onToolEnd }),
    );
    await act(async () => undefined);

    state = {
      ...makeConversation([
        {
          ...makeTurn([commandItem({ id: "quick-tool", status: "completed" })]),
          status: "inProgress",
          completedAt: null,
        },
      ]),
      threadId: "thread-a",
    };
    rerender();

    await waitFor(() => expect(onToolEnd).toHaveBeenCalledTimes(1));
    expect(onToolEnd).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "list_cwd",
        data: expect.objectContaining({
          id: "quick-tool",
          status: "completed",
        }),
      }),
    );
  });

  it("keeps steering permissions unchanged and applies the selected mode only to the next turn", async () => {
    let state: Conversation = makeConversation([
      { ...makeTurn([], "turn-active"), status: "inProgress", completedAt: null },
    ]);
    const steer = vi.fn().mockResolvedValue(undefined);
    const startTurn = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useRealtimeThread).mockImplementation(() => ({
      state,
      connected: true,
      startTurn,
      steer,
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    }));
    const { result, rerender } = renderHook(
      ({ permission }: { permission: string }) =>
        useThreadStreamRealtime({
          threadId: "th-test",
          context: { permission_mode: permission },
        }),
      { initialProps: { permission: "default" } },
    );
    rerender({ permission: "bypassPermissions" });
    act(() => {
      result.current[1]("th-test", { text: "核对目前结果", files: [] });
    });
    await waitFor(() => expect(steer).toHaveBeenCalledTimes(1));
    const itemId = steer.mock.calls[0]![0].itemId as string;
    expect(steer).toHaveBeenCalledWith({ input: "核对目前结果", itemId });
    expect(startTurn).not.toHaveBeenCalled();
    state = makeConversation([
      makeTurn(
        [
          {
            id: itemId,
            type: "steeringUserMessage",
            status: "completed",
            createdAt: DONE_TS,
            text: "核对目前结果",
            targetTurnId: "turn-active",
            source: "user",
          },
        ],
        "turn-active",
      ),
    ]);
    rerender({ permission: "bypassPermissions" });
    act(() => {
      result.current[1]("th-test", { text: "开始下一轮", files: [] });
    });
    await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(1));
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalPolicy: "never",
        sandboxPolicy: expect.objectContaining({ type: "dangerFullAccess" }),
      }),
    );
  });

  it("dispatches echo:message-confirmed once per message instead of on every delta", async () => {
    const confirmedListener = vi.fn();
    window.addEventListener("echo:message-confirmed", confirmedListener);
    try {
      const makeConv = (answerText: string): Conversation => ({
        ...makeConversation([
          {
            ...makeTurn(
              [
                {
                  id: "human-1",
                  type: "userMessage",
                  createdAt: BASE_TS,
                  content: [{ type: "text", text: "hi" }],
                  metadata: { client_message_id: "cmid-1" },
                } as Turn["items"][number],
                {
                  id: "ai-1",
                  type: "agentMessage",
                  status: "inProgress",
                  createdAt: BASE_TS,
                  text: answerText,
                  messageKind: "answer",
                } as Turn["items"][number],
              ],
              "turn-1",
            ),
            status: "inProgress",
            completedAt: null,
          },
        ]),
        threadId: "th-confirm",
      });

      let currentConv = makeConv("第1个字");
      vi.mocked(useRealtimeThread).mockImplementation(() => ({
        state: currentConv,
        connected: true,
        startTurn: vi.fn().mockResolvedValue(undefined),
        steer: vi.fn().mockResolvedValue(undefined),
        resolveApproval: vi.fn(),
        resume: vi.fn().mockResolvedValue(undefined),
        interrupt: vi.fn().mockResolvedValue(undefined),
        compact: vi.fn().mockResolvedValue({ compacted: false }),
        decideHunk: vi.fn().mockResolvedValue(undefined),
      }));

      const { rerender } = renderHook(() =>
        useThreadStreamRealtime({ threadId: "th-confirm" }),
      );
      await waitFor(() => expect(confirmedListener).toHaveBeenCalledTimes(1));

      currentConv = makeConv("第1个字，第2个字");
      rerender();
      currentConv = makeConv("第1个字，第2个字，第3个字");
      rerender();
      await act(async () => undefined);
      expect(confirmedListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("echo:message-confirmed", confirmedListener);
    }
  });
});
