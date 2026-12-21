"use client";

import { useMemo, useState } from "react";
import {
  CheckCircle2Icon,
  GitBranchIcon,
  InfinityIcon,
  Loader2Icon,
  SendIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type {
  MilestoneView,
  ProjectTaskExecutionDepth,
  ProjectTaskReadModel,
} from "./project-workbench-types";
import { HEALTH_DOT, STATUS_LABEL, TEAM_MODE_LABEL } from "./project-workbench-model";

function taskLayers(tasks: ProjectTaskReadModel[]): ProjectTaskReadModel[][] {
  if (tasks.length === 0) return [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const memo = new Map<string, number>();
  const depthOf = (id: string, visiting = new Set<string>()): number => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const task = byId.get(id);
    const deps = (task?.depends_on ?? []).filter((d) => byId.has(d));
    const depth =
      deps.length === 0 ? 0 : 1 + Math.max(...deps.map((d) => depthOf(d, visiting)));
    visiting.delete(id);
    memo.set(id, depth);
    return depth;
  };
  const layers = new Map<number, ProjectTaskReadModel[]>();
  for (const task of tasks) {
    const layer = depthOf(task.id);
    const group = layers.get(layer) ?? [];
    group.push(task);
    layers.set(layer, group);
  }
  return [...layers.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, group]) => group);
}

export function MilestonePipelineGraph({
  milestones,
  tasks,
  onConfigureTask,
  onSteerTask,
  busyTaskId,
}: {
  milestones: MilestoneView[];
  tasks: ProjectTaskReadModel[];
  onConfigureTask?: (
    taskId: string,
    patch: { teamMode?: string; executionDepth?: ProjectTaskExecutionDepth },
  ) => void;
  onSteerTask?: (taskId: string, note: string) => void;
  busyTaskId?: string | null;
}) {
  const [selectedMsId, setSelectedMsId] = useState<string>(
    () =>
      milestones.find((m) => m.status === "active" || m.status === "in_progress")?.id ??
      milestones[0]?.id ??
      "",
  );
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [steerDraft, setSteerDraft] = useState("");

  const activeMs =
    milestones.find((m) => m.id === selectedMsId) ?? milestones[0] ?? null;
  const msTasks = useMemo(
    () => (activeMs ? tasks.filter((t) => t.milestone_id === activeMs.id) : []),
    [activeMs, tasks],
  );
  const layers = useMemo(() => taskLayers(msTasks), [msTasks]);

  if (milestones.length === 0) return null;

  return (
    <section
      data-testid="milestone-pipeline-graph"
      className="space-y-3 rounded-xl border border-border-default bg-card/70 p-3 shadow-[var(--shadow-xs)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <GitBranchIcon className="size-3.5 text-primary" />
          <span>阶段流水线 &amp; 任务拓扑</span>
        </div>
        <span className="text-micro text-muted-foreground">
          点击阶段查看依赖与行内微调
        </span>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {milestones.map((ms, index) => {
          const selected = activeMs?.id === ms.id;
          return (
            <button
              key={ms.id}
              type="button"
              onClick={() => setSelectedMsId(ms.id)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors",
                selected
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border-subtle bg-background/60 text-muted-foreground hover:text-foreground",
              )}
            >
              <span className={cn("size-2 rounded-full", HEALTH_DOT[ms.health])} />
              <span className="max-w-28 truncate font-medium">
                {index + 1}. {ms.name}
              </span>
              <span className="text-micro opacity-75">
                {ms.progressPercent}%
              </span>
            </button>
          );
        })}
      </div>

      {activeMs && layers.length > 0 ? (
        <div className="space-y-2 border-t border-border-subtle pt-2.5">
          {layers.map((layerTasks, layerIndex) => (
            <div key={layerIndex} className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">
                {layerIndex === 0 ? "并行起点" : `第 ${layerIndex + 1} 级下游（依赖完成后启动）`}
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {layerTasks.map((task) => {
                  const expanded = expandedTaskId === task.id;
                  const busy = busyTaskId === task.id;
                  const terminal = task.status === "done";
                  return (
                    <div
                      key={task.id}
                      className="rounded-lg border border-border-subtle bg-background/80 p-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTaskId(expanded ? null : task.id)
                        }
                        className="flex w-full items-start justify-between gap-2 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {task.status === "done" ? (
                              <CheckCircle2Icon className="size-3 shrink-0 text-primary" />
                            ) : task.status === "running" ? (
                              <Loader2Icon className="size-3 shrink-0 animate-spin text-core" />
                            ) : null}
                            <span className="truncate font-medium">
                              {task.goal || task.id}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                            <Badge variant="outline" className="min-h-5 px-1 py-0">
                              {STATUS_LABEL[task.status] ?? task.status}
                            </Badge>
                            {task.team_mode ? (
                              <Badge variant="outline" className="min-h-5 px-1 py-0">
                                {TEAM_MODE_LABEL[task.team_mode] ?? task.team_mode}
                              </Badge>
                            ) : null}
                            {task.execution_depth === "persistent" ? (
                              <Badge
                                variant="outline"
                                className="min-h-5 border-primary/40 bg-primary/10 px-1 py-0 text-primary"
                              >
                                <InfinityIcon className="mr-0.5 size-2.5" />
                                持久迭代
                              </Badge>
                            ) : null}
                            {(task.depends_on?.length ?? 0) > 0 ? (
                              <span>依赖 {task.depends_on?.join(", ")}</span>
                            ) : null}
                          </div>
                        </div>
                      </button>

                      {expanded && !terminal && (onConfigureTask || onSteerTask) ? (
                        <div className="mt-2 space-y-2 border-t border-border-subtle pt-2">
                          {onConfigureTask ? (
                            <div className="flex flex-wrap items-center gap-1">
                              {(["single", "swarm", "cluster", "human"] as const).map(
                                (mode) => (
                                  <Button
                                    key={mode}
                                    type="button"
                                    size="sm"
                                    variant={
                                      task.team_mode === mode ? "default" : "outline"
                                    }
                                    className="h-6 px-1.5 text-xs"
                                    disabled={busy || task.status === "running"}
                                    onClick={() =>
                                      onConfigureTask(task.id, { teamMode: mode })
                                    }
                                  >
                                    {TEAM_MODE_LABEL[mode] ?? mode}
                                  </Button>
                                ),
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  task.execution_depth === "persistent"
                                    ? "default"
                                    : "outline"
                                }
                                className="ml-auto h-6 px-1.5 text-xs"
                                disabled={busy || task.status === "running"}
                                onClick={() =>
                                  onConfigureTask(task.id, {
                                    executionDepth:
                                      task.execution_depth === "persistent"
                                        ? "standard"
                                        : "persistent",
                                  })
                                }
                              >
                                <InfinityIcon className="mr-0.5 size-3" />
                                {task.execution_depth === "persistent"
                                  ? "标准尝试"
                                  : "开启持久"}
                              </Button>
                            </div>
                          ) : null}

                          {onSteerTask ? (
                            <div className="flex items-center gap-1.5">
                              <Input
                                value={steerDraft}
                                onChange={(e) => setSteerDraft(e.target.value)}
                                placeholder="补充纠偏指示（立即注入节点）…"
                                className="h-7 text-xs"
                                disabled={busy}
                              />
                              <Button
                                type="button"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                disabled={busy || !steerDraft.trim()}
                                onClick={() => {
                                  const text = steerDraft.trim();
                                  if (!text) return;
                                  onSteerTask(task.id, text);
                                  setSteerDraft("");
                                }}
                              >
                                <SendIcon className="size-3" />
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
