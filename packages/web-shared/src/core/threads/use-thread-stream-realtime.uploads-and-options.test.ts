import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useRealtimeThread } from "@/core/realtime";
import { toast } from "sonner";
import { useThreadStreamRealtime } from "./use-thread-stream-realtime";
import {
  makeConversation,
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

describe("useThreadStreamRealtime options, uploads, and errors", () => {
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

  it("passes uploaded document path and extracted preview to the turn", async () => {
    const startTurn = mockRealtime();
    const file = new File(["deck body"], "deck.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          files: [
            {
              filename: "deck.pptx",
              size: file.size,
              path: "/managed/th-test/upload/deck.pptx",
              virtual_path: "upload/deck.pptx",
              artifact_url: "/api/threads/th-test/artifacts/deck.pptx",
              extension: "pptx",
              modified: 1,
              extracted_text: "[Slide 1]\nQuarterly review",
            },
          ],
        }),
      }),
    );
    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );

    act(() => {
      result.current[1]("th-test", {
        text: "summarize",
        files: [
          {
            type: "file",
            mediaType: file.type,
            filename: file.name,
            url: "blob:deck",
            file,
          },
        ],
      });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn.mock.calls[0]?.[0].attachments).toEqual([
      expect.objectContaining({
        filename: "deck.pptx",
        path: "/managed/th-test/upload/deck.pptx",
        extracted_text: "[Slide 1]\nQuarterly review",
      }),
    ]);
  });

  it("dispatches failed image attachments back to the composer on send error", async () => {
    const startTurn = vi.fn().mockRejectedValue(new Error("socket dropped"));
    mockRealtime(startTurn);
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");
    const file = new File(["img"], "screen.png", { type: "image/png" });
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", {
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

    await waitFor(() =>
      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "echo:send-failed",
          detail: expect.objectContaining({
            threadId: "th-test",
            text: "",
            images: [expect.objectContaining({ name: "screen.png" })],
          }),
        }),
      ),
    );
    dispatchSpy.mockRestore();
  });

  it("reports a rejected turn as its real error after a spreadsheet was uploaded", async () => {
    vi.mocked(toast.error).mockClear();
    const startTurn = vi
      .fn()
      .mockRejectedValue(new Error("Model credentials expired"));
    mockRealtime(startTurn);
    const name = "2LAW\u00a0设计规格书_20240709(2)(1).xlsx";
    const file = new File(["test"], name);
    const { result } = renderHook(() =>
      useThreadStreamRealtime({ threadId: "th-test" }),
    );
    act(() =>
      result.current[1]("th-test", {
        text: "规格书以及仿真结果",
        files: [
          {
            type: "file",
            filename: name,
            mediaType: "application/octet-stream",
            url: "blob:spec",
            file,
            uploaded: {
              filename: name,
              size: 4,
              path: `/managed/upload/${name}`,
              virtual_path: `upload/${name}`,
              artifact_url: `/api/threads/th-test/artifacts/${encodeURIComponent(name)}`,
              content_type: "application/octet-stream",
            },
          },
        ],
      }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Model credentials expired"),
    );
    expect(toast.error).not.toHaveBeenCalledWith("Upload failed");
    expect(startTurn.mock.calls[0]?.[0].attachments[0].filename).toBe(name);
  });

  it("restores the original Codex marker text when a send fails", async () => {
    const startTurn = vi.fn().mockRejectedValue(new Error("socket dropped"));
    mockRealtime(startTurn);
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", {
        text: "/codex goal\nFinish the hardening pass",
        files: [],
      });
    });

    await waitFor(() =>
      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "echo:send-failed",
          detail: expect.objectContaining({
            threadId: "th-test",
            text: "/codex goal\nFinish the hardening pass",
          }),
        }),
      ),
    );
    dispatchSpy.mockRestore();
  });

  it("marks first-screen realtime turns as coding-agent turns", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "fix the tests", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: {
          context: expect.objectContaining({
            mode: "code",
            capability_mode: "code",
            code_mode: "solo",
            permission_mode: "default",
            sandbox_mode: "sandbox",
            execution_environment: "sandbox",
          }),
        },
      }),
    );
  });

  it("does not add code capability defaults to explicit chat/react turns", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: {
          mode: "react",
          permission_mode: "default",
          personal_mode: "research",
        },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "summarize this topic", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    const payload = startTurn.mock.calls[0]?.[0];
    const context = (payload?.metadata as { context?: Record<string, unknown> })
      ?.context;
    expect(context).toMatchObject({
      mode: "react",
      personal_mode: "research",
      permission_mode: "default",
      sandbox_mode: "sandbox",
      execution_environment: "sandbox",
    });
    expect(context).not.toHaveProperty("capability_mode");
    expect(context).not.toHaveProperty("code_mode");
  });

  it("keeps team turns in team mode without stealth code capability defaults", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "team-thread",
        context: {
          mode: "team",
          permission_mode: "default",
          team_mode: "chat",
          workspace_path: "/repo",
        },
      }),
    );

    act(() => {
      result.current[1]("team-thread", { text: "ask the group", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    const payload = startTurn.mock.calls[0]?.[0];
    const context = (payload?.metadata as { context?: Record<string, unknown> })
      ?.context;
    expect(context).toMatchObject({
      mode: "team",
      team_mode: "chat",
      workspace_path: "/repo",
      permission_mode: "default",
    });
    expect(context).not.toHaveProperty("capability_mode");
    expect(context).not.toHaveProperty("code_mode");
  });

  it("passes collaborator cluster topology while staying on the current thread", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "chat-thread",
        context: {
          mode: "team",
          permission_mode: "default",
          team_mode: "cowork",
          serve_mesh: "0",
          topology_id: "cowork",
          agent_roster: [
            { agent_id: "general", display_name: "General", role: "tl" },
            { agent_id: "coder", display_name: "Coder", role: "member" },
          ],
        },
      }),
    );

    act(() => {
      result.current[1]("chat-thread", {
        text: "继续这个任务",
        files: [],
      });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    const payload = startTurn.mock.calls[0]?.[0];
    const context = (payload?.metadata as { context?: Record<string, unknown> })
      ?.context;
    expect(payload).toEqual(
      expect.objectContaining({
        topologyId: "cowork",
      }),
    );
    expect(context).toMatchObject({
      mode: "team",
      team_mode: "cowork",
      serve_mesh: "0",
      topology_id: "cowork",
      permission_mode: "default",
    });
    expect(context?.agent_roster).toHaveLength(2);
    expect(context).not.toHaveProperty("capability_mode");
    expect(context).not.toHaveProperty("code_mode");
  });

  it("adds code capability defaults to explicit project code turns", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "code-thread",
        context: {
          mode: "code",
          permission_mode: "default",
          workspace_path: "/repo",
        },
      }),
    );

    act(() => {
      result.current[1]("code-thread", { text: "fix the bug", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: "/repo",
        metadata: {
          context: expect.objectContaining({
            mode: "code",
            workspace_path: "/repo",
            capability_mode: "code",
            code_mode: "solo",
          }),
        },
      }),
    );
  });

  it("turns composer Codex Plan marker into runtime metadata", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", {
        text: "/codex plan\nRefactor the router",
        files: [],
      });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        input: "Refactor the router",
        planningMode: true,
        metadata: {
          context: expect.objectContaining({
            workflow_mode: "plan",
            completion_policy: "plan",
            mode_preset: "plan.mode",
            workflow_preset: "plan.mode",
          }),
        },
      }),
    );
  });

  it("turns composer Codex Goal marker into bounded goal metadata", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", {
        text: "/codex goal\nFinish the hardening pass",
        files: [],
      });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    const payload = startTurn.mock.calls[0]?.[0];
    const context = (payload?.metadata as { context?: Record<string, unknown> })
      ?.context;
    expect(payload).toEqual(
      expect.objectContaining({
        input: "Finish the hardening pass",
      }),
    );
    expect(payload).not.toHaveProperty("planningMode");
    expect(context).toMatchObject({
      workflow_mode: "goal",
      completion_policy: "goal",
      goal_mode: true,
      mode_preset: "goal.mode",
      workflow_preset: "goal.mode",
    });
  });

  it("reads saved compact budget at send time", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() => useThreadStreamRealtime({threadId:"th-test",model:"gpt-test", context:{model_scope:"task"}}));
    localStorage.setItem("echo:codex-context-budget:local:gpt-test", "64000");
    act(() => { result.current[1]("th-test", {text:"budget check",files:[]}); });
    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn.mock.calls[0]?.[0]?.metadata?.context?.codex_autocompact).toBe(64000);
    localStorage.removeItem("echo:codex-context-budget:local:gpt-test");
  });

  it("sends selected reasoning effort as top-level turn effort", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: {
          permission_mode: "default",
          reasoning_effort: "xhigh",
        },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "solve the hard bit", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        effort: "xhigh",
        metadata: {
          context: expect.objectContaining({
            reasoning_effort: "xhigh",
          }),
        },
      }),
    );
  });

  it("keeps reasoning off in provider metadata but omits invalid turn effort", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: {
          permission_mode: "default",
          reasoning_effort: "off",
        },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "answer directly", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    const payload = startTurn.mock.calls[0]?.[0];
    expect(payload).not.toHaveProperty("effort");
    expect(payload?.metadata).toEqual({
      context: expect.objectContaining({ reasoning_effort: "off" }),
    });
  });

  it("maps legacy full access to bypassPermissions", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "full" },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "hello", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    const payload = startTurn.mock.calls[0]?.[0];
    expect(payload).toEqual(
      expect.objectContaining({
        approvalPolicy: "never",
        sandboxPolicy: {
          type: "dangerFullAccess",
          networkAccess: true,
        },
        metadata: {
          context: expect.objectContaining({
            permission_mode: "bypassPermissions",
            sandbox_mode: "full",
            execution_environment: "local",
          }),
        },
      }),
    );
    expect(payload).not.toHaveProperty("planningMode");
  });

  it("wraps send failures in an Error so BaseStream.error keeps its type", async () => {
    const startTurn = vi
      .fn()
      .mockRejectedValue(new Error("websocket closed (1006)"));
    mockRealtime(startTurn);
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "hello", files: [] });
    });

    await waitFor(() => expect(result.current[0].error).toBeInstanceOf(Error));
    // message-list keys its network styling off `.message`; wrapping
    // must keep the original text intact.
    expect(result.current[0].error?.message).toBe("websocket closed (1006)");
  });

  it("clears a local send failure after reconnect and successful resume", async () => {
    const startTurn = vi
      .fn()
      .mockRejectedValue(new Error("websocket closed (1006)"));
    const realtime = {
      state: makeConversation([]),
      connected: true,
      startTurn,
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    };
    vi.mocked(useRealtimeThread).mockImplementation(() => realtime);
    const { result, rerender } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "hello", files: [] });
    });
    await waitFor(() =>
      expect(result.current[0].error?.message).toBe("websocket closed (1006)"),
    );

    realtime.connected = false;
    realtime.state = {
      ...makeConversation([]),
      resumeState: "needsResume",
    };
    rerender();
    expect(result.current[0].error?.message).toBe("websocket closed (1006)");

    realtime.connected = true;
    realtime.state = {
      ...makeConversation([]),
      resumeState: "resuming",
    };
    rerender();
    expect(result.current[0].error?.message).toBe("websocket closed (1006)");

    realtime.state = makeConversation([]);
    rerender();
    await waitFor(() => expect(result.current[0].error).toBeUndefined());
  });

  it("keeps a local send failure when reconnect cannot resume the thread", async () => {
    const startTurn = vi
      .fn()
      .mockRejectedValue(new Error("unknown thread th-test"));
    const realtime = {
      state: makeConversation([]),
      connected: true,
      startTurn,
      resolveApproval: vi.fn(),
      resume: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn().mockResolvedValue(undefined),
      compact: vi.fn().mockResolvedValue({ compacted: false }),
      decideHunk: vi.fn().mockResolvedValue(undefined),
    };
    vi.mocked(useRealtimeThread).mockImplementation(() => realtime);
    const { result, rerender } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "default" },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "hello", files: [] });
    });
    await waitFor(() =>
      expect(result.current[0].error?.message).toBe("unknown thread th-test"),
    );

    realtime.connected = false;
    realtime.state = {
      ...makeConversation([]),
      resumeState: "needsResume",
    };
    rerender();
    realtime.connected = true;
    rerender();

    expect(result.current[0].error?.message).toBe("unknown thread th-test");
  });

  it("sends plan permission mode as planningMode without auto approval", async () => {
    const startTurn = mockRealtime();
    const { result } = renderHook(() =>
      useThreadStreamRealtime({
        threadId: "th-test",
        context: { permission_mode: "plan" },
      }),
    );

    act(() => {
      result.current[1]("th-test", { text: "make a plan first", files: [] });
    });

    await waitFor(() => expect(startTurn).toHaveBeenCalled());
    expect(startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalPolicy: "on-request",
        sandboxPolicy: {
          type: "workspaceWrite",
          // Plan mode defaults to network denied too.
          networkAccess: false,
        },
        planningMode: true,
        metadata: {
          context: expect.objectContaining({
            permission_mode: "plan",
            sandbox_mode: "sandbox",
            execution_environment: "sandbox",
          }),
        },
      }),
    );
  });
});
