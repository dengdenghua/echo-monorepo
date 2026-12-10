import { describe, expect, it } from "vitest";

import type { Message } from "@/core/api/types";

import {
  assistantAnswerRequestsUserInput,
  groupMessages,
  isAssistantStopTerminalState,
  isLegacyInternalAgentError,
  isLikelyFinalAnswerContent,
  isSettledAssistantAnswer,
  latestAssistantTerminalState,
  sanitizeLegacyGuardDiagnostic,
  sanitizeLegacyInternalAgentError,
} from "./utils";

describe("legacy guard diagnostics", () => {
  it("removes internal policy names and model repair instructions", () => {
    const cleaned = sanitizeLegacyGuardDiagnostic(
      "任务未能完成：始终无法满足「final-answer completeness guard」要求。最后一次拦截原因: The proposed Final Answer only announces a future inspection. Execute the stated read action.",
    );

    expect(cleaned).toContain("这轮任务没有完成");
    expect(cleaned).toContain("尚未形成可交付结果");
    expect(cleaned).not.toMatch(/guard|Final Answer|Execute the stated/i);
  });

  it("removes leaked completeness feedback even without a guard label", () => {
    const cleaned = sanitizeLegacyGuardDiagnostic(
      "这轮任务没有完成。我已停止重复尝试，并保留了当前进度。\n\n原因：The proposed Final Answer only announces a future inspection or search. It is not a completed answer. Execute the stated read/search action.",
    );

    expect(cleaned).toContain("尚未形成可交付结果");
    expect(cleaned).not.toMatch(/The proposed|Execute the stated/i);
  });

  it("preserves ordinary source-code discussion", () => {
    const text = "请检查 final-answer completeness guard 的实现和测试。";
    expect(sanitizeLegacyGuardDiagnostic(text)).toBe(text);
  });

  it("repairs first-person explanations of internal guard failures", () => {
    const cleaned = sanitizeLegacyGuardDiagnostic(
      '我连续多次尝试给出最终答案，但系统反复拦截了我的回复，提示"final-answer completeness guard"未通过。',
    );

    expect(cleaned).toContain("尚未形成可交付结果");
    expect(cleaned).not.toContain("guard");
  });
});

describe("legacy internal agent diagnostics", () => {
  it("replaces planner protocol leaks with a user-facing failure", () => {
    const leaked = "[planner error] LLM response lacks JSON: '稍后我再处理。'";

    expect(isLegacyInternalAgentError(leaked)).toBe(true);
    expect(sanitizeLegacyInternalAgentError(leaked)).toBe(
      "该成员当时未能生成有效回复。",
    );
    expect(sanitizeLegacyInternalAgentError("正常回复")).toBe("正常回复");
  });
});

describe("settled assistant answer detection", () => {
  const ai = (
    content: string,
    additional_kwargs: Record<string, unknown> = {},
  ): Message => ({
    id: "ai-answer",
    type: "ai",
    content,
    additional_kwargs,
  });

  it("accepts only ordinary settled answer prose", () => {
    expect(isSettledAssistantAnswer(ai("Final answer"))).toBe(true);
    expect(isSettledAssistantAnswer(ai("short"), { minTextLength: 6 })).toBe(
      false,
    );
  });

  it("rejects progress, commentary, interrupted, failed and streaming prose", () => {
    expect(
      isSettledAssistantAnswer(ai("progress", { public_progress: true })),
    ).toBe(false);
    expect(
      isSettledAssistantAnswer(
        ai("commentary", { message_kind: "commentary" }),
      ),
    ).toBe(false);
    expect(
      isSettledAssistantAnswer(
        ai("partial draft", { response_state: "interrupted" }),
      ),
    ).toBe(false);
    expect(
      isSettledAssistantAnswer(
        ai("failed draft", { response_state: "failed" }),
      ),
    ).toBe(false);
    expect(
      isSettledAssistantAnswer(
        ai("blocked draft", { response_state: "blocked" }),
      ),
    ).toBe(false);
    expect(
      isSettledAssistantAnswer(
        ai("still arriving", { run_status: "streaming" }),
      ),
    ).toBe(false);
  });

  it("does not treat a tool-call checkpoint as the final answer by default", () => {
    const toolMessage: Message = {
      id: "ai-tool",
      type: "ai",
      content: "I will inspect the file.",
      tool_calls: [{ id: "call-1", name: "read_file", args: {} }],
    };

    expect(isSettledAssistantAnswer(toolMessage)).toBe(false);
    expect(
      isSettledAssistantAnswer(toolMessage, { allowToolCalls: true }),
    ).toBe(true);
  });

  it("reports the latest explicit terminal state for the current turn", () => {
    expect(
      latestAssistantTerminalState([
        ai("older failure", { response_state: "failed" }),
        ai("progress", { public_progress: true }),
        ai("partial", { response_state: "interrupted" }),
      ]),
    ).toBe("interrupted");
    expect(latestAssistantTerminalState([ai("complete")])).toBeNull();
  });

  it("treats explicit cancellation and interruption as Stop, not failure", () => {
    expect(isAssistantStopTerminalState("cancelled")).toBe(true);
    expect(isAssistantStopTerminalState("interrupted")).toBe(true);
    expect(isAssistantStopTerminalState("failed")).toBe(false);
    expect(isAssistantStopTerminalState(null)).toBe(false);
  });

  it("treats blocked (needs user input) as a terminal state", () => {
    expect(
      latestAssistantTerminalState([
        ai("blocked handoff", { response_state: "blocked" }),
      ]),
    ).toBe("blocked");
    // A later blocked receipt supersedes an earlier failure receipt.
    expect(
      latestAssistantTerminalState([
        ai("older failure", { response_state: "failed" }),
        ai("blocked handoff", { response_state: "blocked" }),
      ]),
    ).toBe("blocked");
  });

  it("recovers blocked state from legacy final answers", () => {
    expect(
      assistantAnswerRequestsUserInput([
        ai("我已经检查完现有信息。请提供项目路径，我才能继续。"),
      ]),
    ).toBe(true);
    expect(
      assistantAnswerRequestsUserInput([
        ai("I need you to confirm which workspace should be changed."),
      ]),
    ).toBe(true);
    expect(
      assistantAnswerRequestsUserInput([
        ai("项目已经完成；如果需要，我可以继续补充测试。"),
      ]),
    ).toBe(false);
  });
});

describe("groupMessages", () => {
  it("keeps recovery-only truncated anchors out of the visible transcript", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "继续调研" },
        {
          id: "2",
          type: "ai",
          content: "[上一轮任务进行到：]\n长内容…（后文已省略）",
          additional_kwargs: { hide_from_ui: true },
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.id)).toEqual(["1"]);
  });

  it("returns empty array for empty messages", () => {
    expect(groupMessages([], (group) => group)).toEqual([]);
  });

  it("groups human messages", () => {
    const result = groupMessages(
      [{ id: "1", type: "human", content: "Hello" } as Message],
      (group) => group,
    );

    expect(result).toHaveLength(1);
    expect(result[0]?.type).toBe("human");
    expect(result[0]?.messages).toHaveLength(1);
  });

  it("groups AI messages with content", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "Hello" },
        { id: "2", type: "ai", content: "Hi there" },
      ] as Message[],
      (group) => group,
    );

    expect(result).toHaveLength(2);
    expect(result[1]?.type).toBe("assistant");
  });

  it("folds a duplicated legacy checkpoint into the following process group", () => {
    const checkpoint = "正在核对两个实现文件，随后给出结论。";
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "检查实现" },
        { id: "2", type: "ai", content: checkpoint },
        {
          id: "3",
          type: "ai",
          content: "",
          additional_kwargs: { public_reasoning_summary: checkpoint },
          tool_calls: [
            { id: "read-1", name: "read_file", args: { path: "a.ts" } },
          ],
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant:processing",
    ]);
    expect(result[1]?.messages.map((message) => message.id)).toEqual([
      "2",
      "3",
    ]);
  });

  it("groups AI messages with tool calls as processing", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "Search for X" },
        {
          id: "2",
          type: "ai",
          content: "",
          tool_calls: [{ id: "tc1", name: "web_search", args: { query: "X" } }],
        },
      ] as Message[],
      (group) => group,
    );

    expect(result).toHaveLength(2);
    expect(result[1]?.type).toBe("assistant:processing");
  });

  it("also surfaces visible AI content when a tool-call message has text", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "Search" },
        {
          id: "2",
          type: "ai",
          content: "Here is the summary.",
          tool_calls: [{ id: "tc1", name: "web_search", args: {} }],
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant:processing",
    ]);
  });

  it("keeps reasoning emitted after an answer below that answer", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "检查" },
        {
          id: "2",
          type: "ai",
          content: "先给出阶段性结论。",
        },
        {
          id: "3",
          type: "ai",
          content: "",
          additional_kwargs: {
            reasoning_content: "继续核对剩余证据。",
          },
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant",
      "assistant:processing",
    ]);
    expect(result[1]?.messages.map((message) => message.id)).toEqual(["2"]);
    expect(result[2]?.messages.map((message) => message.id)).toEqual(["3"]);
  });

  it("keeps a final answer visible when a bookkeeping tool follows it", () => {
    const answer = {
      id: "answer-1",
      type: "ai",
      content: "项目分析完成。以下是完整分析报告。",
      additional_kwargs: { message_kind: "answer" },
    } as Message;
    const bookkeeping = {
      id: "todo-1",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "todo-call-1",
          name: "todo_write",
          args: { todos: [{ content: "输出最终报告", status: "completed" }] },
        },
      ],
    } as Message;

    const result = groupMessages(
      [
        { id: "user-1", type: "human", content: "分析该项目" } as Message,
        answer,
        bookkeeping,
      ],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant",
      "assistant:processing",
    ]);
    expect(result[1]?.messages).toEqual([answer]);
    expect(result[2]?.messages).toEqual([bookkeeping]);
  });

  it("routes a short protocol answer beside its process from the first token", () => {
    const answer = {
      id: "2",
      type: "ai",
      content: "结论正在生成",
      additional_kwargs: { message_kind: "answer" },
      tool_calls: [{ id: "tc1", name: "read_file", args: {} }],
    } as Message;
    const result = groupMessages(
      [{ id: "1", type: "human", content: "检查" } as Message, answer],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant:processing",
      "assistant",
    ]);
    expect(result[1]?.messages).toContain(answer);
    expect(result[2]?.messages).toContain(answer);
  });

  it("never promotes protocol commentary by Markdown shape", () => {
    const commentary = {
      id: "2",
      type: "ai",
      content: "# 已完成调查\n\n这是很长的阶段性说明。".repeat(30),
      additional_kwargs: { message_kind: "commentary" },
    } as Message;

    expect(isLikelyFinalAnswerContent(commentary)).toBe(false);
  });

  it("groups tool messages with preceding processing group", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "Search" },
        {
          id: "2",
          type: "ai",
          content: "",
          tool_calls: [{ id: "tc1", name: "web_search", args: {} }],
        },
        { id: "3", type: "tool", content: "results", tool_call_id: "tc1" },
      ] as Message[],
      (group) => group,
    );

    expect(result).toHaveLength(2);
    expect(result[1]?.type).toBe("assistant:processing");
    expect(result[1]?.messages).toHaveLength(2);
  });

  it("returns late tool results to the process group after interruption", () => {
    const result = groupMessages(
      [
        { id: "user-1", type: "human", content: "inspect" },
        {
          id: "ai-process",
          type: "ai",
          content: "",
          tool_calls: [
            { id: "read-1", name: "read_file", args: { path: "a.ts" } },
          ],
        },
        {
          id: "ai-interrupted",
          type: "ai",
          content: "",
          additional_kwargs: { response_state: "interrupted" },
        },
        {
          id: "tool-late",
          type: "tool",
          content: "late result",
          tool_call_id: "read-1",
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant:processing",
      "assistant",
    ]);
    expect(result[1]?.messages.map((message) => message.id)).toEqual([
      "ai-process",
      "tool-late",
    ]);
    expect(result.at(-1)?.id).toBe("ai-interrupted");
  });

  it("keeps a blocked (needs user input) receipt as a terminal assistant group", () => {
    const result = groupMessages(
      [
        { id: "user-1", type: "human", content: "deploy" },
        {
          id: "ai-process",
          type: "ai",
          content: "",
          tool_calls: [
            { id: "shell-1", name: "shell", args: { command: "git push" } },
          ],
        },
        {
          id: "ai-blocked",
          type: "ai",
          content: "",
          additional_kwargs: {
            response_state: "blocked",
            error: {
              disposition: "blocked_on_user",
              failure_kind: "environment",
            },
          },
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant:processing",
      "assistant",
    ]);
    expect(result.at(-1)?.id).toBe("ai-blocked");
  });

  it("folds late tool calls before an interrupted terminal receipt", () => {
    const result = groupMessages(
      [
        { id: "user-1", type: "human", content: "inspect" },
        {
          id: "ai-process",
          type: "ai",
          content: "",
          additional_kwargs: { public_progress: true },
        },
        {
          id: "ai-interrupted",
          type: "ai",
          content: "",
          additional_kwargs: { response_state: "interrupted" },
        },
        {
          id: "ai-late-call",
          type: "ai",
          content: "",
          tool_calls: [
            { id: "shell-1", name: "shell", args: { command: "pwd" } },
          ],
        },
        {
          id: "tool-late",
          type: "tool",
          content: "/workspace",
          tool_call_id: "shell-1",
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.type)).toEqual([
      "human",
      "assistant:processing",
      "assistant",
    ]);
    expect(result[1]?.messages.map((message) => message.id)).toEqual([
      "ai-process",
      "ai-late-call",
      "tool-late",
    ]);
    expect(result.at(-1)?.id).toBe("ai-interrupted");
  });

  it("groups present_files as a separate group", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "Show files" },
        {
          id: "2",
          type: "ai",
          content: "",
          tool_calls: [
            {
              id: "tc1",
              name: "present_files",
              args: { filepaths: ["/a.txt"] },
            },
          ],
        },
        {
          id: "3",
          type: "tool",
          content: "files presented",
          tool_call_id: "tc1",
        },
      ] as Message[],
      (group) => group,
    );

    expect(result).toHaveLength(2);
    expect(result[1]?.type).toBe("assistant:present-files");
    expect(result[1]?.messages.map((message) => message.id)).toEqual([
      "2",
      "3",
    ]);
  });

  it("indexes future transcript signals without slicing the remaining array", () => {
    const messages = [
      { id: "1", type: "human", content: "Investigate" },
      { id: "2", type: "ai", content: "I will inspect it." },
      {
        id: "3",
        type: "ai",
        content: "",
        tool_calls: [{ id: "read-1", name: "read_file", args: {} }],
      },
      { id: "4", type: "tool", content: "done", tool_call_id: "read-1" },
    ] as Message[];
    Object.defineProperty(messages, "slice", {
      configurable: true,
      value: () => {
        throw new Error("groupMessages must not copy the remaining transcript");
      },
    });

    expect(
      groupMessages(messages, (group) => group).map((group) => group.type),
    ).toEqual(["human", "assistant:processing"]);
  });

  it("hides superseded approval timeout errors once a later answer exists", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "做一个nas调研" },
        {
          id: "2",
          type: "ai",
          content:
            "出错了：timed out waiting for item/commandExecution/requestApproval",
          additional_kwargs: {
            error: {
              message:
                "timed out waiting for item/commandExecution/requestApproval",
            },
          },
        },
        {
          id: "3",
          type: "ai",
          content: "消费级 NAS 市场调研\n\n执行摘要...",
        },
      ] as Message[],
      (group) => group,
    );

    expect(result.map((group) => group.id)).toEqual(["1", "3"]);
    expect(JSON.stringify(result)).not.toContain("timed out waiting");
  });

  it("groups subagent task calls", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "Do task" },
        {
          id: "2",
          type: "ai",
          content: "",
          tool_calls: [
            {
              id: "tc1",
              name: "task",
              args: {
                subagent_type: "researcher",
                description: "Research",
                prompt: "Go",
              },
            },
          ],
        },
      ] as Message[],
      (group) => group,
    );

    expect(result).toHaveLength(2);
    expect(result[1]?.type).toBe("assistant:subagent");
  });

  it("skips todo_reminder messages", () => {
    const result = groupMessages(
      [
        {
          id: "1",
          type: "human",
          content: "Hello",
          name: "todo_reminder",
        } as Message,
      ],
      (group) => group,
    );

    expect(result).toHaveLength(0);
  });

  it("skips hide_from_ui messages", () => {
    const result = groupMessages(
      [
        {
          id: "1",
          type: "human",
          content: "Hidden",
          additional_kwargs: { hide_from_ui: true },
        } as Message,
      ],
      (group) => group,
    );

    expect(result).toHaveLength(0);
  });

  it("skips empty planner no-output placeholders", () => {
    const result = groupMessages(
      [
        { id: "1", type: "human", content: "Plan something" },
        { id: "2", type: "ai", content: "[planner] (no output)" },
      ] as Message[],
      (group) => group,
    );

    expect(result).toHaveLength(1);
    expect(result[0]?.type).toBe("human");
  });
});
