import type {
  AgentMessageItem,
  ArtifactItem,
  CommandExecutionItem,
  Conversation,
  ErrorItem,
  FileChangeItem,
  McpToolCallItem,
  PlanItem,
  ReasoningItem,
  TodoListItem,
  Turn,
  UserMessageItem,
  VerificationItem,
} from "@/core/realtime/items";

export function makeConv(turns: Turn[]): Conversation {
  return {
    threadId: "th-test",
    turns,
    pendingApprovals: [],
    tokenUsage: null,
    resumeState: "resumed",
  };
}

export function makeTurn(
  items: Turn["items"],
  status: Turn["status"] = "completed",
): Turn {
  return {
    id: "t1",
    threadId: "th-test",
    status,
    startedAt: "2026-05-09T00:00:00Z",
    completedAt: status === "completed" ? "2026-05-09T00:00:01Z" : null,
    items,
    error: null,
  };
}

export const userMsg = (text: string, id = "u1"): UserMessageItem => ({
  id,
  type: "userMessage",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  text,
});

export const agentMsg = (text: string, id = "a1"): AgentMessageItem => ({
  id,
  type: "agentMessage",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  text,
});

export const reasoning = (content: string, id = "r1"): ReasoningItem => ({
  id,
  type: "reasoning",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  summary: [],
  content,
  durationMs: null,
});

export const planItem = (text: string, id = "p1"): PlanItem => ({
  id,
  type: "plan",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  text,
});

export const cmd = (
  command: string,
  id = "c1",
  overrides: Partial<CommandExecutionItem> = {},
): CommandExecutionItem => ({
  id,
  type: "commandExecution",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  command,
  cwd: "/tmp",
  aggregatedOutput: "ok\n",
  exitCode: 0,
  processId: "pid-1",
  networkAccess: false,
  ...overrides,
});

export const mcp = (server: string, tool: string, id = "m1"): McpToolCallItem => ({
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

export const fileChange = (paths: string[], id = "f1"): FileChangeItem => ({
  id,
  type: "fileChange",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  changes: paths.map((p) => ({ path: p, op: "update" as const })),
  grantRoot: "/repo",
});

export const artifact = (path: string, id = "art1"): ArtifactItem => ({
  id,
  type: "artifact",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  artifactId: id,
  kind: "pdf",
  path,
  mimeType: "application/pdf",
  title: "Report",
  version: 1,
  createdByItemId: null,
  previewUrl: null,
  renderStatus: "rendered",
  validationStatus: "passed",
});

export const verification = (command: string, id = "v1"): VerificationItem => ({
  id,
  type: "verification",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  command,
  kind: "test",
  exitCode: 0,
  summary: "passed",
  stdoutTail: "ok",
  stderrTail: null,
  relatedFiles: ["src/app.ts"],
  relatedChangeItemIds: ["f1"],
});

export const todoList = (entries: TodoListItem["plan"], id = "td1"): TodoListItem => ({
  id,
  type: "todo-list",
  status: "completed",
  createdAt: "2026-05-09T00:00:00Z",
  explanation: null,
  plan: entries,
});

export const errorItem = (message: string, id = "e1"): ErrorItem => ({
  id,
  type: "error",
  status: "failed",
  createdAt: "2026-05-09T00:00:00Z",
  message,
  willRetry: false,
  errorInfo: null,
});
