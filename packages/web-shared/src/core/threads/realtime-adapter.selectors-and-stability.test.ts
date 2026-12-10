import { describe, expect, it } from "vitest";

import type {
  Conversation,
  ErrorItem,
  Turn,
} from "@/core/realtime/items";
import { emptyConversation } from "@/core/realtime/items";
import { reduce } from "@/core/realtime/reducer";

import {
  conversationIsLoading,
  conversationLastError,
  conversationStreamingMessage,
  conversationToAgentThreadState,
  splitReactTrace,
} from "./realtime-adapter";
import {
  makeConv,
  makeTurn,
  userMsg,
  agentMsg,
  reasoning,
  cmd,
  verification,
  errorItem,
} from "./realtime-adapter.test-helpers";
import {
  liveToolEventsFromConversation,
  liveToolEventsFromLastTurn,
} from "./use-thread-stream-realtime";

describe("conversationIsLoading", () => {
  it("returns true when last turn is inProgress", () => {
    const conv = makeConv([
      makeTurn([userMsg("q"), agentMsg("a")], "completed"),
      makeTurn([userMsg("q2")], "inProgress"),
    ]);
    expect(conversationIsLoading(conv)).toBe(true);
  });

  it("returns false when last turn is completed", () => {
    expect(
      conversationIsLoading(
        makeConv([makeTurn([userMsg("q"), agentMsg("a")], "completed")]),
      ),
    ).toBe(false);
  });

  it("returns false on an empty conversation", () => {
    expect(conversationIsLoading(makeConv([]))).toBe(false);
  });
});

describe("conversationStreamingMessage", () => {
  it("returns the active AI message while the latest turn is streaming", () => {
    const conv = makeConv([
      makeTurn(
        [
          userMsg("q"),
          reasoning("checking context"),
          {
            ...agentMsg("partial answer", "a-stream"),
            status: "inProgress",
          },
        ],
        "inProgress",
      ),
    ]);

    const streaming = conversationStreamingMessage(conv);

    expect(streaming).toMatchObject({
      type: "ai",
      id: "a-stream",
      content: "partial answer",
    });
    expect(streaming?.additional_kwargs?.reasoning_content).toBe(
      "checking context",
    );
  });

  it("returns a synthetic AI message for reasoning-only in-progress turns", () => {
    const conv = makeConv([
      makeTurn([userMsg("q"), reasoning("thinking")], "inProgress"),
    ]);

    const streaming = conversationStreamingMessage(conv);

    expect(streaming).toMatchObject({
      type: "ai",
      content: "",
    });
    expect(streaming?.additional_kwargs?.reasoning_content).toBe("thinking");
  });

  it("returns null after the latest turn is completed", () => {
    const conv = makeConv([
      makeTurn([userMsg("q"), agentMsg("done")], "completed"),
    ]);

    expect(conversationStreamingMessage(conv)).toBeNull();
  });
});

describe("conversationLastError", () => {
  it("returns undefined when the last turn completed cleanly", () => {
    expect(
      conversationLastError(
        makeConv([makeTurn([userMsg("q"), agentMsg("a")], "completed")]),
      ),
    ).toBeUndefined();
  });

  it("returns an Error when the last turn failed", () => {
    const err = conversationLastError(
      makeConv([makeTurn([userMsg("q"), errorItem("boom")], "failed")]),
    );
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toBe("boom");
  });

  it("falls back to turn.error.message if no ErrorItem is present", () => {
    const turn: Turn = {
      ...makeTurn([userMsg("q")], "failed"),
      error: { message: "transport closed" },
    };
    const err = conversationLastError(makeConv([turn]));
    expect(err?.message).toBe("transport closed");
  });

  it("surfaces a failed verification item as the last-turn error", () => {
    const err = conversationLastError(
      makeConv([
        makeTurn(
          [
            userMsg("q"),
            {
              ...verification("verification required"),
              status: "failed",
              kind: "manual",
              summary:
                "Code changes were produced but no verification step was recorded before final answer.",
            },
          ],
          "failed",
        ),
      ]),
    );

    expect(err?.message).toBe(
      "Code changes were produced but no verification step was recorded before final answer.",
    );
  });

  it("does not surface no-output planner placeholders as user-visible errors", () => {
    const err = conversationLastError(
      makeConv([
        makeTurn(
          [userMsg("深度调研"), agentMsg("[planner] (no output)")],
          "failed",
        ),
      ]),
    );

    expect(err).toBeUndefined();
  });
});

describe("conversationToAgentThreadState · identity stability", () => {
  // The realtime reducer keeps Turn/Item identity stable for anything a
  // delta didn't touch; the adapter must carry that stability through to
  // Message objects so MemoizedGroup/MessageListItem memo layers hold
  // during streaming.

  it("reuses Message references for unchanged turns across calls", () => {
    const turnA = makeTurn([userMsg("q1", "u1"), agentMsg("a1", "ai1")]);
    const turnB: Turn = {
      ...makeTurn([userMsg("q2", "u2"), agentMsg("a2", "ai2")]),
      id: "t2",
    };

    const first = conversationToAgentThreadState(makeConv([turnA, turnB]));
    const second = conversationToAgentThreadState(makeConv([turnA, turnB]));

    // Top-level array is fresh, entries are identical references.
    expect(second.messages).not.toBe(first.messages);
    expect(second.messages).toHaveLength(4);
    second.messages.forEach((message, index) => {
      expect(message).toBe(first.messages[index]);
    });
  });

  it("rebuilds only the changed turn and keeps untouched-item messages stable inside it", () => {
    const sharedUser = userMsg("q", "u1");
    const turnV1: Turn = {
      ...makeTurn([sharedUser, agentMsg("partial", "ai1")], "inProgress"),
    };
    const first = conversationToAgentThreadState(makeConv([turnV1]));

    // Simulate a streaming delta: the reducer rebuilds the turn and the
    // streaming item but keeps the untouched user item reference.
    const turnV2: Turn = {
      ...turnV1,
      items: [sharedUser, agentMsg("partial answer grown", "ai1")],
    };
    const second = conversationToAgentThreadState(makeConv([turnV2]));

    expect(second.messages[0]).toBe(first.messages[0]);
    expect(second.messages[1]).not.toBe(first.messages[1]);
    expect(second.messages[1]?.content).toBe("partial answer grown");
  });

  it("keeps the streaming message reference aligned with the mapped list", () => {
    const turn = makeTurn(
      [
        userMsg("q", "u1"),
        { ...agentMsg("partial", "ai1"), status: "inProgress" as const },
      ],
      "inProgress",
    );
    const conv = makeConv([turn]);

    const mapped = conversationToAgentThreadState(conv);
    const streaming = conversationStreamingMessage(conv);

    expect(streaming).toBe(mapped.messages[1]);
  });

  it("surfaces late-arriving grounding as a new message identity", () => {
    const items: Turn["items"] = [userMsg("q", "u1"), agentMsg("ans", "ai1")];
    const bare = makeTurn(items);
    const first = conversationToAgentThreadState(makeConv([bare]));

    const grounded: Turn = {
      ...bare,
      grounding: [{ kind: "doc", title: "Doc", path: "doc.md" }],
    };
    const second = conversationToAgentThreadState(makeConv([grounded]));

    expect(second.messages[1]).not.toBe(first.messages[1]);
    expect(second.messages[1]?.additional_kwargs?.grounding).toEqual(
      grounded.grounding,
    );
    // The pre-grounding snapshot must not have been mutated in place.
    expect(first.messages[1]?.additional_kwargs?.grounding).toBeUndefined();
  });

  it("keeps historical turn messages reference-stable across a single-token delta on the last turn", () => {
    const turnA: Turn = {
      ...makeTurn([userMsg("q1", "u1"), agentMsg("a1", "ai1")]),
      id: "ta",
    };
    const turnB: Turn = {
      ...makeTurn(
        [
          userMsg("q2", "u2"),
          { ...agentMsg("partial", "ai2"), status: "inProgress" as const },
        ],
        "inProgress",
      ),
      id: "tb",
    };

    let conv = reduce(emptyConversation("th-test"), {
      method: "turn/completed",
      params: { threadId: "th-test", turn: turnA },
    }).next;
    conv = reduce(conv, {
      method: "turn/started",
      params: { threadId: "th-test", turn: turnB },
    }).next;

    const before = conversationToAgentThreadState(conv);

    // A single token appended to the last turn's agentMessage.
    const after = reduce(conv, {
      method: "item/agentMessage/delta",
      params: {
        threadId: "th-test",
        turnId: "tb",
        itemId: "ai2",
        delta: " answer",
      },
    }).next;
    const afterState = conversationToAgentThreadState(after);

    // The historical turn's messages keep their object identity.
    expect(afterState.messages[0]).toBe(before.messages[0]);
    expect(afterState.messages[1]).toBe(before.messages[1]);
    // The untouched streaming user message in the last turn stays stable too.
    expect(afterState.messages[2]).toBe(before.messages[2]);
    // The streamed agentMessage grows and gets a fresh identity.
    expect(afterState.messages[3]?.content).toBe("partial answer");
    expect(afterState.messages[3]).not.toBe(before.messages[3]);
  });
});

describe("liveToolEvents identity stability", () => {
  // Same contract as the message mapping: unchanged items must yield
  // reference-equal LiveToolEvents across calls so downstream
  // memo/snapshot layers keyed on identity keep working while streaming.

  it("reuses LiveToolEvent references for unchanged items across calls", () => {
    const conv = makeConv([makeTurn([userMsg("q"), cmd("echo hi", "c1")])]);

    const first = liveToolEventsFromConversation(conv);
    const second = liveToolEventsFromConversation(conv);

    // Unchanged turns + approvals → the array identity is stable too.
    expect(second).toBe(first);
    expect(second).toHaveLength(1);
    expect(second[0]).toBe(first[0]);
  });

  it("keeps the array reference stable across a non-turn state update", () => {
    const conv1 = makeConv([makeTurn([userMsg("q"), cmd("echo hi", "c1")])]);
    const first = liveToolEventsFromConversation(conv1);

    // A thread/tokenUsage update rebuilds the Conversation but keeps the
    // same turns array reference — the derived events are unchanged.
    const conv2 = reduce(conv1, {
      method: "thread/tokenUsage/updated",
      params: { threadId: "th-test", tokenUsage: { total: 42 } },
    }).next;

    expect(conv2.turns).toBe(conv1.turns);
    expect(liveToolEventsFromConversation(conv2)).toBe(first);
  });

  it("keeps untouched-item events stable when a sibling item streams", () => {
    const done = cmd("echo done", "c1");
    const turnV1: Turn = makeTurn(
      [
        done,
        {
          ...cmd("sleep 100", "c2"),
          status: "inProgress" as const,
          aggregatedOutput: "",
        },
      ],
      "inProgress",
    );
    const first = liveToolEventsFromLastTurn(makeConv([turnV1]));

    const turnV2: Turn = {
      ...turnV1,
      items: [
        done,
        {
          ...cmd("sleep 100", "c2"),
          status: "inProgress" as const,
          aggregatedOutput: "tick\n",
        },
      ],
    };
    const second = liveToolEventsFromLastTurn(makeConv([turnV2]));

    expect(second[0]).toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
    expect(second[1]?.output).toBe("tick\n");
  });

  it("rebuilds events when the owning turn's completedAt lands", () => {
    const item = cmd("echo hi", "c1");
    const running: Turn = makeTurn([item], "inProgress");
    const first = liveToolEventsFromLastTurn(makeConv([running]));

    const finished: Turn = {
      ...running,
      status: "completed",
      completedAt: "2026-05-09T00:00:09Z",
    };
    const second = liveToolEventsFromLastTurn(makeConv([finished]));

    expect(second[0]).not.toBe(first[0]);
    expect(second[0]?.finishedAt).toBe(Date.parse("2026-05-09T00:00:09Z"));
  });
});

describe("splitReactTrace", () => {
  it("returns full text as finalAnswer when no markers", () => {
    expect(splitReactTrace("hello world")).toEqual({
      thought: "",
      publicUpdate: "",
      finalAnswer: "hello world",
    });
  });

  it("strips Thought/Action and surfaces Final Answer", () => {
    const trace = [
      "Thought: I need to look up the answer.",
      'Action: web_search({"q":"foo"})',
      "Observation: results...",
      "Thought: Now I have enough.",
      "Final Answer: 42 is the answer.",
    ].join("\n");
    const out = splitReactTrace(trace);
    expect(out.finalAnswer).toBe("42 is the answer.");
    expect(out.publicUpdate).toBe("");
    expect(out.thought).toContain("I need to look up");
    expect(out.thought).toContain("Now I have enough");
    expect(out.thought).not.toContain("web_search");
    expect(out.thought).not.toContain("Final Answer");
  });

  it("handles Chinese markers", () => {
    const trace = "思考: 这个问题需要分析。\n最终答案: 42";
    const out = splitReactTrace(trace);
    expect(out.finalAnswer).toBe("42");
    expect(out.publicUpdate).toBe("");
    expect(out.thought).toBe("这个问题需要分析。");
  });

  it("keeps Update as public progress instead of thought or final answer", () => {
    const trace = [
      "Thought: private planning.",
      "Update: 我先核对两端协议字段，确认是否一致。",
      'Action: read_file({"path":"items.py"})',
    ].join("\n");
    const out = splitReactTrace(trace);
    expect(out.finalAnswer).toBe("");
    expect(out.publicUpdate).toBe("我先核对两端协议字段，确认是否一致。");
    expect(out.thought).toBe("");
    expect(JSON.stringify(out)).not.toContain("read_file");
  });

  it("does not mix Update into the final answer", () => {
    const trace = [
      "Thought: private planning.",
      "Update: 已确认字段一致，接下来收拢结论。",
      "Final Answer: 两端字段一致。",
    ].join("\n");
    const out = splitReactTrace(trace);
    expect(out.publicUpdate).toBe("已确认字段一致，接下来收拢结论。");
    expect(out.finalAnswer).toBe("两端字段一致。");
    expect(out.finalAnswer).not.toContain("Update");
  });

  it("falls back to thought when no Final Answer yet", () => {
    const trace = "Thought: still thinking…\nAction: foo()";
    const out = splitReactTrace(trace);
    expect(out.finalAnswer).toBe("");
    expect(out.publicUpdate).toBe("");
    // Final thought is held back as the in-progress placeholder; with
    // only one thought, the held-back set is empty.
    expect(out.thought).toBe("");
  });

  it("uses LAST Final Answer when multiple present", () => {
    const trace = "Final Answer: first\nThought: oops\nFinal Answer: second";
    expect(splitReactTrace(trace).finalAnswer).toBe("second");
  });

  it("preserves markdown inside Final Answer", () => {
    const trace =
      "Thought: prep.\nFinal Answer: # Title\n\n- a\n- b\n\n```js\nx=1\n```";
    const out = splitReactTrace(trace);
    expect(out.finalAnswer).toContain("# Title");
    expect(out.finalAnswer).toContain("```js");
  });
});
