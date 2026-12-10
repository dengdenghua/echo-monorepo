import { describe, expect, it } from "vitest";

import type { AIMessage } from "@/core/api/types";
import type {
  AgentMessageItem,
  Conversation,
  ReasoningItem,
  SubagentItem,
  Turn,
  VerificationItem,
} from "@/core/realtime/items";
import { emptyConversation } from "@/core/realtime/items";
import { reduce } from "@/core/realtime/reducer";

import {
  conversationLastError,
  conversationToAgentThreadState,
} from "./realtime-adapter";
import {
  makeConv,
  makeTurn,
  userMsg,
  agentMsg,
  reasoning,
  cmd,
  verification,
} from "./realtime-adapter.test-helpers";

describe("conversationToAgentThreadState · agentMessage + reasoning", () => {
  it("tolerates legacy turns with a missing items array", () => {
    const legacyTurn = {
      ...makeTurn([]),
      items: undefined,
    } as unknown as Turn;

    expect(() =>
      conversationToAgentThreadState(makeConv([legacyTurn])),
    ).not.toThrow();
    expect(
      conversationToAgentThreadState(makeConv([legacyTurn])).messages,
    ).toEqual([]);
  });

  it("tolerates legacy reasoning records without a summary array", () => {
    const legacyReasoning = {
      ...reasoning(""),
      summary: undefined,
    } as unknown as ReasoningItem;

    expect(() =>
      conversationToAgentThreadState(
        makeConv([makeTurn([legacyReasoning, agentMsg("answer")])]),
      ),
    ).not.toThrow();
  });

  it("sanitizes legacy planner errors and repairs their member status", () => {
    const leaked = "[planner error] LLM response lacks JSON: '稍后我再处理。'";
    const member: SubagentItem = {
      id: "member-1",
      type: "subagent",
      status: "completed",
      createdAt: "2026-05-09T00:00:00Z",
      subagentId: "general",
      role: "cowork",
      name: "Eve",
      codename: "Eve",
      avatar: null,
      summary: leaked,
      error: null,
      iterationCount: 1,
      filesTouched: [],
    };
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          member,
          agentMsg(leaked),
          agentMsg("协作汇总: 5 位成员已回应；优先采纳 general 的视角继续。"),
        ]),
      ]),
    );

    const memberTool = state.messages.find(
      (message) =>
        message.type === "ai" &&
        message.tool_calls?.some((toolCall) => toolCall.name === "subagent"),
    ) as AIMessage;
    expect(memberTool.tool_calls?.[0]?.args).toMatchObject({
      status: "failed",
      summary: null,
      error: "该成员当时未能生成有效回复。",
    });
    const answer = state.messages.find(
      (message) => message.type === "ai" && message.content,
    ) as AIMessage;
    expect(answer.content).toBe("该成员当时未能生成有效回复。");
    expect(
      state.messages.some(
        (message) =>
          message.type === "ai" &&
          message.content ===
            "协作汇总：本轮部分成员未能生成有效回复，已按失败状态展示。",
      ),
    ).toBe(true);
    expect(
      state.messages.some(
        (message) =>
          typeof message.content === "string" &&
          message.content.includes("优先采纳 general"),
      ),
    ).toBe(false);
  });

  it("marks legacy length-ranked group summaries as not newly validated", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          agentMsg(
            "协作汇总: 6 位成员已回应；采用并行圆桌；主要观点来自 Kane。",
          ),
        ]),
      ]),
    );

    const answer = state.messages.find(
      (message) => message.type === "ai" && message.content,
    ) as AIMessage;
    expect(answer.content).toBe(
      "协作汇总: 6 位成员已回应；采用并行圆桌。 历史记录未经过新版协作验收。",
    );
    expect(answer.content).not.toContain("主要观点来自 Kane");
  });

  it("keeps the terminal narrative stable across reversed turn lifecycle events", () => {
    const completed = makeTurn(
      [
        userMsg("inspect"),
        {
          ...agentMsg("checking", "progress"),
          messageKind: "commentary",
          timelineSequence: 1,
        },
        cmd("read_file", "tool", {
          timelineSequence: 2,
          parentItemId: "progress",
        }),
        {
          ...agentMsg("The inspection is complete.", "answer"),
          timelineSequence: 3,
          parentItemId: "tool",
        },
      ],
      "completed",
    );
    const afterCompletion = reduce(emptyConversation("th-test"), {
      method: "turn/completed",
      params: { threadId: "th-test", turn: completed },
    }).next;
    const afterLateStart = reduce(afterCompletion, {
      method: "turn/started",
      params: {
        threadId: "th-test",
        turn: makeTurn([userMsg("inspect")], "inProgress"),
      },
    }).next;

    const state = conversationToAgentThreadState(afterLateStart);

    expect(afterLateStart.turns[0]?.status).toBe("completed");
    expect(state.messages.map((message) => message.content)).toEqual([
      "inspect",
      "checking",
      // Tool items are emitted as their own empty-content AI messages so
      // they render as independent inline cards at their timeline position.
      "",
      "The inspection is complete.",
    ]);
    expect((state.messages[1] as AIMessage).additional_kwargs).toMatchObject({
      public_progress: true,
      timeline_sequence: 1,
    });
    expect((state.messages[2] as AIMessage).tool_calls?.[0]).toMatchObject({
      id: "tool",
      timelineSequence: 2,
      parentItemId: "progress",
    });
  });

  it("stamps the AI message with the earliest reasoning createdAt", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn(
          [reasoning("thinking hard"), agentMsg("The answer.", "a-ans")],
          "completed",
        ),
      ]),
    );
    const ai = state.messages.find((message) => message.type === "ai") as
      | AIMessage
      | undefined;
    expect(ai?.additional_kwargs?.created_at).toBe("2026-05-09T00:00:00Z");
  });

  it("stamps commentary with its own createdAt, not the turn's earliest", () => {
    const commentary: AgentMessageItem = {
      ...agentMsg("先同步一下进度。", "p1"),
      messageKind: "commentary",
      createdAt: "2026-05-09T00:00:30Z",
    };
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn(
          [
            reasoning("thinking hard"),
            commentary,
            agentMsg("The answer.", "a-ans"),
          ],
          "completed",
        ),
      ]),
    );
    const commentaryMsg = state.messages.find(
      (message) => message.type === "ai" && message.id === "p1",
    ) as AIMessage | undefined;
    const answerMsg = state.messages.find(
      (message) => message.type === "ai" && message.id === "a-ans",
    ) as AIMessage | undefined;
    expect(commentaryMsg?.additional_kwargs?.created_at).toBe(
      "2026-05-09T00:00:30Z",
    );
    // The final answer keeps the earliest reasoning start time.
    expect(answerMsg?.additional_kwargs?.created_at).toBe(
      "2026-05-09T00:00:00Z",
    );
  });

  it("preserves public commentary as distinct non-terminal messages", () => {
    const firstCommentary: AgentMessageItem = {
      ...agentMsg("首轮扫描确认事件桥负责三类流。", "p1"),
      messageKind: "commentary",
      phaseId: "turn-1:progress:1",
      progressSequence: 1,
      timelineSequence: 1,
    };
    const secondCommentary: AgentMessageItem = {
      ...agentMsg("本地分析进一步确认工具结果会先完成再进入下一轮。", "p2"),
      messageKind: "commentary",
      phaseId: "turn-1:progress:2",
      parentItemId: "c1",
      progressSequence: 2,
      timelineSequence: 3,
    };
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("analyze"),
          reasoning("inspect bridge", "r1"),
          firstCommentary,
          cmd("read_file", "c1", {
            timelineSequence: 2,
            parentItemId: "p1",
            phaseId: "turn-1:progress:1",
          }),
          reasoning("compare reducer", "r2"),
          secondCommentary,
          cmd("typecheck", "c2"),
          agentMsg("最终汇总", "a-final"),
        ]),
      ]),
    );

    expect(state.messages.map((message) => message.content)).toEqual([
      "analyze",
      "首轮扫描确认事件桥负责三类流。",
      "",
      "本地分析进一步确认工具结果会先完成再进入下一轮。",
      "",
      "最终汇总",
    ]);
    const byId = (id: string) =>
      state.messages.find((message) => message.id === id) as AIMessage;
    const first = byId("p1");
    const second = byId("p2");
    expect(first.additional_kwargs?.public_progress).toBe(true);
    expect(second.additional_kwargs?.public_progress).toBe(true);
    expect(first.additional_kwargs?.phase_id).toBe("turn-1:progress:1");
    expect(first.additional_kwargs?.progress_sequence).toBe(1);
    expect(first.additional_kwargs?.timeline_sequence).toBe(1);
    expect(second.additional_kwargs?.phase_id).toBe("turn-1:progress:2");
    expect(second.additional_kwargs?.parent_item_id).toBe("c1");
    expect(second.additional_kwargs?.progress_sequence).toBe(2);
    expect(second.additional_kwargs?.timeline_sequence).toBe(3);
    // Each tool item is its own message with a single tool_call carrying
    // the timeline coordinates it was declared with.
    expect(byId("c1").tool_calls?.[0]).toMatchObject({
      id: "c1",
      timelineSequence: 2,
      parentItemId: "p1",
      phaseId: "turn-1:progress:1",
    });
    expect(byId("c2").tool_calls?.[0]?.id).toBe("c2");
  });

  it("does not dedupe a final answer against an identical public checkpoint", () => {
    const repeated = "已确认事件顺序正确，并且所有相关测试均已通过。";
    const checkpoint: AgentMessageItem = {
      ...agentMsg(repeated, "progress"),
      messageKind: "commentary",
    };
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([userMsg("verify"), checkpoint, agentMsg(repeated, "final")]),
      ]),
    );

    expect(state.messages).toHaveLength(3);
    expect(state.messages[1]?.additional_kwargs?.public_progress).toBe(true);
    expect(state.messages[2]?.additional_kwargs?.public_progress).not.toBe(
      true,
    );
  });

  it("keeps the answer when completion-like reasoning follows commentary", () => {
    const checkpoint: AgentMessageItem = {
      ...agentMsg(
        "已读取官方来源，接下来提取与问题直接相关的结论。",
        "progress",
      ),
      messageKind: "commentary",
    };
    const finalAnswer =
      "根据官方 issue，按 Esc 追加提示词会暂停当前活动目标；来源：https://github.com/openai/codex/issues/31218";
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("读取 issue 后给一句结论"),
          cmd("fetch_url", "fetch-1"),
          reasoning("官方页面已读取，证据足够。", "r1"),
          checkpoint,
          reasoning(
            "现在需要给 Final Answer。问题已经结束，不需要更多工具调用。",
            "r2",
          ),
          agentMsg(finalAnswer, "final"),
        ]),
      ]),
    );

    expect(state.messages.map((message) => message.content)).toEqual([
      "读取 issue 后给一句结论",
      // The fetch command renders as its own inline card BEFORE the
      // commentary that follows it — its real timeline position.
      "",
      "已读取官方来源，接下来提取与问题直接相关的结论。",
      finalAnswer,
    ]);
    const checkpointMessage = state.messages.find(
      (m) => m.id === "progress",
    ) as AIMessage | undefined;
    const finalMessage = state.messages.find((m) => m.id === "final") as
      | AIMessage
      | undefined;
    expect(checkpointMessage?.additional_kwargs?.public_progress).toBe(true);
    expect(finalMessage?.additional_kwargs?.public_progress).not.toBe(true);
  });

  it("collapses reasoning before agentMessage into reasoning_content", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("q"),
          reasoning("step 1\nstep 2"),
          agentMsg("answer"),
        ]),
      ]),
    );
    expect(state.messages).toHaveLength(2);
    const ai = state.messages[1] as {
      type: string;
      content: string;
      additional_kwargs?: Record<string, unknown>;
    };
    expect(ai.type).toBe("ai");
    expect(ai.content).toBe("answer");
    expect(ai.additional_kwargs?.reasoning_content).toBe("step 1\nstep 2");
    expect(ai.additional_kwargs?.message_kind).toBe("answer");
  });

  it("moves a failed agent response out of chat and into structured detail", () => {
    const failedAnswer: AgentMessageItem = {
      ...agentMsg(
        "任务未能完成：内部守卫要求缺少执行证据。\n\n完整诊断详情。",
        "failed-answer",
      ),
      status: "failed",
    };
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([userMsg("analyze"), failedAnswer], "failed")]),
    );

    expect(state.messages).toHaveLength(2);
    const ai = state.messages[1] as AIMessage;
    expect(ai.content).toBe("");
    expect(ai.additional_kwargs?.response_state).toBe("failed");
    expect(ai.additional_kwargs?.error).toMatchObject({
      message: "任务未能完成：内部守卫要求缺少执行证据。\n\n完整诊断详情。",
      info: { code: "agent_response_failed" },
    });
    expect(
      conversationLastError(
        makeConv([makeTurn([userMsg("analyze"), failedAnswer], "failed")]),
      )?.message,
    ).toContain("内部守卫要求缺少执行证据");
  });

  it("sanitizes model-facing guard feedback from legacy failed turns", () => {
    const failedAnswer: AgentMessageItem = {
      ...agentMsg(
        "任务未能完成：始终无法满足「final-answer completeness guard」要求。最后一次拦截原因: The proposed Final Answer only announces a future inspection. Execute the stated read action.",
        "legacy-guard-answer",
      ),
      status: "failed",
    };
    const conversation = makeConv([
      makeTurn([userMsg("optimize"), failedAnswer], "failed"),
    ]);
    const state = conversationToAgentThreadState(conversation);
    const ai = state.messages[1] as AIMessage;
    const error = ai.additional_kwargs?.error as
      | { message?: string }
      | undefined;

    expect(error?.message).toContain("尚未形成可交付结果");
    expect(error?.message).not.toMatch(
      /guard|Final Answer|Execute the stated/i,
    );
    expect(conversationLastError(conversation)?.message).toBe(error?.message);
  });

  it("adds a structured receipt to failed verification-only turns", () => {
    const failedVerification: VerificationItem = {
      ...verification("verification required"),
      status: "failed",
      kind: "manual",
      summary:
        "Code changes were produced but no verification step was recorded before final answer.",
    };
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([userMsg("edit"), failedVerification], "failed")]),
    );
    const receipt = state.messages.find(
      (message) => message.additional_kwargs?.response_state === "failed",
    ) as AIMessage | undefined;

    expect(receipt?.content).toBe("");
    expect(receipt?.additional_kwargs?.error).toMatchObject({
      info: { code: "verification_required" },
    });
  });

  it("labels a blocked_on_user hand-off as blocked, not failed", () => {
    // A genuine "needs your input" turn (blocked_on_user disposition) is a
    // hand-off, so the realtime layer must NOT render it as a red failure —
    // the sidebar shows a waiting state and the message stays amber.
    const turn: Turn = {
      ...makeTurn(
        [
          userMsg("deploy"),
          {
            ...agentMsg("git 提交被环境阻塞了,请确认后重试。"),
            status: "failed",
          },
        ],
        "failed",
      ),
      error: {
        message:
          "环境阻塞：pnpm 想在无 TTY 环境下交互确认删除 node_modules，因此中止了。",
        code: "pnpm_modules_purge_no_tty",
        disposition: "blocked_on_user",
        failure_kind: "environment",
      },
    };
    const state = conversationToAgentThreadState(makeConv([turn]));

    const ai = state.messages.find(
      (message) => message.type === "ai" && message.id === "a1",
    ) as AIMessage | undefined;
    expect(ai?.additional_kwargs?.response_state).toBe("blocked");
    expect(ai?.additional_kwargs?.error).toMatchObject({
      message:
        "环境阻塞：pnpm 想在无 TTY 环境下交互确认删除 node_modules，因此中止了。",
      info: {
        code: "pnpm_modules_purge_no_tty",
        disposition: "blocked_on_user",
        failure_kind: "environment",
      },
    });
  });

  it("merges multiple reasoning items into one block separated by blank lines", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("q"),
          reasoning("first", "r1"),
          reasoning("second", "r2"),
          agentMsg("done"),
        ]),
      ]),
    );
    const ai = state.messages[1] as {
      additional_kwargs?: Record<string, unknown>;
    };
    expect(ai.additional_kwargs?.reasoning_content).toBe("first\n\nsecond");
  });

  it("uses summary when content is empty", () => {
    const r: ReasoningItem = {
      ...reasoning(""),
      summary: ["bullet 1", "bullet 2"],
    };
    const state = conversationToAgentThreadState(
      makeConv([makeTurn([userMsg("q"), r, agentMsg("done")])]),
    );
    const ai = state.messages[1] as {
      additional_kwargs?: Record<string, unknown>;
    };
    expect(ai.additional_kwargs?.reasoning_content).toBe("bullet 1\nbullet 2");
  });

  it("bridges turn.grounding onto the final AI reply's additional_kwargs", () => {
    const grounding = [
      { kind: "doc" as const, title: "Hemolymph", path: "hemolymph.md" },
      { kind: "source" as const, title: "react_loop.py", path: "rl.py:501" },
    ];
    const turn: Turn = {
      ...makeTurn([userMsg("q"), agentMsg("grounded answer")]),
      grounding,
    };
    const state = conversationToAgentThreadState(makeConv([turn]));
    const ai = state.messages[1] as {
      type: string;
      additional_kwargs?: Record<string, unknown>;
    };
    expect(ai.type).toBe("ai");
    expect(ai.additional_kwargs?.grounding).toEqual(grounding);
    expect(state.latest_grounding).toEqual(grounding);
  });

  it("does not attach legacy teammate profile grounding to an AI reply", () => {
    const turn: Turn = {
      ...makeTurn([userMsg("q"), agentMsg("answer")]),
      grounding: [
        {
          kind: "doc",
          title: "✨ Luna · vibe_selling",
          path: "20-backend/26-agents/vibe_selling.md",
        },
      ],
    };
    const state = conversationToAgentThreadState(makeConv([turn]));
    expect(state.messages[1]?.additional_kwargs?.grounding).toBeUndefined();
  });

  it("anchors grounding before synthesis when a public narrative exists", () => {
    const grounding = [
      { kind: "source" as const, title: "items.py", path: "runtime/items.py" },
    ];
    const orient: AgentMessageItem = {
      ...agentMsg("我先核对字段定义。", "p-orient"),
      messageKind: "commentary",
    };
    const synthesis: AgentMessageItem = {
      ...agentMsg("证据已齐，开始收束。", "p-synthesis"),
      messageKind: "commentary",
    };
    const turn: Turn = {
      ...makeTurn([
        userMsg("q"),
        orient,
        synthesis,
        agentMsg("grounded answer", "answer"),
      ]),
      grounding,
    };

    const state = conversationToAgentThreadState(makeConv([turn]));
    expect(state.messages[1]?.additional_kwargs?.grounding).toEqual(grounding);
    expect(state.messages[2]?.additional_kwargs?.grounding).toBeUndefined();
    expect(state.messages[3]?.additional_kwargs?.grounding).toBeUndefined();
  });

  it("dedupes repeated final answers emitted in the same turn", () => {
    const answer = [
      "你想调研的是哪类 harness？",
      "",
      "- 宠物胸背带",
      "- 攀岩/户外安全带",
    ].join("\n");
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("做一个harness的调研"),
          agentMsg(
            `Thought: 需要先澄清品类。\n\nFinal Answer:\n\n${answer}`,
            "a1",
          ),
          reasoning("系统要求先创建 todo，所以补一个任务列表。", "r2"),
          agentMsg(`Final Answer:\n\n${answer}`, "a2"),
        ]),
      ]),
    );

    expect(state.messages).toHaveLength(2);
    expect(state.messages.map((message) => message.id)).toEqual(["u1", "a1"]);
    expect(state.messages[1]?.content).toBe(answer);
    expect(
      (state.messages[1]?.additional_kwargs as Record<string, unknown>)
        .reasoning_content,
    ).toContain("系统要求先创建 todo");
  });

  it("maps legacy Update-only ReAct text to a public commentary message", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("核对两个文件"),
          agentMsg(
            [
              "Thought: Need to inspect the two files.",
              "Update: 我先核对两个协议文件，确认字段是否一致。",
              'Action: read_file({"path":"runtime/protocol/items.py"})',
            ].join("\n"),
            "a-update",
          ),
        ]),
      ]),
    );

    expect(state.messages).toHaveLength(2);
    expect(state.messages[1]).toMatchObject({
      id: "a-update",
      type: "ai",
      content: "我先核对两个协议文件，确认字段是否一致。",
    });
    expect(state.messages[1]?.additional_kwargs?.message_kind).toBe(
      "commentary",
    );
    expect(state.messages[1]?.additional_kwargs?.public_progress).toBe(true);
    expect(state.messages[1]?.content).not.toMatch(/Thought|Action|read_file/);
  });

  it("moves a legacy pre-tool report draft out of the final-answer lane", () => {
    const draft = [
      "三个 fetch 调用失败，但现有证据足够，直接汇总。",
      "UpdateAnswer:法律程序横跨消费者诉讼、专利与合同争议。",
      "## 风险评估",
      "专利有效性是最大风险。",
    ].join("\n\n");
    const final = [
      "Final Answer:",
      "## 最终报告",
      "Eight Sleep 涉及多类公开法律程序。",
    ].join("\n\n");
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("调研一下 Eight Sleep 的官司诉讼"),
          agentMsg(draft, "draft-report"),
          cmd("todo_write", "todo-finish"),
          agentMsg(final, "final-report"),
        ]),
      ]),
    );

    expect(state.messages.map((message) => message.id)).toEqual([
      "u1",
      "draft-report",
      "todo-finish",
      "final-report",
    ]);
    expect(state.messages[1]?.additional_kwargs?.message_kind).toBe(
      "commentary",
    );
    expect(state.messages[1]?.additional_kwargs?.public_progress).toBe(true);
    expect(state.messages[3]?.additional_kwargs?.message_kind).toBe("answer");
    expect(state.messages[3]?.content).toContain("## 最终报告");
  });

  it("suppresses post-final todo bookkeeping from the main conversation", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("research a niche market"),
          reasoning("collect evidence", "r1"),
          agentMsg("# Report\n\nFull final answer with enough detail.", "a1"),
          reasoning(
            "The report has already been delivered as the Final Answer. I just need to update todo_write to mark the last item as completed.",
            "r2",
          ),
          cmd("todo_write", "todo-done"),
          reasoning(
            "All tasks are now completed. The report was already delivered in my Final Answer above.",
            "r3",
          ),
          agentMsg("All tasks are completed.", "a2"),
        ]),
      ]),
    );

    // The status-only narrative ("All tasks are completed.") is still
    // suppressed, but the todo_write itself now survives as an
    // independent tool card — tool evidence is no longer hidden as a
    // side effect of dropping the boilerplate message.
    expect(state.messages).toHaveLength(3);
    expect(state.messages.map((message) => message.id)).toEqual([
      "u1",
      "a1",
      "todo-done",
    ]);
    expect(state.messages[1]?.content).toContain("# Report");
    expect(
      state.messages.some((message) =>
        String(message.content).includes("All tasks are completed"),
      ),
    ).toBe(false);
  });

  it("keeps a long final report that says the analysis is complete", () => {
    const report = [
      "项目分析完成。以下是完整分析报告：",
      "## 项目定位",
      "Echo OS 是面向家庭服务器盒子的设备操作系统层。".repeat(12),
      "## 技术栈",
      "后端使用 Python 与 FastAPI，前端使用 React、Vite 和 TypeScript。".repeat(
        8,
      ),
    ].join("\n\n");
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("分析该项目"),
          agentMsg(
            "核心信息已基本齐备，再补充模块清单后给出最终分析报告。",
            "checkpoint",
          ),
          reasoning("所有 todo 已完成，现在可以输出最终答案。", "r-final"),
          agentMsg(report, "final-report"),
        ]),
      ]),
    );

    expect(state.messages.at(-1)).toMatchObject({
      id: "final-report",
      content: report,
      additional_kwargs: { message_kind: "answer" },
    });
  });

  it("keeps a generated-media answer when its URL contains a task id", () => {
    const mediaAnswer = [
      "图片已生成 ✅",
      "",
      "![戴黑色围巾的小章鱼](https://platform-outputs.agnes-ai.space/images/t2i/task_abc123/output.png)",
      "",
      "**实际模型**：`agnes-image-2.5-flash`（Agnes 图像生成服务）",
    ].join("\n");
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("生成一张小章鱼图片"),
          agentMsg(
            "我来直接生成这张戴黑色围巾的小章鱼 3D 插画。",
            "checkpoint",
          ),
          cmd("generate_image", "image-tool"),
          reasoning(
            "The image was generated successfully. I need to present it in the final answer with the actual model used.",
            "media-reasoning",
          ),
          agentMsg(mediaAnswer, "media-final"),
        ]),
      ]),
    );

    expect(state.messages.map((message) => message.id)).toEqual([
      "u1",
      "checkpoint",
      "image-tool",
      "media-final",
    ]);
    expect(state.messages.at(-1)?.content).toBe(mediaAnswer);
  });

  it("merges post-final trace items back into the delivered answer", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("research a niche market"),
          reasoning("collect initial evidence", "r1"),
          agentMsg(
            "# Report\n\nOpportunity, competitors, risks, and next steps.",
            "a1",
          ),
          reasoning(
            "The todo-protocol guard keeps blocking my final answer. Let me check what happened.",
            "r2",
          ),
          cmd("todo_write", "todo-done"),
        ]),
      ]),
    );

    expect(state.messages).toHaveLength(3);
    const ai = state.messages.find((message) => message.id === "a1") as {
      content: string;
      additional_kwargs?: Record<string, unknown>;
    };
    const todoTool = state.messages.find(
      (message) => message.id === "todo-done",
    ) as {
      tool_calls?: unknown[];
    };
    expect(ai.content).toContain("# Report");
    expect(ai.additional_kwargs?.reasoning_content).toContain(
      "collect initial evidence",
    );
    expect(ai.additional_kwargs?.reasoning_content).toContain(
      "todo-protocol guard",
    );
    // The trailing todo_write is no longer merged into the answer's
    // tool_calls — it renders as its own independent inline card.
    expect(todoTool.tool_calls).toHaveLength(1);
  });
});

