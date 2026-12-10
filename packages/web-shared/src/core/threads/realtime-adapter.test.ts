import { describe, expect, it } from "vitest";

import type { AIMessage } from "@/core/api/types";
import type {
  CommandExecutionItem,
  SteeringUserMessageItem,
  Turn,
  UserMessageItem,
} from "@/core/realtime/items";

import {
  conversationIsLoading,
  conversationToAgentThreadState,
} from "./realtime-adapter";
import {
  makeConv,
  makeTurn,
  userMsg,
  agentMsg,
  reasoning,
  planItem,
  cmd,
  mcp,
  fileChange,
  artifact,
  verification,
  todoList,
  errorItem,
} from "./realtime-adapter.test-helpers";

it("projects the actual turn engine onto messages independently of persona", () => {
  const turn = makeTurn([agentMsg("done")]);
  turn.execution = {
    engine: "codex", driver: "codex_app_server", reason: "role_backend",
    phase: "verification", invocation: 2,
  };
  const state = conversationToAgentThreadState(makeConv([turn]));
  const message = state.messages.find((entry) => entry.type === "ai");
  expect(message?.additional_kwargs.execution_engine).toBe("codex");
  expect(message?.additional_kwargs.execution).toEqual(turn.execution);
  expect(message?.additional_kwargs.turn_duration_ms).toBe(1_000);
});

it("keeps OpenCode evidence on the tool record that anchors a grouped answer", () => {
  const turn = makeTurn([cmd("opencode.websearch"), agentMsg("done")]);
  turn.execution = {
    engine: "opencode", driver: "opencode_server", reason: "explicit_engine",
    phase: "primary", invocation: 1,
  };
  const state = conversationToAgentThreadState(makeConv([turn]));
  const messages = state.messages.filter((entry) => entry.type === "ai");
  expect(messages.length).toBeGreaterThan(1);
  expect(messages.every((entry) => entry.additional_kwargs.execution_engine === "opencode")).toBe(true);
});

describe("conversationToAgentThreadState · userMessage", () => {
  it("maps a userMessage to a HumanMessage", () => {
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([userMsg("hello")])]),
    );
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]).toMatchObject({
      type: "human",
      content: "hello",
      id: "u1",
    });
  });

  it("attaches attachments when present", () => {
    const u: UserMessageItem = {
      ...userMsg("with file"),
      attachments: [{ name: "a.txt", size: 10 }],
    };
    const state = conversationToAgentThreadState(makeConv([makeTurn([u])]));
    expect(state.messages[0]?.additional_kwargs).toEqual({
      attachments: [{ name: "a.txt", size: 10 }],
      created_at: "2026-05-09T00:00:00Z",
    });
  });

  it("keeps child reports inside the owning assistant turn", () => {
    const childReport: SteeringUserMessageItem = {
      id: "child-report-1",
      type: "steeringUserMessage",
      status: "completed",
      createdAt: "2026-05-09T00:00:00Z",
      text: "[子代理报告] README 已完成",
      targetTurnId: "t1",
      source: "subagent_report",
    };
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("检查两个文件"),
          agentMsg("正在并行检查", "a-progress"),
          childReport,
          agentMsg("检查完成", "a-final"),
        ]),
      ]),
    );

    expect(
      state.messages.filter((message) => message.type === "human"),
    ).toHaveLength(1);
    expect(
      state.messages.some((message) =>
        String(message.content).includes("[子代理报告]"),
      ),
    ).toBe(false);
  });

  it("keeps ordinary human steering visible", () => {
    const steering: SteeringUserMessageItem = {
      id: "human-steering-1",
      type: "steeringUserMessage",
      status: "completed",
      createdAt: "2026-05-09T00:00:00Z",
      text: "顺便检查许可证",
      targetTurnId: "t1",
      source: "user",
    };
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([userMsg("检查项目"), steering])]),
    );

    expect(
      state.messages.filter((message) => message.type === "human"),
    ).toHaveLength(2);
  });
});


describe("conversationToAgentThreadState · plan", () => {
  it("attaches plan to the next agentMessage as thinking_plan", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("q"),
          planItem("1. do X\n2. do Y"),
          agentMsg("doing"),
        ]),
      ]),
    );
    const ai = state.messages[1] as {
      additional_kwargs?: Record<string, unknown>;
    };
    expect(ai.additional_kwargs?.thinking_plan).toBe("1. do X\n2. do Y");
  });
});

describe("conversationToAgentThreadState · tool calls", () => {
  it("turns commandExecution into a named tool_call on the trailing AIMessage", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("ls"),
          cmd("list_cwd", "c1", {
            inputPreview: { path: "/tmp" },
            effectReceipt: {
              effectKey: "effect:v1:c1",
              callId: "c1",
              state: "indeterminate",
              reason: "outcome unknown",
              fencingToken: 4,
            },
          }),
          agentMsg("see output above"),
        ]),
      ]),
    );
    const ai = state.messages[1] as {
      tool_calls?: Array<{
        name: string;
        args: Record<string, unknown>;
        effectReceipt?: { effectKey: string };
      }>;
    };
    expect(ai.tool_calls).toHaveLength(1);
    expect(ai.tool_calls?.[0]?.name).toBe("list_cwd");
    expect(ai.tool_calls?.[0]?.args).toMatchObject({
      path: "/tmp",
      command: "list_cwd",
      exit_code: 0,
    });
    expect(ai.tool_calls?.[0]?.effectReceipt?.effectKey).toBe("effect:v1:c1");
  });

  it("turns mcpToolCall into a tool_call with server.tool name", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([userMsg("q"), mcp("git", "status"), agentMsg("clean")]),
      ]),
    );
    const ai = state.messages[1] as { tool_calls?: Array<{ name: string }> };
    expect(ai.tool_calls?.[0]?.name).toBe("git.status");
  });

  it("emits each tool_call as its own message in declared order", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("q"),
          cmd("echo 1", "c1"),
          mcp("git", "status", "m1"),
          cmd("echo 2", "c2"),
          agentMsg("done"),
        ]),
      ]),
    );
    // Tools are no longer buffered into one trailing AIMessage; each is
    // an independent message, so collect tool_call ids across messages
    // and assert they keep the declared (timeline) order.
    const toolCallIds = state.messages.flatMap((message) =>
      ((message as AIMessage).tool_calls ?? []).map((tc) => tc.id),
    );
    expect(toolCallIds).toEqual(["c1", "m1", "c2"]);
    expect(state.messages.map((message) => message.id)).toEqual([
      "u1",
      "c1",
      "m1",
      "c2",
      "a1",
    ]);
  });
});

describe("conversationToAgentThreadState · fileChange", () => {
  it("collects paths into thread.artifacts", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("edit"),
          fileChange(["src/a.ts", "src/b.ts"]),
          agentMsg("done"),
        ]),
      ]),
    );
    expect(state.artifacts).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("also surfaces fileChange as a tool_call so the LiveToolTimeline sees it", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([userMsg("edit"), fileChange(["x.ts"]), agentMsg("ok")]),
      ]),
    );
    const ai = state.messages[1] as { tool_calls?: Array<{ name: string }> };
    expect(ai.tool_calls?.[0]?.name).toBe("file_change");
  });
});

describe("conversationToAgentThreadState · first-class control items", () => {
  it("collects artifact paths and surfaces verification as a tool call", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("q"),
          artifact("reports/out.pdf"),
          verification("pnpm test"),
          agentMsg("done"),
        ]),
      ]),
    );

    expect(state.artifacts).toContain("reports/out.pdf");
    // Verification is now its own tool message (not folded into the
    // trailing agentMessage), so locate it by tool name across messages.
    const verificationMessage = state.messages.find(
      (message) =>
        message.type === "ai" &&
        ((message as AIMessage).tool_calls ?? []).some(
          (tool) => tool.name === "verification",
        ),
    ) as AIMessage;
    expect(verificationMessage).toBeDefined();
    const verifyCall = verificationMessage.tool_calls?.find(
      (tool) => tool.name === "verification",
    );
    expect(verifyCall?.args).toMatchObject({
      command: "pnpm test",
      exit_code: 0,
      related_files: ["src/app.ts"],
    });
  });
});

describe("conversationToAgentThreadState · todo-list", () => {
  it("maps todo-list to thread.todos", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          todoList([
            { title: "do X", status: "in_progress" },
            { title: "do Y", status: "pending" },
          ]),
        ]),
      ]),
    );
    expect(state.todos).toEqual([
      { content: "do X", status: "in_progress" },
      { content: "do Y", status: "pending" },
    ]);
  });

  it("the latest todo-list update wins within a turn", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          todoList([{ title: "old", status: "pending" }], "td1"),
          todoList(
            [
              { title: "old", status: "completed" },
              { title: "new", status: "in_progress" },
            ],
            "td2",
          ),
        ]),
      ]),
    );
    expect(state.todos).toHaveLength(2);
    expect(state.todos?.[0]?.status).toBe("completed");
  });

  it("does not emit a message for the todo-list (no AIMessage placeholder)", () => {
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([todoList([{ title: "x", status: "pending" }])])]),
    );
    expect(state.messages).toEqual([]);
  });
});

describe("conversationToAgentThreadState · error", () => {
  it("surfaces error as an AIMessage with additional_kwargs.error", () => {
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([userMsg("q"), errorItem("LLM 500")], "failed")]),
    );
    expect(state.messages).toHaveLength(2);
    const ai = state.messages[1] as {
      type: string;
      additional_kwargs?: Record<string, unknown>;
    };
    expect(ai.type).toBe("ai");
    expect(ai.content).toBe("");
    const err = ai.additional_kwargs?.error as
      | Record<string, unknown>
      | undefined;
    expect(err?.message).toBe("LLM 500");
    expect(err?.will_retry).toBe(false);
  });
});

describe("conversationToAgentThreadState · interrupted turn", () => {
  it("creates an assistant receipt when interruption happens before first token", () => {
    const turn = makeTurn([userMsg("q")], "interrupted");
    turn.interruptReason = "connection closed";
    const state = conversationToAgentThreadState(makeConv([turn]));

    expect(state.messages).toHaveLength(2);
    expect(state.messages[1]).toMatchObject({
      id: `${turn.id}-interrupted-receipt`,
      type: "ai",
      content: "",
      additional_kwargs: {
        response_state: "interrupted",
        message_kind: "answer",
        interrupt_reason: "connection closed",
      },
    });
  });

  it("flushes leftover reasoning as a synthetic AI and keeps the running tool as its own card", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn(
          [userMsg("q"), reasoning("thinking…"), cmd("running")],
          "interrupted",
        ),
      ]),
    );
    expect(state.messages).toHaveLength(3);
    const ai = state.messages.find(
      (message) => message.additional_kwargs?.response_state === "interrupted",
    ) as {
      type: string;
      content: string;
      additional_kwargs?: Record<string, unknown>;
    };
    const runningTool = state.messages.find(
      (message) => message.id === "c1",
    ) as { tool_calls?: unknown[] };
    expect(ai.type).toBe("ai");
    expect(ai.content).toBe("");
    expect(ai.additional_kwargs?.reasoning_content).toBe("thinking…");
    expect(ai.additional_kwargs?.response_state).toBe("interrupted");
    // The in-flight command is emitted as an independent tool message
    // instead of being folded into the synthetic receipt.
    expect(runningTool.tool_calls).toHaveLength(1);
  });

  it("keeps interrupted answer drafts out of chat while preserving tool evidence", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn(
          [
            userMsg("q"),
            { ...agentMsg("partial answer"), messageKind: "commentary" },
            cmd("ls"),
          ],
          "interrupted",
        ),
      ]),
    );
    const aiMessages = state.messages.filter((m) => m.type === "ai") as Array<{
      content: string;
      additional_kwargs?: Record<string, unknown>;
      tool_calls?: unknown[];
    }>;
    expect(aiMessages.length).toBeGreaterThanOrEqual(2);
    expect(
      aiMessages.every((ai) => !ai.content.includes("partial answer")),
    ).toBe(true);
    expect(
      aiMessages.some(
        (ai) =>
          ai.additional_kwargs?.response_state === "interrupted" &&
          ai.additional_kwargs?.interrupted_draft === "partial answer",
      ),
    ).toBe(true);
    expect(
      aiMessages.some(
        (ai) => Array.isArray(ai.tool_calls) && ai.tool_calls.length > 0,
      ),
    ).toBe(true);
  });

  it("marks isLoading=false on a failed turn so the input box re-enables", () => {
    // P0-2 regression: a failed turn must not keep the loading flag
    // on. Otherwise the user cannot type a follow-up.
    const conv = makeConv([
      {
        ...makeTurn([userMsg("q"), reasoning("oh no")], "failed"),
        error: { message: "upstream 500" },
      },
    ]);
    expect(conversationIsLoading(conv)).toBe(false);
  });

  it("does NOT mark isLoading=true on a resumed in-progress turn synthesised by stale reconnect", () => {
    // P0-5 adjacent: when ``thread/resume`` returns a turn in
    // ``inProgress`` state but the run actually died on the server
    // (stale_in_progress_turn handler will close it), we still
    // surface it as loading until the synthesised turn/interrupted
    // arrives. This is the contract the realtime hook depends on.
    const conv = makeConv([
      makeTurn([userMsg("q"), reasoning("…")], "inProgress"),
    ]);
    expect(conversationIsLoading(conv)).toBe(true);
  });

  it("surfaces a tool_call that's still inProgress (waiting on user approval)", () => {
    // The approval round-trip is modelled as a commandExecution item
    // that stays inProgress until the user accepts. The adapter must
    // already surface that tool_call so the LiveToolTimeline can
    // render the approval card.
    const pendingCmd: CommandExecutionItem = {
      ...cmd("rm -rf /tmp/work"),
      status: "inProgress",
    };
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn(
          [userMsg("q"), reasoning("about to run"), pendingCmd],
          "inProgress",
        ),
      ]),
    );
    const ai = state.messages.find((m) => m.type === "ai") as
      | {
          tool_calls?: Array<{ name?: string; args?: unknown }>;
        }
      | undefined;
    expect(ai).toBeDefined();
    expect(ai!.tool_calls).toBeDefined();
    expect(ai!.tool_calls!.length).toBeGreaterThan(0);
    const call = ai!.tool_calls![0];
    expect(call.name).toBeTruthy();
  });
});

describe("conversationToAgentThreadState · paused task", () => {
  it("creates a resumable receipt with stable lifecycle coordinates", () => {
    const turn = makeTurn([userMsg("q")], "paused");
    turn.interruptReason = "iteration budget reached";
    turn.objectiveId = "objective-1";
    turn.taskId = "task-1";
    turn.checkpointId = 27;
    turn.outcomeReason = "iteration_near_limit";

    const state = conversationToAgentThreadState(makeConv([turn]));

    expect(state.messages[1]).toMatchObject({
      id: `${turn.id}-paused-receipt`,
      type: "ai",
      content: "",
      additional_kwargs: {
        response_state: "paused",
        interrupt_reason: "iteration budget reached",
        objective_id: "objective-1",
        task_id: "task-1",
        checkpoint_id: 27,
      },
    });
  });
});

describe("conversationToAgentThreadState · multi-turn", () => {
  it("accumulates messages across turns in order", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([userMsg("q1", "u1"), agentMsg("a1", "ai1")]),
        makeTurn([userMsg("q2", "u2"), agentMsg("a2", "ai2")]),
      ]),
    );
    expect(state.messages.map((m) => m.id)).toEqual(["u1", "ai1", "u2", "ai2"]);
  });
});

describe("conversationToAgentThreadState · base override", () => {
  it("preserves base.title and base.agent_roster", () => {
    const state = conversationToAgentThreadState(makeConv([]), {
      title: "My Thread",
      agent_roster: [{ name: "alice", display_name: "Alice", role: "tl" }],
    });
    expect(state.title).toBe("My Thread");
    expect(state.agent_roster?.[0]?.name).toBe("alice");
  });

  it("merges base.artifacts before turn-extracted ones", () => {
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([fileChange(["new.ts"])])]),
      { artifacts: ["pre-existing.ts"] },
    );
    expect(state.artifacts).toEqual(["pre-existing.ts", "new.ts"]);
  });
});

