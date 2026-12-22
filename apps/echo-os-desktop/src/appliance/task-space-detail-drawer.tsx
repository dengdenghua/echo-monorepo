import {
  AlertCircleIcon,
  ArrowRightIcon,
  BotIcon,
  ClockAlertIcon,
  GitBranchIcon,
  Loader2Icon,
  MessageSquareTextIcon,
  PlayIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";

import { AgentFileChangesPanel } from "./agent-file-changes-panel";
import { TaskChangesPanel } from "./task-changes-panel";
import {
  APPROVAL_EXPIRED,
  APPROVAL_EXPIRED_DETAIL,
  APPROVAL_UNVERIFIABLE,
  approvalDeadlineText,
  isExpiredApproval,
} from "./task-approval-consent";
import {
  LEASE_STATE_LABELS,
  RECOVERY_ACTION_LABELS,
  executionEngineLabel,
  formatTaskModelName,
  formatTaskSummaryText,
  statusMeta,
} from "./task-space-card";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { cn } from "@/lib/utils";

export function TaskDetailDrawer({
  task,
  busy,
  actionError,
  actionMessage,
  onClose,
  onOpenWorkspace,
  onRequestTakeover,
  onRequestResume,
  onRequestApproval,
  onRequestRerun,
}: {
  task: EchoTaskProjection;
  busy: boolean;
  actionError: string | null;
  actionMessage: string | null;
  onClose: () => void;
  onOpenWorkspace: (artifact?: string) => void;
  onRequestTakeover: () => void;
  onRequestResume: () => void;
  onRequestApproval: (approved: boolean) => void;
  onRequestRerun?: () => void;
}) {
  const visibleStatus = task.displayStatus || task.status;
  const meta = statusMeta(visibleStatus);
  const StatusIcon = meta.icon;
  const latestActivity = task.activity.slice(-8).reverse();
  return (
    <>
      <button
        type="button"
        aria-label="关闭任务详情"
        onClick={onClose}
        className="absolute inset-0 top-12 z-10 bg-scrim/12 backdrop-blur-[1px]"
      />
      <aside
        aria-label="任务详情"
        className="absolute bottom-0 right-0 top-12 z-20 flex w-[min(410px,100%)] flex-col border-l border-border bg-card/96 shadow-2xl backdrop-blur-2xl"
      >
        <header className="flex shrink-0 items-start gap-3 border-b border-border px-5 py-4">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            <BotIcon className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="line-clamp-2 text-sm font-semibold text-foreground">
              {task.title}
            </h2>
            <div
              className={cn("mt-1 flex items-center gap-1 text-xs", meta.color)}
            >
              <StatusIcon className="size-3.5" />
              {meta.label}
              <span className="text-muted-foreground">·</span>
              <span className="font-mono text-micro text-muted-foreground">
                {task.id.slice(0, 8)}
              </span>
            </div>
          </div>
          <button
            type="button"
            aria-label="收起任务详情"
            onClick={onClose}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {task.summary && (
            <section>
              <div className="text-[12px] font-semibold uppercase text-muted-foreground">
                任务目标
              </div>
              <p className="mt-1.5 whitespace-pre-line text-xs leading-5 text-muted-foreground">
                {formatTaskSummaryText(task.summary)}
              </p>
            </section>
          )}

          {task.terminalReason &&
            ["failed", "disconnected", "cancelled"].includes(task.status) && (
              <section className="rounded-xl border border-breach/30 bg-breach/10 px-3 py-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-breach">
                  <AlertCircleIcon className="size-3.5" />
                  结束原因
                </div>
                <p className="mt-1.5 text-[12px] leading-5 text-breach">
                  {task.terminalReason}
                </p>
              </section>
            )}

          <section className="grid grid-cols-2 gap-2">
            {[
              ["Agent", task.agentId || "未记录"],
              ["引擎", executionEngineLabel(task.executionEngine)],
              ["模型", formatTaskModelName(task.modelName) || "自动选择"],
              ["模式", task.mode || "默认"],
              ["类型", task.kind || "task"],
              ["线程", task.threadId ? task.threadId.slice(0, 8) : "未关联"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-background px-3 py-2">
                <div className="text-[12px] text-muted-foreground">{label}</div>
                <div className="mt-0.5 truncate text-[12px] font-medium text-foreground">
                  {value}
                </div>
              </div>
            ))}
          </section>

          {task.leaseHealth?.recoveryNeeded && (
            <section className="rounded-xl border border-breach/30 bg-breach/10 px-3 py-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-breach">
                <GitBranchIcon className="size-3.5" />
                Agent 租约需要恢复
              </div>
              <p className="mt-1.5 text-[12px] leading-5 text-breach">
                {task.leaseHealth.canResume
                  ? "Agent 找到了检查点。先接管任务租约，再回到原任务触发继续。"
                  : "当前没有可直接恢复的检查点。接管只会重新取得任务控制权，不会假装任务已经继续执行。"}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[12px]">
                {LEASE_STATE_LABELS[task.leaseHealth.state] && (
                  <span className="rounded-md bg-card/70 px-2 py-1 text-breach">
                    租约{LEASE_STATE_LABELS[task.leaseHealth.state]}
                  </span>
                )}
                {task.leaseHealth.recommendedAction &&
                  RECOVERY_ACTION_LABELS[
                    task.leaseHealth.recommendedAction
                  ] && (
                    <span className="rounded-md bg-card/70 px-2 py-1 text-breach">
                      {
                        RECOVERY_ACTION_LABELS[
                          task.leaseHealth.recommendedAction
                        ]
                      }
                    </span>
                  )}
              </div>
            </section>
          )}

          {task.executionRecovery?.checkpointAvailable && (
            <section className="rounded-xl border border-core/30 bg-core/10 px-3 py-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-core">
                <PlayIcon className="size-3.5" />
                Agent 执行检查点
              </div>
              <p className="mt-1.5 text-[12px] leading-5 text-core">
                {task.executionRecovery.reason}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[12px]">
                <span className="rounded-md bg-card/70 px-2 py-1 text-core">
                  第 {task.executionRecovery.iteration ?? "?"} 轮
                </span>
                {task.executionRecovery.phase && (
                  <span className="rounded-md bg-card/70 px-2 py-1 font-mono text-core">
                    {task.executionRecovery.phase}
                  </span>
                )}
              </div>
            </section>
          )}

          {task.resultArtifacts && task.resultArtifacts.length > 0 && (
            <section>
              <div className="text-[12px] font-semibold uppercase text-muted-foreground">
                任务产物
              </div>
              <div className="mt-2 space-y-1.5">
                {task.resultArtifacts.map((artifact) => (
                  <button
                    key={artifact.resourceId}
                    type="button"
                    onClick={() => onOpenWorkspace(artifact.resourceId)}
                    className="flex w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-left text-[12px] text-foreground transition hover:border-core/30 hover:bg-core/10"
                  >
                    <ArrowRightIcon className="size-3 shrink-0 text-core" />
                    <span className="min-w-0 flex-1 truncate">
                      {artifact.name}
                    </span>
                    <span className="shrink-0 text-[12px] text-muted-foreground">
                      {artifact.area}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {task.approval && (
            <section className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-warning">
                <ShieldCheckIcon className="size-3.5" />
                等待人工确认
              </div>
              <p className="mt-1.5 text-[12px] leading-5 text-warning">
                {task.approval.reason ||
                  "该任务需要在原任务中完成确认。涉及系统能力时仍必须经过设备密码与能力策略，任务空间不会旁路批准。"}
              </p>
              {approvalDeadlineText(task.approval.expiresAt) && (
                <p className="mt-1.5 text-[12px] font-medium text-warning">
                  {approvalDeadlineText(task.approval.expiresAt)}
                </p>
              )}
            </section>
          )}

          {isExpiredApproval(task) && (
            <section className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-warning">
                <ClockAlertIcon className="size-3.5" />
                {APPROVAL_EXPIRED}
              </div>
              <p className="mt-1.5 text-[12px] leading-5 text-warning">
                {APPROVAL_EXPIRED_DETAIL}
              </p>
              {task.approvalExpired?.reason && (
                <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
                  {task.approvalExpired.reason}
                </p>
              )}
            </section>
          )}

          {task.changeProvider === "echo-os.files" ? (
            <TaskChangesPanel key={task.id} taskId={task.id} />
          ) : task.changeProvider === "echo-agent.files" ? (
            <AgentFileChangesPanel key={task.id} taskId={task.id} />
          ) : (
            <p className="text-[12px] text-muted-foreground">
              本任务尚无可核验的文件变更记录。
            </p>
          )}

          {task.runtimeCapabilityGroups.length > 0 && (
            <section>
              <div className="text-[12px] font-semibold uppercase text-muted-foreground">
                Agent 运行能力
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {task.runtimeCapabilityGroups.map((group) => (
                  <span
                    key={group}
                    className="rounded-md border border-border bg-background px-2 py-1 font-mono text-[12px] text-muted-foreground"
                  >
                    {group}
                  </span>
                ))}
              </div>
            </section>
          )}

          {latestActivity.length > 0 && (
            <section>
              <div className="text-[12px] font-semibold uppercase text-muted-foreground">
                最近系统活动
              </div>
              <div className="mt-2 space-y-2">
                {latestActivity.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-border bg-background px-2.5 py-2 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-foreground">
                        {item.capabilityId || item.action}
                      </span>
                      <span className="shrink-0 uppercase text-muted-foreground">
                        {item.outcome}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-muted-foreground">
                      {item.target}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {actionError && (
            <div className="rounded-xl border border-breach/30 bg-breach/10 px-3 py-2 text-xs text-breach">
              {actionError}
            </div>
          )}
          {actionMessage && (
            <div className="rounded-xl border border-core/30 bg-core/10 px-3 py-2 text-xs text-core">
              {actionMessage}
            </div>
          )}
        </div>

        <footer className="shrink-0 space-y-2 border-t border-border bg-background/90 px-5 py-4">
          {task.approval?.required && !task.approval.version && (
            <p className="text-[12px] text-warning">{APPROVAL_UNVERIFIABLE}</p>
          )}
          {task.approval?.required && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onRequestApproval(false)}
                disabled={busy || !task.approval.version}
                className="rounded-xl border border-breach/30 bg-card px-3 py-2.5 text-xs font-semibold text-breach transition hover:bg-breach/10 disabled:cursor-wait disabled:opacity-60"
              >
                拒绝操作
              </button>
              <button
                type="button"
                onClick={() => onRequestApproval(true)}
                disabled={busy || !task.approval.version}
                className="rounded-xl bg-warning px-3 py-2.5 text-xs font-semibold text-primary-foreground transition hover:bg-warning disabled:cursor-wait disabled:opacity-60"
              >
                批准操作
              </button>
            </div>
          )}
          {task.executionRecovery?.canStart && (
            <button
              type="button"
              onClick={onRequestResume}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-primary-foreground transition hover:bg-primary disabled:cursor-wait disabled:opacity-60"
            >
              {busy ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <PlayIcon className="size-4" />
              )}
              恢复执行并打开原任务…
            </button>
          )}
          {task.leaseHealth?.canTakeover && (
            <button
              type="button"
              onClick={onRequestTakeover}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-breach/30 bg-card px-3 py-2.5 text-xs font-semibold text-breach transition hover:bg-breach/10 disabled:cursor-wait disabled:opacity-60"
            >
              {busy ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <GitBranchIcon className="size-4" />
              )}
              接管任务租约…
            </button>
          )}
          {task.canRerun && onRequestRerun && (
            <button
              type="button"
              onClick={onRequestRerun}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-semibold text-foreground transition hover:bg-muted disabled:cursor-wait disabled:opacity-60"
            >
              <RotateCcwIcon className="size-4" />
              重新运行
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenWorkspace()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-primary-foreground transition hover:bg-primary/85"
          >
            <MessageSquareTextIcon className="size-4" />
            {task.threadId ? "打开原任务" : "打开工作台"}
          </button>
        </footer>
      </aside>
    </>
  );
}
