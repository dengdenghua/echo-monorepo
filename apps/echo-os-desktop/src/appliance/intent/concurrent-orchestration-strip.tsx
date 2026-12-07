"use client";

import { useState } from "react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  LayersIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
} from "lucide-react";

import {
  taskHeadline,
  taskProgress,
  taskStatusView,
} from "@/appliance/task-presentation";
import {
  ACTIVE_TASK_STATUSES,
  FAILED_TASK_STATUSES,
  type EchoTaskProjection,
} from "@/appliance/task-space";
import { cn } from "@/lib/utils";
import type { DesktopTheme } from "./intent-surface-helpers";

/**
 * 并发多任务编排带：在并发运行或待审批状态时统一呈现审批、活跃泳道、改动回滚入口与中转站计数，
 * 避免多 Agent 并发任务在桌面退化成单点隐藏或杂乱窗口堆叠。
 */
export function ConcurrentOrchestrationStrip({
  tasks,
  theme = "theme-white",
  stagedHubCount = 0,
  agentLabel,
  onRequestApprovalDecision,
  onOpenTask,
  onOpenTaskSpace,
  onOpenSuperHub,
}: {
  tasks: readonly EchoTaskProjection[];
  theme?: DesktopTheme;
  stagedHubCount?: number;
  agentLabel: (agentId: string | null | undefined) => string;
  onRequestApprovalDecision?: (
    task: EchoTaskProjection,
    approved: boolean,
  ) => void;
  onOpenTask: (task: EchoTaskProjection) => void;
  onOpenTaskSpace?: (taskId?: string) => void;
  onOpenSuperHub?: () => void;
}) {
  const waitingTasks = tasks.filter(
    (task) => task.displayStatus === "waiting_approval",
  );
  const runningTasks = tasks.filter(
    (task) =>
      task.displayStatus !== "waiting_approval" &&
      ACTIVE_TASK_STATUSES.includes(task.displayStatus),
  );
  const failedTasks = tasks.filter((task) =>
    FAILED_TASK_STATUSES.includes(task.displayStatus),
  );
  const reversibleTasks = tasks.filter(
    (task) =>
      task.displayStatus === "completed" &&
      (task.changeProvider === "echo-os.files" ||
        task.changeProvider === "echo-agent.files"),
  );

  const attentionTasks = [
    ...waitingTasks,
    ...runningTasks,
    ...failedTasks,
    ...reversibleTasks,
  ];
  const hasConcurrentBusy =
    waitingTasks.length + runningTasks.length + failedTasks.length >= 2 ||
    (waitingTasks.length + runningTasks.length >= 1 &&
      (stagedHubCount > 0 || reversibleTasks.length > 0));

  const [expanded, setExpanded] = useState(
    () => waitingTasks.length > 0 || runningTasks.length >= 2,
  );

  if (!hasConcurrentBusy || attentionTasks.length === 0) return null;

  const lanes = attentionTasks.slice(0, 4);

  return (
    <section
      data-testid="concurrent-orchestration-strip"
      data-desktop-interactive
      aria-label="并发任务编排"
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "w-full max-w-2xl rounded-2xl border px-3 py-2 text-left backdrop-blur-2xl transition-all",
        theme === "theme-white"
          ? "border-white/75 bg-white/68 text-foreground shadow-[0_10px_28px_-12px_rgba(12,28,52,0.18)]"
          : "border-white/15 bg-card/74 text-foreground shadow-[0_14px_34px_-12px_rgba(0,0,0,0.52)]",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
          <span className="font-semibold text-foreground/88">并发编排</span>
          {waitingTasks.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 font-semibold text-warning">
              <ShieldAlertIcon className="size-3" aria-hidden />
              待审批 {waitingTasks.length}
            </span>
          )}
          {runningTasks.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-core/15 px-2 py-0.5 font-semibold text-core">
              <span className="size-1.5 animate-pulse rounded-full bg-core" />
              运行中 {runningTasks.length}
            </span>
          )}
          {failedTasks.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-breach/12 px-2 py-0.5 font-semibold text-breach">
              异常 {failedTasks.length}
            </span>
          )}
          {reversibleTasks.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              <RotateCcwIcon className="size-3" aria-hidden />
              可核验 {reversibleTasks.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {stagedHubCount > 0 && onOpenSuperHub && (
            <button
              type="button"
              data-testid="orchestration-superhub-btn"
              onClick={onOpenSuperHub}
              className="inline-flex items-center gap-1 rounded-full border border-core/30 bg-core/10 px-2 py-0.5 text-[11px] font-medium text-core transition hover:bg-core/20"
            >
              <LayersIcon className="size-3" aria-hidden />
              <span>中转站 {stagedHubCount}</span>
            </button>
          )}
          {lanes.length > 0 && (
            <button
              type="button"
              data-testid="orchestration-toggle-btn"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <span>{expanded ? "收起泳道" : `展开 ${lanes.length} 条泳道`}</span>
              {expanded ? (
                <ChevronUpIcon className="size-3.5" aria-hidden />
              ) : (
                <ChevronDownIcon className="size-3.5" aria-hidden />
              )}
            </button>
          )}
        </div>
      </div>

      {expanded && lanes.length > 0 && (
        <div
          data-testid="concurrent-orchestration-lanes"
          className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {lanes.map((task) => {
            const status = taskStatusView(task);
            const headline = taskHeadline(task);
            const progress = taskProgress(task);
            const canApproveInline =
              task.displayStatus === "waiting_approval" &&
              Boolean(onRequestApprovalDecision) &&
              task.approval?.required !== false &&
              !task.leaseHealth?.recoveryNeeded;
            const hasChanges =
              task.changeProvider === "echo-os.files" ||
              task.changeProvider === "echo-agent.files";

            return (
              <div
                key={task.id}
                data-testid={`orchestration-lane-${task.id}`}
                className="flex min-w-0 flex-col justify-between gap-1.5 rounded-xl border border-border/80 bg-background/75 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-muted-foreground">
                      {agentLabel(task.agentId)}
                    </span>
                    <span className="shrink-0 text-[10.5px] font-semibold text-foreground/80">
                      {status.label}
                      {status.tone === "active" && progress != null
                        ? ` ${progress}%`
                        : ""}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate font-semibold text-foreground">
                    {task.title}
                  </p>
                  {headline && headline.trim() !== task.title.trim() && (
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {headline}
                    </p>
                  )}
                  {status.tone === "active" && (
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-foreground/10">
                      <div
                        className={cn(
                          "h-full rounded-full bg-primary transition-all duration-300",
                          progress == null && "w-1/3 animate-pulse",
                        )}
                        style={
                          progress == null ? undefined : { width: `${progress}%` }
                        }
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {canApproveInline && onRequestApprovalDecision && (
                    <>
                      <button
                        type="button"
                        onClick={() => onRequestApprovalDecision(task, true)}
                        className="rounded-lg bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                      >
                        批准
                      </button>
                      <button
                        type="button"
                        onClick={() => onRequestApprovalDecision(task, false)}
                        className="rounded-lg border border-breach/35 bg-breach/10 px-2 py-0.5 text-[11px] font-semibold text-breach hover:bg-breach/20"
                      >
                        拒绝
                      </button>
                    </>
                  )}
                  {hasChanges && onOpenTaskSpace && (
                    <button
                      type="button"
                      onClick={() => onOpenTaskSpace(task.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-core/35 bg-core/10 px-2 py-0.5 text-[11px] font-semibold text-core hover:bg-core/20"
                    >
                      <RotateCcwIcon className="size-3" aria-hidden />
                      <span>改动/回滚</span>
                    </button>
                  )}
                  {task.threadId && (
                    <button
                      type="button"
                      onClick={() => onOpenTask(task)}
                      className="rounded-lg border border-border px-2 py-0.5 text-[11px] font-medium text-foreground/85 hover:bg-foreground/[0.06]"
                    >
                      对话
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
