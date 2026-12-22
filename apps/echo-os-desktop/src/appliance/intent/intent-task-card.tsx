import type { PointerEvent as ReactPointerEvent } from "react";
import {
  BotIcon,
  FileTextIcon,
  HistoryIcon,
  PictureInPicture2Icon,
  RotateCcwIcon,
  ShieldAlertIcon,
  SparklesIcon,
  TvIcon,
  XIcon,
} from "lucide-react";

import { plainSummaryLine } from "@/components/companion/echo-task-sticker";
import { parseEphemeralResult } from "@/appliance/ephemeral-result-parser";
import {
  approvalText,
  taskHeadline,
  taskProgress,
  taskStatusView,
} from "@/appliance/task-presentation";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { formatTaskModelName } from "@/appliance/task-space-card";
import { analyzeTaskSentinel } from "@/core/ambient";
import { formatTimeAgo } from "@/core/utils/datetime";
import { cn } from "@/lib/utils";
import { TONE_CHIP, type DesktopTheme } from "./intent-surface-helpers";

export interface IntentTaskCardProps {
  task: EchoTaskProjection;
  theme: DesktopTheme;
  cardPosition: { x: number; y: number };
  isDragging: boolean;
  agentLabel: string;
  onCardDragStart: (e: ReactPointerEvent<HTMLDivElement>, taskId: string) => void;
  onPinToPip: (task: EchoTaskProjection) => void;
  onHideTask: (task: EchoTaskProjection) => void;
  onOpenTask: (task: EchoTaskProjection, artifact?: string) => void;
  onOpenTaskSpace?: (taskId?: string) => void;
  onRequestApprovalDecision?: (
    task: EchoTaskProjection,
    approved: boolean,
  ) => void;
  onHandoffTaskToTV?: (task: EchoTaskProjection) => void;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
}

export function IntentTaskCard({
  task,
  theme,
  cardPosition,
  isDragging,
  agentLabel,
  onCardDragStart,
  onPinToPip,
  onHideTask,
  onOpenTask,
  onOpenTaskSpace,
  onRequestApprovalDecision,
  onHandoffTaskToTV,
  onOpenEphemeralResult,
}: IntentTaskCardProps) {
  const status = taskStatusView(task);
  const progress = taskProgress(task);
  const rawHeadline = taskHeadline(task);
  const headline = plainSummaryLine(rawHeadline ?? undefined) || rawHeadline;
  const showHeadline = Boolean(
    headline && headline.trim() !== task.title.trim(),
  );
  const sentinel = analyzeTaskSentinel(task);
  const artifacts = task.resultArtifacts ?? [];
  const updated = task.updatedAt ?? task.startedAt;
  const recentTrace = task.activity?.slice(-2).reverse() ?? [];
  const hasChangeProvider =
    task.changeProvider === "echo-os.files" ||
    task.changeProvider === "echo-agent.files";

  return (
    <article
      data-task-card="true"
      aria-label={task.title}
      className={cn(
        "pointer-events-auto flex min-w-0 flex-col overflow-hidden rounded-[22px] border shadow-2xl backdrop-blur-2xl transition-[transform,box-shadow,border-color] duration-200",
        isDragging
          ? "shadow-[0_30px_70px_rgba(0,0,0,0.5)] ring-2 ring-core/30"
          : "hover:-translate-y-0.5 hover:border-core/30",
        theme === "theme-white"
          ? "border-border bg-card/85 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.75),var(--echo-shadow-window)]"
          : "border-white/14 bg-card/90 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_18px_44px_-12px_rgba(0,0,0,0.58)]",
      )}
      style={{
        transform: `translate3d(${cardPosition.x}px, ${cardPosition.y}px, 0)`,
        zIndex: isDragging ? 50 : 30,
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        onPointerDown={(e) => onCardDragStart(e, task.id)}
        className="flex h-11 cursor-grab select-none items-center justify-between gap-2 px-5 pt-2 active:cursor-grabbing"
        title="按住拖动可移动卡片"
      >
        <div className="flex min-w-0 items-center gap-2">
          <BotIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="truncate text-[13px] font-semibold text-muted-foreground">
            {agentLabel}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {sentinel.level === "tainted" && (
            <span
              title={sentinel.reason}
              className="inline-flex items-center gap-1 rounded-full border border-breach/35 bg-breach/10 px-2 py-0.5 text-micro font-semibold text-breach"
            >
              <ShieldAlertIcon className="size-3 shrink-0" aria-hidden />
              Sentinel 污点守卫
            </span>
          )}
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-xs font-semibold",
              TONE_CHIP[status.tone],
            )}
          >
            {status.label}
            {status.tone === "active" && progress != null ? ` ${progress}%` : ""}
          </span>
          <button
            type="button"
            onClick={() => onPinToPip(task)}
            className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
            title="钉到右下角画中画"
            aria-label="钉在画中画"
          >
            <PictureInPicture2Icon className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onHideTask(task)}
            className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
            title="从桌面隐藏（不影响任务本身）"
            aria-label="从桌面隐藏"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3 px-5 pb-4 pt-1">
        <h3 className="line-clamp-2 text-[16px] font-semibold leading-snug tracking-tight">
          {task.title}
        </h3>
        {showHeadline && (
          <p className="line-clamp-2 text-sm leading-6 text-muted-foreground">
            {headline}
          </p>
        )}
        {status.tone === "active" && (
          <div
            className="h-1 w-full overflow-hidden rounded-full bg-black/5 "
            role="progressbar"
            aria-label="任务进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress ?? undefined}
          >
            <div
              className={cn(
                "h-full rounded-full bg-primary transition-all duration-500",
                progress == null && "w-1/3 animate-pulse",
              )}
              style={
                progress == null ? undefined : { width: `${progress}%` }
              }
            />
          </div>
        )}
        {task.displayStatus === "waiting_approval" && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-[13px]">
            <ShieldAlertIcon className="size-4 shrink-0 text-warning" />
            <span className="min-w-0 flex-1 text-warning">
              {approvalText(task)}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {onRequestApprovalDecision &&
                task.approval?.required !== false &&
                !task.leaseHealth?.recoveryNeeded && (
                  <>
                    <button
                      type="button"
                      onClick={() => onRequestApprovalDecision(task, true)}
                      className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                    >
                      批准
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestApprovalDecision(task, false)}
                      className="shrink-0 rounded-lg border border-breach/35 bg-breach/10 px-2.5 py-1 text-xs font-semibold text-breach transition-colors hover:bg-breach/20"
                    >
                      拒绝
                    </button>
                  </>
                )}
              {onOpenTaskSpace && (
                <button
                  type="button"
                  onClick={() => onOpenTaskSpace(task.id)}
                  className={cn(
                    "shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                    onRequestApprovalDecision &&
                      task.approval?.required !== false &&
                      !task.leaseHealth?.recoveryNeeded
                      ? "border border-warning/35 bg-warning/15 text-warning hover:bg-warning/25"
                      : "bg-warning text-primary-foreground hover:bg-warning",
                  )}
                >
                  去处理
                </button>
              )}
            </div>
          </div>
        )}
        {artifacts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {artifacts.slice(0, 3).map((artifact) => (
              <button
                key={artifact.resourceId}
                type="button"
                onClick={() => onOpenTask(task, artifact.resourceId)}
                className="inline-flex max-w-[14rem] items-center gap-1.5 truncate rounded-lg bg-black/[0.04] px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-black/[0.08] hover:text-foreground dark:bg-white/[0.06]"
                title={`打开产物：${artifact.relativePath}`}
              >
                <FileTextIcon className="size-3.5 shrink-0" />
                <span className="truncate">{artifact.name}</span>
              </button>
            ))}
            {artifacts.length > 3 && (
              <span className="px-1 py-1 text-xs text-muted-foreground">
                +{artifacts.length - 3}
              </span>
            )}
          </div>
        )}
        {recentTrace.length > 0 && (
          <div
            data-testid={`task-card-trace-${task.id}`}
            className="flex flex-wrap items-center gap-1.5 text-micro text-muted-foreground"
          >
            <HistoryIcon className="size-3 shrink-0 text-core/80" aria-hidden />
            {recentTrace.map((entry) => (
              <span
                key={entry.id}
                className="inline-flex max-w-[13rem] items-center gap-1 truncate rounded-md border border-border/70 bg-background/55 px-1.5 py-0.5"
                title={`${entry.action} · ${entry.target} (${entry.outcome})`}
              >
                <span className="truncate font-medium text-foreground/85">
                  {entry.capabilityId || entry.action}
                </span>
                <span className="shrink-0 text-micro opacity-75">
                  {entry.outcome}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      <footer className="flex flex-col gap-2 border-t border-black/5 px-5 py-2.5 text-xs">
        <span className="min-w-0 truncate text-muted-foreground">
          {updated ? `更新于 ${formatTimeAgo(updated, "zh-CN")}` : ""}
          {formatTaskModelName(task.modelName)
            ? ` · ${formatTaskModelName(task.modelName)}`
            : ""}
        </span>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {task.threadId && onHandoffTaskToTV && (
            <button
              type="button"
              data-testid="handoff-task-to-tv"
              onClick={() => onHandoffTaskToTV(task)}
              className="inline-flex items-center gap-1 rounded-lg border border-black/10 px-2 py-1 text-foreground/78 transition-colors hover:bg-black/5 hover:text-foreground dark:border-white/15 dark:text-white/80 dark:hover:bg-white/10 dark:hover:text-white"
              title="授权并将此任务接力投送到客厅 TV 大屏继续"
            >
              <TvIcon className="size-3.5 shrink-0" aria-hidden />
              投送到客厅
            </button>
          )}
          {onOpenTaskSpace && hasChangeProvider && (
            <button
              type="button"
              data-testid="task-card-changes-btn"
              onClick={() => onOpenTaskSpace(task.id)}
              className="inline-flex items-center gap-1 rounded-lg border border-core/30 bg-core/10 px-2 py-1 text-xs font-medium text-core transition-colors hover:bg-core/20"
              title="核验执行改动、查看 Diff 并可安全回滚"
            >
              <RotateCcwIcon className="size-3.5 shrink-0" aria-hidden />
              <span>改动 / 回滚</span>
            </button>
          )}
          {onOpenTaskSpace && (
            <button
              type="button"
              onClick={() => onOpenTaskSpace(task.id)}
              className="rounded-lg px-2 py-1 text-foreground/78 transition-colors hover:bg-black/5 hover:text-foreground dark:text-white/80 dark:hover:bg-white/10 dark:hover:text-white"
            >
              查看详情
            </button>
          )}
          {onOpenEphemeralResult && parseEphemeralResult(task) && (
            <button
              type="button"
              data-testid="open-ephemeral-result"
              onClick={() => onOpenEphemeralResult(task)}
              className="inline-flex items-center gap-1 rounded-lg border border-core/35 bg-core/10 px-2.5 py-1 text-micro font-semibold text-core transition-colors hover:bg-core/20"
            >
              <SparklesIcon className="size-3" aria-hidden />
              微界面
            </button>
          )}
          {task.threadId && (
            <button
              type="button"
              onClick={() => onOpenTask(task)}
              className="rounded-lg bg-primary px-3 py-1 font-semibold text-primary-foreground shadow-sm shadow-black/20 transition-colors hover:bg-primary"
            >
              打开 →
            </button>
          )}
        </div>
      </footer>
    </article>
  );
}
