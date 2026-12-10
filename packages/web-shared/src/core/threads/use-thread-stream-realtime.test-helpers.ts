import type {
  ArtifactItem,
  CommandExecutionItem,
  Conversation,
  FileChangeItem,
  McpToolCallItem,
  SubagentItem,
  TodoListItem,
  Turn,
  VerificationItem,
} from "@/core/realtime/items";

export const BASE_TS = "2026-05-09T00:00:00.000Z";
export const DONE_TS = "2026-05-09T00:00:02.000Z";

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

export function makeConversation(turns: Turn[]): Conversation {
  return {
    threadId: "th-test",
    turns,
    pendingApprovals: [],
    tokenUsage: null,
    resumeState: "resumed",
  };
}

export function makeConversationWithApproval(turns: Turn[]): Conversation {
  return {
    ...makeConversation(turns),
    pendingApprovals: [
      {
        requestId: 7,
        method: "item/commandExecution/requestApproval",
        params: {
          itemId: "cmd-approval",
          tool: "exec_shell",
          argsPreview: "rm -rf /tmp/demo",
          detail: "dangerous command",
        },
        createdAt: BASE_TS,
      },
    ],
  };
}

export function makeTurn(items: Turn["items"], id = "turn-1"): Turn {
  return {
    id,
    threadId: "th-test",
    status: "completed",
    startedAt: BASE_TS,
    completedAt: DONE_TS,
    items,
    error: null,
  };
}

export function commandItem(
  overrides: Partial<CommandExecutionItem> = {},
): CommandExecutionItem {
  return {
    id: "cmd-1",
    type: "commandExecution",
    status: "completed",
    createdAt: BASE_TS,
    command: "list_cwd",
    inputPreview: { path: "." },
    cwd: "/repo",
    aggregatedOutput: "listed files",
    exitCode: 0,
    processId: null,
    networkAccess: false,
    ...overrides,
  };
}

export function mcpItem(overrides: Partial<McpToolCallItem> = {}): McpToolCallItem {
  return {
    id: "mcp-1",
    type: "mcpToolCall",
    status: "completed",
    createdAt: BASE_TS,
    server: "fs",
    tool: "read",
    arguments: { path: "README.md" },
    result: { ok: true },
    error: null,
    durationMs: 25,
    ...overrides,
  };
}

export function fileChangeItem(
  overrides: Partial<FileChangeItem> = {},
): FileChangeItem {
  return {
    id: "file-1",
    type: "fileChange",
    status: "completed",
    createdAt: BASE_TS,
    changes: [{ path: "src/app.ts", op: "update" }],
    grantRoot: "/repo",
    ...overrides,
  };
}

export function todoItem(overrides: Partial<TodoListItem> = {}): TodoListItem {
  return {
    id: "todo-1",
    type: "todo-list",
    status: "completed",
    createdAt: BASE_TS,
    explanation: "plan",
    plan: [{ title: "Inspect", status: "completed" }],
    ...overrides,
  };
}

export function subagentItem(overrides: Partial<SubagentItem> = {}): SubagentItem {
  return {
    id: "subagent-1",
    type: "subagent",
    status: "completed",
    createdAt: BASE_TS,
    subagentId: "researcher-a",
    role: "researcher",
    name: "Researcher",
    codename: "Spark-abc",
    avatar: "R",
    parentItemId: null,
    summary: "checked options",
    error: null,
    iterationCount: 2,
    filesTouched: ["notes.md"],
    ...overrides,
  };
}

export function verificationItem(
  overrides: Partial<VerificationItem> = {},
): VerificationItem {
  return {
    id: "verify-1",
    type: "verification",
    status: "completed",
    createdAt: BASE_TS,
    command: "pnpm test",
    kind: "test",
    exitCode: 0,
    summary: "passed",
    stdoutTail: "ok",
    stderrTail: null,
    relatedFiles: ["src/app.ts"],
    relatedChangeItemIds: ["file-1"],
    ...overrides,
  };
}

export function artifactItem(overrides: Partial<ArtifactItem> = {}): ArtifactItem {
  return {
    id: "artifact-1",
    type: "artifact",
    status: "completed",
    createdAt: BASE_TS,
    artifactId: "artifact-report",
    kind: "pdf",
    path: "reports/out.pdf",
    mimeType: "application/pdf",
    title: "Report",
    version: 1,
    createdByItemId: null,
    previewUrl: "/preview/report",
    renderStatus: "rendered",
    validationStatus: "passed",
    ...overrides,
  };
}
