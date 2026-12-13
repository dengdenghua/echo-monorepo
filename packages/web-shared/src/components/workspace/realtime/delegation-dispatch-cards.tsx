import { isRecord } from "@/core/utils/guards";
import { QueryClientContext } from "@tanstack/react-query";
import {
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  UsersIcon,
} from "lucide-react";
import { useContext, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAgents, type Agent } from "@/core/agents";
import { primaryPersonaAgentIdOrDefault } from "@/core/agents/persona-policy";
import { writeTaskCollaboratorPreset } from "@/core/collaboration/task-collaborator-preset";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { cn } from "@/lib/utils";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline-types";

export interface DelegationDispatchItem {
  key: string;
  agentId: string;
  taskSummary: string;
  status: "running" | "completed" | "error";
  outputPreview: string;
  outputText: string;
  durationMs?: number;
  toolName: string;
}

const DELEGATION_TOOL_NAMES = new Set([
  "call_agent",
  "call_agent_parallel",
  "call_agent_vote",
  "run_orchestration",
  "run_pipeline",
  "define_subagent",
  "update_org_agent",
  "create_or_clone_org_agent",
  "toggle_org_agent",
]);

function stripToolPrefix(raw: string): string {
  return raw
    .trim()
    .replace(/^mcp:/i, "")
    .replace(/^mcp__echo__/i, "")
    .replace(/^echo_/i, "");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isRecord(parsed)) {
          return parsed;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function previewText(value: unknown, limit = 160): string {
  if (typeof value === "string") {
    const clean = value.replace(/\s+/g, " ").trim();
    return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
  }
  const rec = asRecord(value);
  if (!rec) return "";
  const candidate =
    asString(rec.output) ||
    asString(rec.answer) ||
    asString(rec.result) ||
    asString(rec.summary) ||
    asString(rec.error) ||
    asString(rec.message);
  if (candidate) {
    const clean = candidate.replace(/\s+/g, " ").trim();
    return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
  }
  return "";
}

function normalizeStatus(
  status: LiveToolEvent["status"],
): DelegationDispatchItem["status"] {
  if (status === "running" || status === "waiting_approval") return "running";
  if (status === "error" || status === "interrupted") return "error";
  return "completed";
}

function parseParallelSpecs(
  input: Record<string, unknown> | null,
): Record<string, unknown>[] {
  if (!input) return [];
  const rawSpecs = input.specs ?? asRecord(input.arguments)?.specs;
  if (Array.isArray(rawSpecs)) {
    return rawSpecs.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
  }
  if (typeof rawSpecs === "string") {
    try {
      const parsed: unknown = JSON.parse(rawSpecs);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object" && !Array.isArray(item),
        );
      }
    } catch {
      return [];
    }
  }
  return [];
}

function resolveDurationMs(event: LiveToolEvent): number | undefined {
  if (typeof event.durationMs === "number" && event.durationMs >= 0) {
    return event.durationMs;
  }
  if (
    typeof event.finishedAt === "number" &&
    typeof event.startedAt === "number" &&
    event.finishedAt >= event.startedAt
  ) {
    return event.finishedAt - event.startedAt;
  }
  return undefined;
}

export function extractDelegationDispatches(
  events: readonly LiveToolEvent[],
): DelegationDispatchItem[] {
  const items: DelegationDispatchItem[] = [];

  for (const event of events) {
    const toolName = stripToolPrefix(event.name);
    if (!DELEGATION_TOOL_NAMES.has(toolName)) continue;

    const input = asRecord(event.input);
    const args = asRecord(input?.arguments) ?? input;
    const status = normalizeStatus(event.status);
    const durationMs = resolveDurationMs(event);

    if (toolName === "call_agent_parallel") {
      const specs = parseParallelSpecs(input);
      if (specs.length > 0) {
        const outRec = asRecord(event.output);
        const resultsArr = Array.isArray(outRec?.results) ? outRec.results : [];
        const consumed = new Set<number>();
        specs.forEach((spec, idx) => {
          const agentId =
            asString(spec.agent_id) ||
            asString(spec.agent_name) ||
            asString(spec.role) ||
            asString(spec.name) ||
            "researcher";
          const taskSummary =
            asString(spec.prompt) ||
            asString(spec.task) ||
            asString(spec.objective) ||
            asString(spec.goal) ||
            "并行子任务";
          const namedIndex = resultsArr.findIndex((result, index) => {
            const row = asRecord(result);
            return !consumed.has(index) && (row?.agent_id === agentId || row?.agent_name === agentId);
          });
          const indexed = asRecord(resultsArr[idx]);
          const index = namedIndex >= 0 ? namedIndex : idx;
          const matches = namedIndex >= 0 || (!indexed?.agent_id && !indexed?.agent_name && !consumed.has(index));
          const laneOut = matches ? resultsArr[index] : undefined;
          if (matches) consumed.add(index);
          const laneRec = asRecord(laneOut);
          const laneStatus: DelegationDispatchItem["status"] =
            laneRec?.success === false ? "error" : status;
          items.push({
            key: `${event.id}:${idx}:${agentId}`,
            agentId,
            taskSummary: previewText(taskSummary, 96) || "并行子任务",
            status: laneStatus,
            outputPreview:
              previewText(laneOut) || previewText(event.error) || "",
            outputText: previewText(laneOut, 8000) || previewText(event.error, 8000),
            durationMs,
            toolName,
          });
        });
        continue;
      }
    }

    const agentId =
      asString(args?.agent_id) ||
      asString(args?.agent_name) ||
      asString(args?.role) ||
      asString(args?.name) ||
      asString(event.subAgentRole) ||
      asString(event.agentId) ||
      (toolName === "run_orchestration" ? "orchestration" : "assistant");
    const taskSummary =
      asString(args?.prompt) ||
      asString(args?.task) ||
      asString(args?.question) ||
      asString(args?.description) ||
      asString(args?.display_name) ||
      toolName;

    items.push({
      key: `${event.id}:${agentId}`,
      agentId,
      taskSummary: previewText(taskSummary, 96) || toolName,
      status,
      outputPreview:
        previewText(event.output) || previewText(event.error) || "",
      outputText: previewText(event.output, 8000) || previewText(event.error, 8000),
      durationMs,
      toolName,
    });
  }

  return items;
}

function buildTakeoverPrompt(item: DelegationDispatchItem): string {
  return `【从 Echo 小怪兽派工接管】\n任务目标：${item.taskSummary}${
    item.outputPreview ? `\n当前进展摘要：${item.outputPreview}` : ""
  }\n请在此基础上继续推进。`;
}

function formatDuration(ms?: number): string | null {
  if (typeof ms !== "number" || ms <= 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function DispatchCardsInner({
  events,
  agents,
}: {
  events: readonly LiveToolEvent[];
  agents: Agent[];
}) {
  const navigate = useNavigate();
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const dispatches = useMemo(
    () => extractDelegationDispatches(events),
    [events],
  );
  const agentMap = useMemo(() => {
    const map = new Map<string, Agent>();
    for (const agent of agents) {
      map.set(agent.name.toLowerCase(), agent);
    }
    return map;
  }, [agents]);

  if (dispatches.length === 0) return null;

  return (
    <section
      data-testid="delegation-dispatch-cards"
      className="mx-auto mb-3 w-full max-w-3xl rounded-2xl border border-border-subtle bg-card/85 p-3 shadow-xs"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <BotIcon className="size-3.5 text-primary" aria-hidden="true" />
          <span>角色派工动态 ({dispatches.length})</span>
        </div>
        <span className="text-micro text-muted-foreground">
          小怪兽委派明细 · 支持一键接管
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {dispatches.map((item) => {
          const matchedAgent = agentMap.get(item.agentId.toLowerCase());
          const displayName =
            matchedAgent?.display_name?.trim() ||
            matchedAgent?.name ||
            item.agentId;
          const duration = formatDuration(item.durationMs);
          const expanded = Boolean(expandedKeys[item.key]);
          const statusLabel =
            item.status === "running"
              ? "执行中"
              : item.status === "error"
                ? "异常"
                : "已完成";
          const statusClass =
            item.status === "running"
              ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              : item.status === "error"
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";

          return (
            <div
              key={item.key}
              className="flex flex-col justify-between gap-2 rounded-xl border border-border-subtle/80 bg-background/75 p-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <DelegationAvatar
                    avatarUrl={matchedAgent?.avatar_url}
                    displayName={displayName}
                    icon={matchedAgent?.icon}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-foreground">
                      {displayName}
                    </div>
                    <div className="truncate text-micro text-muted-foreground">
                      @{item.agentId} · {item.toolName}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {duration && (
                    <span className="text-micro text-muted-foreground">
                      {duration}
                    </span>
                  )}
                  <Badge
                    variant="outline"
                    className={cn(
                      "h-5 px-1.5 text-micro font-medium",
                      statusClass,
                    )}
                  >
                    {statusLabel}
                  </Badge>
                </div>
              </div>

              <p className="line-clamp-2 text-xs text-muted-foreground">
                {item.taskSummary}
              </p>

              {item.outputPreview && (
                <div>
                  <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-1.5 text-micro text-foreground/85">
                    {expanded ? item.outputText : item.outputPreview}
                  </p>
                  {item.outputText !== item.outputPreview && <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() =>
                      setExpandedKeys((prev) => ({
                        ...prev,
                        [item.key]: !prev[item.key],
                      }))
                    }
                    className="inline-flex items-center gap-1 text-micro text-muted-foreground hover:text-foreground"
                  >
                    {expanded ? (
                      <ChevronDownIcon className="size-3" />
                    ) : (
                      <ChevronRightIcon className="size-3" />
                    )}
                    <span>{expanded ? "收起摘要" : "查看摘要"}</span>
                  </button>}
                </div>
              )}

              <div className="flex items-center gap-1.5 pt-0.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 gap-1 px-2 text-micro"
                  onClick={() => {
                    void navigate(
                      taskWorkspaceRoute({
                        agentId: item.agentId,
                        prompt: buildTakeoverPrompt(item),
                      }),
                    );
                  }}
                >
                  <span>接管对话</span>
                  <ArrowUpRightIcon className="size-3" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-micro text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    const leaderId = primaryPersonaAgentIdOrDefault(
                      item.agentId,
                    );
                    writeTaskCollaboratorPreset({
                      leaderId,
                      collaboratorIds: [item.agentId],
                      mode: "cluster",
                      label: item.taskSummary.slice(0, 24),
                      openPicker: false,
                    });
                    void navigate(
                      taskWorkspaceRoute({
                        agentId: leaderId,
                        prompt: buildTakeoverPrompt(item),
                      }),
                    );
                  }}
                >
                  <UsersIcon className="size-3" />
                  <span>拉群协作</span>
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function DispatchCardsWithQuery({
  events,
}: {
  events: readonly LiveToolEvent[];
}) {
  const { agents } = useAgents();
  return <DispatchCardsInner events={events} agents={agents} />;
}

function DelegationAvatar({
  avatarUrl,
  displayName,
  icon,
}: {
  avatarUrl?: string | null;
  displayName: string;
  icon?: string | null;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (avatarUrl && failedSrc !== avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={displayName}
        onError={() => setFailedSrc(avatarUrl)}
        className="size-6 shrink-0 rounded-full object-cover"
      />
    );
  }
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium">
      {icon || displayName.trim().charAt(0).toUpperCase() || "🤖"}
    </span>
  );
}

export function DelegationDispatchCards({
  events,
}: {
  events: readonly LiveToolEvent[];
}) {
  const queryClient = useContext(QueryClientContext);
  if (events.length === 0) return null;
  if (!queryClient) {
    return <DispatchCardsInner events={events} agents={[]} />;
  }
  return <DispatchCardsWithQuery events={events} />;
}
