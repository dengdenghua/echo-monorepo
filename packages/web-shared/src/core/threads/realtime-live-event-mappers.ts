import { objectLike } from "@/core/utils/guards";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline";
import { itemStreamText } from "@/core/realtime/reducer";
import type {
  AgentPhaseSnapshot,
  ApprovalItem,
  ArtifactItem,
  CommandExecutionItem,
  FileChangeItem,
  Item,
  McpToolCallItem,
  PendingApproval,
  SubagentItem,
  TodoListItem,
  Turn,
  VerificationItem,
  VisibilityItem,
} from "@/core/realtime/items";

import { stringValue } from "./outbound-context";
import {
  commandExecutionInput,
  commandExecutionToolName,
} from "./realtime-tool-compat";

export function toMillis(value: string | null | undefined): number {
  return toOptionalMillis(value) ?? Date.now();
}

export function toOptionalMillis(
  value: string | null | undefined,
): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function liveStatus(status: Item["status"]): LiveToolEvent["status"] {
  if (status === "inProgress") return "running";
  if (status === "completed") return "done";
  if (status === "interrupted") return "interrupted";
  return "error";
}

export function finishFields(
  status: LiveToolEvent["status"],
  startedAt: number,
  turn: Turn,
  durationMs?: number | null,
): Pick<LiveToolEvent, "finishedAt" | "durationMs"> {
  if (status === "running" || status === "waiting_approval") return {};
  const finishedAt =
    durationMs != null && durationMs >= 0
      ? startedAt + durationMs
      : (toOptionalMillis(turn.completedAt) ?? startedAt);
  return {
    finishedAt,
    durationMs:
      durationMs != null && durationMs >= 0
        ? durationMs
        : Math.max(0, finishedAt - startedAt),
  };
}

function commandItemToLiveEvent(
  item: CommandExecutionItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  return {
    id: item.id,
    name: commandExecutionToolName(item),
    status,
    startedAt,
    iteration,
    input: commandExecutionInput(item),
    output: itemStreamText(item) || undefined,
    ...finishFields(status, startedAt, turn),
  };
}

function requestedAgentIdFromPrompt(value: unknown): string | undefined {
  const prompt = stringValue(value);
  if (!prompt) return undefined;
  return stringValue(prompt.match(/^#\s*Role:\s*([^\s]+)\s*$/im)?.[1]);
}

/** Stable public lane id for one child.
 *
 * The backend can resolve many custom ids to one builtin role (for example
 * reader_readme + reader_pyproject -> explorer). Prefer the requested id;
 * older histories did not persist it, so recover it from the wrapped prompt
 * or fall back to the unique codename when agent_id is merely the shared role.
 */
function canonicalSubagentId(
  args: Record<string, unknown>,
  options: {
    role?: string;
    codename?: string;
    prompt?: unknown;
  } = {},
): string | undefined {
  const requested =
    stringValue(args.requested_agent_id) ??
    stringValue(args.requestedAgentId) ??
    requestedAgentIdFromPrompt(options.prompt);
  // Legacy runs copied the resolved builtin role into requested_agent_id.
  // That is not a distinct lane identity: child tool/progress rows from the
  // same run use the unique codename. Prefer the codename in that case so a
  // finish marker settles the existing tile instead of creating a duplicate.
  if (requested && requested !== options.role) return requested;

  const raw = stringValue(args.agent_id) ?? stringValue(args.agentId);
  if (raw && raw !== options.role) return raw;
  return options.codename ?? requested ?? raw ?? options.role;
}

function mcpItemToLiveEvent(
  item: McpToolCallItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  // Sub-agent lifecycle markers: the bridge writes synthesised
  // ``mcpToolCall`` items whose ``tool`` field is one of the magic
  // marker strings (mirrors ``runtime.protocol.items.ItemMarker``).
  // Translate them into ``lifecycle`` events so the AgentWorkbench
  // panel can render a tile from the spawn moment instead of waiting
  // for the first ``sub_tool_*`` event.
  if (item.tool === "__subagent_spawned__") {
    const args = item.arguments ?? {};
    const codename =
      typeof args.codename === "string" ? args.codename : undefined;
    const avatar = typeof args.avatar === "string" ? args.avatar : undefined;
    const role = typeof args.role === "string" ? args.role : undefined;
    const roleDisplayName =
      typeof args.role_display_name === "string"
        ? args.role_display_name
        : undefined;
    const roleDescription =
      typeof args.role_description === "string"
        ? args.role_description
        : undefined;
    const avatarUrl =
      typeof args.avatar_url === "string" ? args.avatar_url : undefined;
    const agentId = canonicalSubagentId(args, {
      role,
      codename,
      prompt: args.prompt_preview,
    });
    const parentToolUseId =
      typeof args.parent_tool_use_id === "string"
        ? args.parent_tool_use_id
        : typeof args.parentToolUseId === "string"
          ? args.parentToolUseId
          : undefined;
    return {
      id: item.id,
      name: "subagent",
      status: "running",
      lifecycle: "spawned",
      startedAt,
      iteration,
      agentId,
      subAgentRole: role,
      subagentCodename: codename,
      subagentAvatar: avatar,
      subagentAvatarUrl: avatarUrl,
      subagentRoleDisplayName: roleDisplayName,
      subagentRoleDescription: roleDescription,
      parentToolUseId,
      input: { ...args },
    };
  }
  if (item.tool === "__subagent_finished__") {
    const args = item.arguments ?? {};
    const result = objectLike(item.result) ?? {};
    const codename =
      typeof result.codename === "string" ? result.codename : undefined;
    const avatar =
      typeof result.avatar === "string" ? result.avatar : undefined;
    const role = typeof result.role === "string" ? result.role : undefined;
    const agentId = canonicalSubagentId(result, { role, codename });
    const parentToolUseId =
      typeof result.parent_tool_use_id === "string"
        ? result.parent_tool_use_id
        : typeof result.parentToolUseId === "string"
          ? result.parentToolUseId
          : typeof args.parent_tool_use_id === "string"
            ? args.parent_tool_use_id
            : typeof args.parentToolUseId === "string"
              ? args.parentToolUseId
              : undefined;
    const ok = result.ok !== false;
    const iterationCount =
      typeof result.iteration_count === "number"
        ? result.iteration_count
        : undefined;
    const filesTouched = Array.isArray(result.files_touched)
      ? result.files_touched.filter((p): p is string => typeof p === "string")
      : undefined;
    const durationS =
      typeof result.duration_s === "number" ? result.duration_s : undefined;
    const durationMs =
      durationS !== undefined
        ? Math.max(0, Math.round(durationS * 1000))
        : undefined;
    const finishedAt =
      durationMs !== undefined ? startedAt + durationMs : startedAt;
    const errorText =
      typeof result.error === "string" && result.error.trim()
        ? result.error.trim()
        : undefined;
    const answerText =
      typeof result.output === "string" && result.output.trim()
        ? result.output.trim()
        : typeof result.summary === "string" && result.summary.trim()
          ? result.summary.trim()
          : undefined;
    return {
      id: item.id,
      name: "subagent",
      status: ok ? "done" : "error",
      error: errorText,
      lifecycle: "finished",
      startedAt,
      finishedAt,
      durationMs,
      iteration,
      agentId,
      subAgentRole: role,
      subagentCodename: codename,
      subagentAvatar: avatar,
      subagentAvatarUrl:
        typeof result.avatar_url === "string" ? result.avatar_url : undefined,
      parentToolUseId,
      iterationCount,
      filesTouched,
      observation: answerText,
      input: { ...result },
      output: result,
    };
  }
  if (item.tool === "__subagent_progress__") {
    const args = item.arguments ?? {};
    const preview = item.progress?.preview;
    return {
      id: item.id,
      name: "subagent_progress",
      status,
      startedAt,
      iteration,
      agentId: canonicalSubagentId(args, {
        role:
          typeof args.sub_agent_role === "string"
            ? args.sub_agent_role
            : undefined,
        codename:
          typeof args.subagent_codename === "string"
            ? args.subagent_codename
            : undefined,
      }),
      subAgentRole:
        typeof args.sub_agent_role === "string"
          ? args.sub_agent_role
          : undefined,
      subagentCodename:
        typeof args.subagent_codename === "string"
          ? args.subagent_codename
          : undefined,
      subagentAvatar:
        typeof args.subagent_avatar === "string"
          ? args.subagent_avatar
          : undefined,
      parentToolUseId:
        typeof args.parent_tool_use_id === "string"
          ? args.parent_tool_use_id
          : undefined,
      input: { ...args, progress: item.progress ?? null },
      output: preview,
      observation:
        typeof preview === "string" && preview.trim()
          ? preview.trim()
          : undefined,
      ...finishFields(status, startedAt, turn, item.durationMs),
    };
  }
  const args = item.arguments ?? {};
  const isSubagentTool = item.server === "subagent";
  const childRole =
    typeof args.sub_agent_role === "string"
      ? args.sub_agent_role
      : typeof args.role === "string"
        ? args.role
        : undefined;
  const childCodename =
    typeof args.subagent_codename === "string"
      ? args.subagent_codename
      : typeof args.codename === "string"
        ? args.codename
        : undefined;
  const childAgentId = canonicalSubagentId(args, {
    role: childRole,
    codename: childCodename,
  });
  const childAvatar =
    typeof args.subagent_avatar === "string"
      ? args.subagent_avatar
      : typeof args.avatar === "string"
        ? args.avatar
        : undefined;
  const childParentId =
    typeof args.parent_tool_use_id === "string"
      ? args.parent_tool_use_id
      : typeof args.parentToolUseId === "string"
        ? args.parentToolUseId
        : undefined;
  const toolName =
    item.server === "team" && item.tool === "team_swarm"
      ? "team_swarm"
      : item.tool
        ? `mcp:${item.tool}`
        : "mcp";
  return {
    id: item.id,
    name: isSubagentTool && item.tool ? item.tool : toolName,
    status,
    startedAt,
    iteration,
    agentId: childAgentId,
    subAgentRole: childRole,
    subagentCodename: childCodename,
    subagentAvatar: childAvatar,
    parentToolUseId: childParentId,
    input: {
      server: item.server,
      tool: item.tool,
      arguments: args,
      progress: item.progress ?? null,
    },
    output: item.error
      ? item.progress
        ? { error: item.error, progress: item.progress }
        : { error: item.error }
      : item.progress
        ? { result: item.result, progress: item.progress }
        : item.result,
    ...finishFields(status, startedAt, turn, item.durationMs),
  };
}

function fileChangeItemToLiveEvent(
  item: FileChangeItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  return {
    id: item.id,
    name: "file_change",
    status,
    startedAt,
    iteration,
    input: {
      changes: item.changes,
      grantRoot: item.grantRoot,
    },
    output: item.changes,
    ...finishFields(status, startedAt, turn),
  };
}

function todoItemToLiveEvent(
  item: TodoListItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  return {
    id: item.id,
    name: "todo_write",
    status,
    startedAt,
    iteration,
    input: {
      items: item.plan.map((entry) => ({
        content: entry.title,
        status: entry.status,
      })),
      explanation: item.explanation,
    },
    output: item.plan,
    ...finishFields(status, startedAt, turn),
  };
}

function phaseStatusToTodoStatus(status: AgentPhaseSnapshot["status"]): string {
  if (status === "done") return "completed";
  if (status === "running" || status === "waiting_approval") {
    return "in_progress";
  }
  if (status === "error") return "error";
  return "pending";
}

function phaseSnapshotEventStatus(turn: Turn): LiveToolEvent["status"] {
  const phases = turn.phases ?? [];
  if (phases.some((phase) => phase.status === "error")) return "error";
  if (phases.some((phase) => phase.status === "waiting_approval")) {
    return "waiting_approval";
  }
  if (phases.some((phase) => phase.status === "running")) return "running";
  if (phases.length > 0 && phases.every((phase) => phase.status === "done")) {
    return "done";
  }
  return turn.status === "inProgress" ? "running" : "done";
}

export function phaseSnapshotsToLiveEvent(
  turn: Turn,
  iteration: number,
): LiveToolEvent | null {
  const phases = turn.phases ?? [];
  if (phases.length === 0) return null;
  const startedAt = toMillis(turn.startedAt);
  const status = phaseSnapshotEventStatus(turn);
  return {
    id: `server-phases:${turn.id}`,
    name: "todo_write",
    status,
    startedAt,
    iteration,
    input: {
      items: phases.map((phase) => ({
        content: phase.title,
        activeForm: phase.title,
        status: phaseStatusToTodoStatus(phase.status),
        phaseId: phase.id,
        index: phase.index,
        total: phase.total,
        activeItemId: phase.activeItemId,
        phaseKind: phase.phaseKind ?? null,
      })),
      workspaceFocus: turn.workspaceFocus,
      workbenchSnapshot: turn.workbenchSnapshot ?? null,
      source: "turn.phases",
    },
    output: phases,
    ...finishFields(status, startedAt, turn),
  };
}

function subagentItemToLiveEvent(
  item: SubagentItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  return {
    id: item.id,
    name: "subagent",
    status,
    startedAt,
    iteration,
    agentId: item.subagentId,
    subAgentRole: item.role ?? undefined,
    subagentCodename: item.codename ?? undefined,
    subagentAvatar: item.avatar ?? undefined,
    parentToolUseId: item.parentItemId ?? undefined,
    input: {
      subagentId: item.subagentId,
      role: item.role,
      name: item.name,
      parentItemId: item.parentItemId,
    },
    output: item.error ? { error: item.error } : item.summary,
    iterationCount: item.iterationCount ?? undefined,
    filesTouched: item.filesTouched,
    ...finishFields(status, startedAt, turn),
  };
}

function approvalItemToLiveEvent(
  item: ApprovalItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status: LiveToolEvent["status"] =
    item.decision === "pending" ? "waiting_approval" : liveStatus(item.status);
  return {
    id: item.targetItemId ?? item.id,
    name: item.method || "approval",
    status,
    startedAt,
    iteration,
    input: {
      requestId: item.requestId,
      method: item.method,
      params: item.params,
      decision: item.decision,
    },
    ...finishFields(status, startedAt, turn),
  };
}

function verificationItemToLiveEvent(
  item: VerificationItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  return {
    id: item.id,
    name: `verification:${item.kind}`,
    status,
    startedAt,
    iteration,
    input: {
      command: item.command,
      relatedFiles: item.relatedFiles,
      relatedChangeItemIds: item.relatedChangeItemIds,
    },
    output: {
      exitCode: item.exitCode,
      summary: item.summary,
      stdoutTail: item.stdoutTail,
      stderrTail: item.stderrTail,
    },
    ...finishFields(status, startedAt, turn),
  };
}

function visibilityItemToLiveEvent(
  item: VisibilityItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  return {
    id: item.id,
    name: "visibility",
    status,
    startedAt,
    iteration,
    input: {
      summary: item.summary,
      steps: item.steps,
    },
    ...finishFields(status, startedAt, turn),
  };
}

function artifactItemToLiveEvent(
  item: ArtifactItem,
  turn: Turn,
  iteration: number,
): LiveToolEvent {
  const startedAt = toMillis(item.createdAt);
  const status = liveStatus(item.status);
  return {
    id: item.id,
    name: "artifact",
    status,
    startedAt,
    iteration,
    input: {
      artifactId: item.artifactId,
      kind: item.kind,
      path: item.path,
      title: item.title,
      workspaceFocus: {
        itemId: item.id,
        view: item.kind === "image" ? "image" : "artifact",
        title: item.title ?? item.path,
        subtitle: item.path,
        previewUrl: item.previewUrl,
      },
    },
    output: {
      previewUrl: item.previewUrl,
      renderStatus: item.renderStatus,
      validationStatus: item.validationStatus,
    },
    ...finishFields(status, startedAt, turn),
  };
}

export function itemToLiveEvent(
  item: Item,
  turn: Turn,
  iteration: number,
): LiveToolEvent | null {
  if (item.type === "commandExecution") {
    return commandItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "mcpToolCall") {
    return mcpItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "fileChange") {
    return fileChangeItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "todo-list") {
    return todoItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "subagent") {
    return subagentItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "approval") {
    return approvalItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "verification") {
    return verificationItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "visibility") {
    return visibilityItemToLiveEvent(item, turn, iteration);
  }
  if (item.type === "artifact") {
    return artifactItemToLiveEvent(item, turn, iteration);
  }
  return null;
}

export function approvalToLiveEvent(
  approval: PendingApproval,
  iteration: number,
): LiveToolEvent {
  const params = approval.params;
  const tool =
    typeof params.tool === "string" && params.tool
      ? params.tool
      : "tool_approval";
  return {
    id: String(params.itemId || approval.requestId),
    name: tool,
    status: "waiting_approval",
    startedAt: toMillis(approval.createdAt),
    iteration,
    input: {
      tool,
      argsPreview: params.argsPreview,
      detail: params.detail,
      requestId: approval.requestId,
    },
  };
}
