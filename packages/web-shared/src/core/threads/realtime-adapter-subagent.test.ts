import { describe, expect, it } from "vitest";

import type { AIMessage } from "@/core/api/types";
import type {
  AgentMessageItem,
  Conversation,
  McpToolCallItem,
  Turn,
  UserMessageItem,
} from "@/core/realtime/items";
import { conversationToAgentThreadState } from "./realtime-adapter";

const makeTurn = (items: Turn["items"]): Turn => ({
  id: "t1",
  threadId: "th-test",
  status: "completed",
  startedAt: "2026-05-09T00:00:00Z",
  completedAt: "2026-05-09T00:00:01Z",
  items,
  error: null,
});

const makeConv = (turns: Turn[]): Conversation => ({
  threadId: "th-test",
  turns,
  pendingApprovals: [],
  tokenUsage: null,
  resumeState: "resumed",
});

const userMsg = (text: string): UserMessageItem => ({
  id: "u1",
  type: "userMessage",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  text,
});

const agentMsg = (text: string): AgentMessageItem => ({
  id: "a1",
  type: "agentMessage",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  text,
});

const mcp = (server: string, tool: string, id: string): McpToolCallItem => ({
  id,
  type: "mcpToolCall",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  server,
  tool,
  arguments: { x: 1 },
  result: null,
  error: null,
  durationMs: 12,
});

describe("conversationToAgentThreadState · bridged subagent child tools", () => {
  it("omits bridged subagent child tools and progress markers from main-chat messages", () => {
    const state = conversationToAgentThreadState(
      makeConv([
        makeTurn([
          userMsg("q"),
          mcp("echo", "call_agent_parallel", "m-call"),
          mcp("runtime", "__subagent_spawned__", "m-spawn"),
          mcp("subagent", "read_file", "m-child-read"),
          mcp("subagent", "__subagent_progress__", "m-progress"),
          mcp("runtime", "__subagent_finished__", "m-finish"),
          mcp("git", "status", "m-git"),
          agentMsg("done"),
        ]),
      ]),
    );
    const toolCallNames = state.messages.flatMap((message) =>
      ((message as AIMessage).tool_calls ?? []).map((tc) => tc.name),
    );
    expect(toolCallNames).toEqual([
      "echo.call_agent_parallel",
      "runtime.__subagent_spawned__",
      "runtime.__subagent_finished__",
      "git.status",
    ]);
  });
});
