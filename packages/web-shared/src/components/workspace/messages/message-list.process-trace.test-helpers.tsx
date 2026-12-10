import { vi } from "vitest";

import type { Message } from "@/core/api/types";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { AgentThreadState } from "@/core/threads";
import { SubtasksProvider } from "@/core/tasks/context";
import { renderWithProviders } from "@/test/harness";

import type { LiveToolEvent } from "../live-tool-timeline";
import { ThreadProviders } from "./context";
import { MessageList } from "./message-list";

export function message(id: string, type: Message["type"], content: string): Message {
  return { id, type, content };
}

export function toolEvent(
  name: string,
  overrides: Partial<LiveToolEvent> = {},
): LiveToolEvent {
  return {
    id: `${name}-${overrides.status ?? "done"}`,
    name,
    status: "done",
    startedAt: 1000,
    iteration: 1,
    ...overrides,
  };
}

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

export function messageListTree({
  thread,
  liveToolEvents = [],
  lastTurnToolEvents = [],
  mode = "code",
  currentAgent = null,
  agentRoster = [],
  completedAgentOutput = false,
  showSenderName = false,
  onAuthorizeNetwork,
  onStop,
  isStopping = false,
}: {
  thread: BaseStream<AgentThreadState>;
  liveToolEvents?: LiveToolEvent[];
  lastTurnToolEvents?: LiveToolEvent[];
  mode?: "chat" | "code";
  completedAgentOutput?: boolean;
  currentAgent?: {
    name: string;
    display_name?: string | null;
    avatar_url?: string | null;
    icon?: string | null;
  } | null;
  agentRoster?: Array<{
    name?: string | null;
    agent_id?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
    icon?: string | null;
    role?: string | null;
    description?: string | null;
    model?: string | null;
    toolGroups?: string[] | null;
  }>;
  showSenderName?: boolean;
  onAuthorizeNetwork?: (tier: "common" | "full") => void;
  onStop?: () => void | Promise<void>;
  isStopping?: boolean;
}) {
  return (
    <SubtasksProvider>
      <ThreadProviders thread={thread}>
        <MessageList
          threadId="thread-1"
          thread={thread}
          paddingBottom={0}
          liveToolEvents={liveToolEvents}
          lastTurnToolEvents={lastTurnToolEvents}
          mode={mode}
          completedAgentOutput={completedAgentOutput}
          currentAgent={currentAgent}
          agentRoster={agentRoster}
          showSenderName={showSenderName}
          onAuthorizeNetwork={onAuthorizeNetwork}
          onStop={onStop}
          isStopping={isStopping}
        />
      </ThreadProviders>
    </SubtasksProvider>
  );
}

export function renderMessageList(args: {
  thread: BaseStream<AgentThreadState>;
  liveToolEvents?: LiveToolEvent[];
  lastTurnToolEvents?: LiveToolEvent[];
  mode?: "chat" | "code";
  locale?: "en-US" | "zh-CN";
  currentAgent?: {
    name: string;
    display_name?: string | null;
    avatar_url?: string | null;
    icon?: string | null;
  } | null;
  agentRoster?: Array<{
    name?: string | null;
    agent_id?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
    icon?: string | null;
    role?: string | null;
    description?: string | null;
    model?: string | null;
    toolGroups?: string[] | null;
  }>;
  showSenderName?: boolean;
  completedAgentOutput?: boolean;
  onAuthorizeNetwork?: (tier: "common" | "full") => void;
  onStop?: () => void | Promise<void>;
  isStopping?: boolean;
}) {
  return renderWithProviders(messageListTree(args), {
    locale: args.locale ?? "en-US",
    initialRoute: "/workspace/realtime/thread-1",
  });
}

