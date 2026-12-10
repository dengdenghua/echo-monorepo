import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useRealtimeThread } from "@/core/realtime";
import { RETRY_PENDING_MESSAGE_EVENT } from "./optimistic-messages";
import { useThreadStreamRealtime } from "./use-thread-stream-realtime";
import {
  BASE_TS,
  DONE_TS,
  makeConversation,
  makeTurn,
} from "./use-thread-stream-realtime.test-helpers";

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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useThreadStreamRealtime permissions", () => {
  function mockRealtime(startTurn = vi.fn().mockResolvedValue(undefined)) {
    vi.mocked(useRealtimeThread).mockReturnValue({
      state: makeConversation([]),
      connected: true,
      startTurn,
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    });
    return startTurn;
  }

  it("keeps an empty resumed thread in its loading state until history arrives", () => {
    vi.mocked(useRealtimeThread).mockReturnValue({
      state: {
        ...makeConversation([]),
        resumeState: "resuming",
      },
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    });

    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    expect(result.current[0].isThreadLoading).toBe(true);
  });

  it("stops showing the history skeleton after an empty resume settles", () => {
    mockRealtime();

    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    expect(result.current[0].isThreadLoading).toBe(false);
  });

  it("returns the interrupt promise and deduplicates a slow stop request", async () => {
    let resolveInterrupt!: () => void;
    const interrupt = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveInterrupt = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);
    vi.mocked(useRealtimeThread).mockReturnValue({
      state: makeConversation([]),
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt,
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    });
    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    const firstStop = result.current[0].stop();
    const secondStop = result.current[0].stop();

    expect(firstStop).toBe(secondStop);
    expect(interrupt).toHaveBeenCalledTimes(1);

    resolveInterrupt();
    await expect(firstStop).resolves.toBeUndefined();
    await expect(result.current[0].stop()).resolves.toBeUndefined();
    expect(interrupt).toHaveBeenCalledTimes(2);
  });

  it("keeps interrupt rejections observable to the stop caller", async () => {
    const interrupt = vi
      .fn()
      .mockRejectedValue(new Error("interrupt was rejected"));
    vi.mocked(useRealtimeThread).mockReturnValue({
      state: makeConversation([]),
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt,
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    });
    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    await expect(result.current[0].stop()).rejects.toThrow(
      "interrupt was rejected",
    );
    expect(interrupt).toHaveBeenCalledTimes(1);
  });

  it("shows a new-turn human message immediately and reconciles it by stable item id", async () => {
    const startTurn = vi.fn(() => new Promise<void>(() => undefined));
    const steer = vi.fn().mockResolvedValue(undefined);
    let state: Conversation = makeConversation([]);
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
    const { result, rerender } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", {
        text: "先显示，再发送",
        files: [],
      });
    });

    expect(result.current[0].messages).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^itm_user_/),
        type: "human",
        content: "先显示，再发送",
        additional_kwargs: expect.objectContaining({
          delivery_state: "sending",
        }),
      }),
    ]);
    expect(result.current[0].isLoading).toBe(true);
    await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(1));
    const clientItemId = startTurn.mock.calls[0]?.[0].clientItemId;
    const receipt = vi.fn();
    window.addEventListener("echo:message-confirmed", receipt);
    expect(clientItemId).toBe(result.current[0].messages[0]?.id);
    expect(startTurn.mock.calls[0]?.[0].metadata).not.toHaveProperty(
      "client_message_id",
    );

    state = makeConversation([
      {
        ...makeTurn(
          [
            {
              id: clientItemId!,
              type: "userMessage",
              status: "completed",
              createdAt: BASE_TS,
              text: "先显示，再发送",
            },
          ],
          "turn-live",
        ),
        status: "inProgress",
        completedAt: null,
      },
    ]);
    rerender();

    await waitFor(() =>
      expect(receipt).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: { threadId: "th-test", clientMessageId: clientItemId },
        }),
      ),
    );
    window.removeEventListener("echo:message-confirmed", receipt);

    await waitFor(() => {
      const humanMessages = result.current[0].messages.filter(
        (message) => message.type === "human",
      );
      expect(humanMessages).toHaveLength(1);
      expect(humanMessages[0]).toMatchObject({
        id: clientItemId,
        content: "先显示，再发送",
      });
      expect(humanMessages[0]?.additional_kwargs).not.toHaveProperty(
        "delivery_state",
      );
    });
  });

  it("keeps delivery queued until thread readiness is authoritative", async () => {
    const startTurn = vi.fn(() => new Promise<void>(() => undefined));
    let readyForMutations = false;
    let connectionPhase: "resuming" | "ready" = "resuming";
    vi.mocked(useRealtimeThread).mockImplementation(() => ({
      state: makeConversation([]),
      // A physically open socket is not enough: history reconciliation still
      // owns the mutation barrier.
      connected: true,
      connectionPhase,
      readyForMutations,
      startTurn,
      steer: vi.fn().mockResolvedValue(undefined),
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    }));
    const { result, rerender } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", { text: "离线也要看得见", files: [] });
    });
    expect(
      result.current[0].messages[0]?.additional_kwargs?.delivery_state,
    ).toBe("queued");
    expect(result.current[0].connectionPhase).toBe("resuming");
    expect(result.current[0].readyForMutations).toBe(false);
    // The new-thread page must be able to distinguish this local optimistic
    // row from a durable server receipt. Otherwise it can navigate away and
    // tear down the socket before the queue reaches turn/start.
    expect(result.current[0].values.messages).toEqual([]);
    expect(startTurn).not.toHaveBeenCalled();

    readyForMutations = true;
    connectionPhase = "ready";
    rerender();
    await waitFor(() =>
      expect(
        result.current[0].messages[0]?.additional_kwargs?.delivery_state,
      ).toBe("sending"),
    );
    expect(result.current[0].connectionPhase).toBe("ready");
    expect(result.current[0].readyForMutations).toBe(true);
    expect(startTurn).toHaveBeenCalledTimes(1);
  });

  it("keeps failed text retryable and reuses the same client item id", async () => {
    const startTurn = vi
      .fn()
      .mockRejectedValueOnce(new Error("socket dropped"))
      .mockImplementation(() => new Promise<void>(() => undefined));
    mockRealtime(startTurn);
    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", { text: "不要吞掉这句话", files: [] });
    });
    await waitFor(() =>
      expect(
        result.current[0].messages[0]?.additional_kwargs?.delivery_state,
      ).toBe("failed"),
    );
    const clientMessageId = result.current[0].messages[0]?.id;
    expect(result.current[0].messages[0]?.content).toBe("不要吞掉这句话");

    act(() => {
      window.dispatchEvent(
        new CustomEvent(RETRY_PENDING_MESSAGE_EVENT, {
          detail: { threadId: "th-test", clientMessageId },
        }),
      );
    });
    await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(2));
    expect(startTurn.mock.calls.map((call) => call[0].clientItemId)).toEqual([
      clientMessageId,
      clientMessageId,
    ]);
    expect(
      result.current[0].messages[0]?.additional_kwargs?.delivery_state,
    ).toBe("sending");
  });

  it("shows running-turn steering immediately and reconciles its server receipt", async () => {
    const originalUser = {
      id: "itm_user_original",
      type: "userMessage" as const,
      status: "completed" as const,
      createdAt: BASE_TS,
      text: "先检查核心流程",
    };
    let state: Conversation = makeConversation([
      {
        ...makeTurn([originalUser], "turn-live"),
        status: "inProgress",
        completedAt: null,
      },
    ]);
    const steer = vi.fn(() => new Promise<void>(() => undefined));
    vi.mocked(useRealtimeThread).mockImplementation(() => ({
      state,
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      steer,
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    }));
    const { result, rerender } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", {
        text: "顺便检查许可证",
        files: [],
      });
    });
    expect(
      result.current[0].messages.map((message) => message.content),
    ).toEqual(["先检查核心流程", "顺便检查许可证"]);
    await waitFor(() => expect(steer).toHaveBeenCalledTimes(1));
    const clientItemId = steer.mock.calls[0]?.[0].itemId;
    expect(steer).toHaveBeenCalledWith({
      input: "顺便检查许可证",
      itemId: clientItemId,
    });

    state = makeConversation([
      {
        ...makeTurn(
          [
            originalUser,
            {
              id: clientItemId!,
              type: "steeringUserMessage",
              status: "completed",
              createdAt: DONE_TS,
              text: "顺便检查许可证",
              targetTurnId: "turn-live",
              source: "user",
            },
          ],
          "turn-live",
        ),
        status: "inProgress",
        completedAt: null,
      },
    ]);
    rerender();

    await waitFor(() => {
      const corrections = result.current[0].messages.filter(
        (message) => message.content === "顺便检查许可证",
      );
      expect(corrections).toHaveLength(1);
      expect(corrections[0]?.id).toBe(clientItemId);
      expect(corrections[0]?.additional_kwargs).not.toHaveProperty(
        "delivery_state",
      );
    });
  });

  it("retries failed steering only against its original active turn", async () => {
    const state = makeConversation([
      {
        ...makeTurn(
          [
            {
              id: "itm_user_original",
              type: "userMessage",
              status: "completed",
              createdAt: BASE_TS,
              text: "继续原任务",
            },
          ],
          "turn-original",
        ),
        status: "inProgress",
        completedAt: null,
      },
    ]);
    const steer = vi
      .fn()
      .mockRejectedValueOnce(new Error("socket dropped"))
      .mockImplementation(() => new Promise<void>(() => undefined));
    vi.mocked(useRealtimeThread).mockReturnValue({
      state,
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      steer,
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    });
    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", { text: "失败的纠偏", files: [] });
    });
    await waitFor(() =>
      expect(
        result.current[0].messages.find(
          (message) => message.content === "失败的纠偏",
        )?.additional_kwargs?.delivery_state,
      ).toBe("failed"),
    );
    const clientMessageId = steer.mock.calls[0]?.[0].itemId;

    act(() => {
      window.dispatchEvent(
        new CustomEvent(RETRY_PENDING_MESSAGE_EVENT, {
          detail: { threadId: "th-test", clientMessageId },
        }),
      );
    });
    await waitFor(() => expect(steer).toHaveBeenCalledTimes(2));

    expect(steer.mock.calls.map((call) => call[0])).toEqual([
      { input: "失败的纠偏", itemId: clientMessageId },
      { input: "失败的纠偏", itemId: clientMessageId },
    ]);
    expect(
      result.current[0].messages.find(
        (message) => message.id === clientMessageId,
      )?.additional_kwargs?.delivery_state,
    ).toBe("sending");
  });

  it("does not open a second turn on rapid double-submit or early retry", async () => {
    const startTurn = vi.fn(() => new Promise<void>(() => undefined));
    mockRealtime(startTurn);
    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", { text: "第一条", files: [] });
      result.current[1]("th-test", { text: "第二条", files: [] });
    });
    await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(1));
    expect(
      result.current[0].messages.map((message) => ({
        content: message.content,
        state: message.additional_kwargs?.delivery_state,
      })),
    ).toEqual([
      { content: "第一条", state: "sending" },
      { content: "第二条", state: "failed" },
    ]);
    expect(result.current[0].error?.message).toBe(
      "The previous message is still sending. Wait for confirmation, then retry.",
    );

    const secondClientMessageId = result.current[0].messages[1]?.id;
    act(() => {
      window.dispatchEvent(
        new CustomEvent(RETRY_PENDING_MESSAGE_EVENT, {
          detail: {
            threadId: "th-test",
            clientMessageId: secondClientMessageId,
          },
        }),
      );
    });
    await Promise.resolve();
    expect(startTurn).toHaveBeenCalledTimes(1);
  });

  it("does not turn a failed new-turn retry into steering for a newer active turn", async () => {
    const startTurn = vi
      .fn()
      .mockRejectedValueOnce(new Error("socket dropped"))
      .mockImplementation(() => new Promise<void>(() => undefined));
    const steer = vi.fn().mockResolvedValue(undefined);
    let state: Conversation = makeConversation([]);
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
    const { result, rerender } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", { text: "失败的 A", files: [] });
    });
    await waitFor(() =>
      expect(
        result.current[0].messages.find(
          (message) => message.content === "失败的 A",
        )?.additional_kwargs?.delivery_state,
      ).toBe("failed"),
    );
    const failedAId = result.current[0].messages.find(
      (message) => message.content === "失败的 A",
    )?.id;

    act(() => {
      result.current[1]("th-test", { text: "已发送的 B", files: [] });
    });
    await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(2));
    const sentBId = startTurn.mock.calls[1]?.[0].clientItemId;
    state = makeConversation([
      {
        ...makeTurn(
          [
            {
              id: sentBId!,
              type: "userMessage",
              status: "completed",
              createdAt: DONE_TS,
              text: "已发送的 B",
            },
          ],
          "turn-b",
        ),
        status: "inProgress",
        completedAt: null,
      },
    ]);
    rerender();
    await waitFor(() =>
      expect(
        result.current[0].messages.filter(
          (message) => message.content === "已发送的 B",
        ),
      ).toHaveLength(1),
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent(RETRY_PENDING_MESSAGE_EVENT, {
          detail: {
            threadId: "th-test",
            clientMessageId: failedAId,
          },
        }),
      );
    });
    await Promise.resolve();

    expect(startTurn).toHaveBeenCalledTimes(2);
    expect(steer).not.toHaveBeenCalled();
    expect(
      result.current[0].messages.find((message) => message.id === failedAId)
        ?.additional_kwargs?.delivery_state,
    ).toBe("failed");
    expect(result.current[0].error?.message).toBe(
      "The previous message is still sending. Wait for confirmation, then retry.",
    );
  });

  it("reports the server-created thread id when starting from the new-thread route", async () => {
    const onStart = vi.fn();
    const liveTurn: Turn = {
      ...makeTurn([], "turn-live"),
      threadId: "server-thread-1",
      status: "inProgress",
      completedAt: null,
    };
    vi.mocked(useRealtimeThread).mockReturnValue({
      state: makeConversation([liveTurn]),
      connected: true,
      startTurn: vi.fn().mockResolvedValue(undefined),
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    });

    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "new",
        onStart,
      }),
    );

    expect(result.current[0].threadId).toBe("server-thread-1");
    await waitFor(() =>
      expect(onStart).toHaveBeenCalledWith("server-thread-1"),
    );
    expect(onStart).not.toHaveBeenCalledWith("new");
  });

  it.each(["auto", "echo", "codex", "opencode"] as const)(
    "sends %s engine preference without changing sandbox permissions",
    async (executionEngine) => {
      const startTurn = mockRealtime();
      const { result } = renderHook(() =>
        useThreadStreamRealtime({
          threadId: "th-test",
          context: {
            permission_mode: "default",
            execution_engine_preference: executionEngine,
          },
        }),
      );

      act(() => {
        result.current[1]("th-test", { text: "hello", files: [] });
      });

      await waitFor(() => expect(startTurn).toHaveBeenCalled());
      const payload = startTurn.mock.calls[0]?.[0];
      expect(payload).toEqual(
        expect.objectContaining({
          executionEngine,
          approvalPolicy: "on-request",
          sandboxPolicy: {
            type: "workspaceWrite",
            // Default permission mode keeps network denied unless the user
            // opts in from the sandbox settings page.
            networkAccess: false,
          },
          metadata: {
            context: expect.objectContaining({
              permission_mode: "default",
              sandbox_mode: "sandbox",
              execution_environment: "sandbox",
            }),
          },
        }),
      );
      expect(payload).not.toHaveProperty("planningMode");
    },
  );

  it("allows attachment-only turns so pasted screenshots still reach the model", async () => {
    const startTurn = mockRealtime();
    const file = new File(["img"], "screen.png", { type: "image/png" });
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "new",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("new", {
        text: "",
        files: [
          {
            type: "file",
            mediaType: "image/png",
            filename: "screen.png",
            url: "data:image/png;base64,AAAA",
            file,
          },
        ],
      });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        input: "",
        attachments: [
          expect.objectContaining({
            filename: "screen.png",
            mediaType: "image/png",
            data_url: expect.stringMatching(/^data:image\/png;base64,/),
          }),
        ],
      }),
    );
  });
});
