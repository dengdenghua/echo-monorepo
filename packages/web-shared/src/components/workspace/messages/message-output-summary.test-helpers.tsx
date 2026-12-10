import { vi } from "vitest";

import type { AIMessage, Message, ToolMessage } from "@/core/api/types";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { AgentThreadState } from "@/core/threads";
import { SubtasksProvider } from "@/core/tasks/context";
import { renderWithProviders } from "@/test/harness";

import { ThreadProviders } from "./context";
import { MessageList } from "./message-list";

export function mockThread(
  overrides: Partial<BaseStream<AgentThreadState>> = {},
): BaseStream<AgentThreadState> {
  const messages = overrides.messages ?? [];
  return {
    messages,
    streamingMessage: null,
    subgraphStreams: {},
    values: {
      title: "",
      messages,
      artifacts: [],
    },
    isLoading: false,
    isThreadLoading: false,
    error: undefined,
    stop: vi.fn(),
    refresh: vi.fn(),
    submit: vi.fn(),
    threadId: "thread-1",
    ...overrides,
  };
}

export function renderMessageList(
  thread: BaseStream<AgentThreadState>,
  locale: "en-US" | "zh-CN" = "zh-CN",
  onRetryTask?: (prompt: string) => void,
) {
  return renderWithProviders(
    <SubtasksProvider>
      <ThreadProviders thread={thread}>
        <MessageList
          threadId="thread-1"
          thread={thread}
          paddingBottom={0}
          mode="chat"
          onRetryTask={onRetryTask}
        />
      </ThreadProviders>
    </SubtasksProvider>,
    { locale, initialRoute: "/workspace/realtime/thread-1" },
  );
}

/** Realistic turn: human prompt → tool-call AI (verification) → tool
 *  result → plain assistant final answer. */
export function verificationTurnMessages(): {
  human: Message;
  verificationAi: AIMessage;
  verificationResult: ToolMessage;
  finalAnswer: Message;
} {
  const human: Message = {
    id: "user-1",
    type: "human",
    content: [
      "修复登录页的报错",
      "<uploaded_files>",
      "- notes.txt (1 KB)",
      "  Path: /tmp/notes.txt",
      "</uploaded_files>",
    ].join("\n"),
  };
  const verificationAi: AIMessage = {
    id: "ai-tools",
    type: "ai",
    content: "",
    tool_calls: [{ id: "verify-1", name: "run_tests", args: {} }],
  };
  const verificationResult: ToolMessage = {
    id: "tool-verify-1",
    type: "tool",
    content: '{"success": true, "stdout": "12 passed"}',
    tool_call_id: "verify-1",
  };
  const finalAnswer: Message = {
    id: "ai-final",
    type: "ai",
    content: "已修复登录页报错，测试全部通过。",
  };
  return { human, verificationAi, verificationResult, finalAnswer };
}
