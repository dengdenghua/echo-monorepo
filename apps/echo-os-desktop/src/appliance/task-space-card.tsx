import {
  AlertCircleIcon,
  ArrowRightIcon,
  BotIcon,
  CheckCircle2Icon,
  CirclePauseIcon,
  Clock3Icon,
  ClockAlertIcon,
  Loader2Icon,
  PlayIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";

import {
  APPROVAL_EXPIRED,
  isExpiredApproval,
} from "./task-approval-consent";
import { approvalText } from "./task-presentation";
import {
  ACTIVE_TASK_STATUSES,
  FAILED_TASK_STATUSES,
  type EchoTaskProjection,
  type EchoTaskStatus,
} from "@/appliance/task-space";
import { plainSummaryLine } from "@/components/companion/echo-task-sticker";
import { cn } from "@/lib/utils";

export type TaskFilter =
  | "all"
  | "active"
  | "waiting"
  | "paused"
  | "recovery"
  | "completed"
  | "failed";

const STATUS: Record<
  string,
  { label: string; color: string; icon: typeof Clock3Icon }
> = {
  pending: {
    label: "准备中",
    color: "text-muted-foreground",
    icon: Clock3Icon,
  },
  running: { label: "进行中", color: "text-core", icon: Loader2Icon },
  waiting_approval: {
    label: "等待确认",
    color: "text-warning",
    icon: ShieldCheckIcon,
  },
  paused: {
    label: "已暂停",
    color: "text-muted-foreground",
    icon: CirclePauseIcon,
  },
  verifying: { label: "验证中", color: "text-core", icon: Loader2Icon },
  repairing: { label: "修复中", color: "text-warning", icon: Loader2Icon },
  completed: {
    label: "已完成",
    color: "text-core",
    icon: CheckCircle2Icon,
  },
  failed: { label: "失败", color: "text-breach", icon: AlertCircleIcon },
  disconnected: {
    label: "已断开",
    color: "text-breach",
    icon: AlertCircleIcon,
  },
  cancelled: { label: "已取消", color: "text-muted-foreground", icon: XIcon },
};

const UNKNOWN_STATUS = {
  label: "状态未知",
  color: "text-muted-foreground",
  icon: AlertCircleIcon,
} satisfies (typeof STATUS)[string];

export const TASK_FILTERS: Array<{ id: TaskFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "active", label: "进行中" },
  { id: "waiting", label: "待确认" },
  { id: "paused", label: "已暂停" },
  { id: "recovery", label: "待恢复" },
  { id: "completed", label: "已完成" },
  { id: "failed", label: "异常" },
];

// Lease health reaches the panel as runtime identifiers (expired,
// takeover_for_approval …). The owner reads what they mean; an identifier
// the panel does not know is left out rather than shown raw.
export const LEASE_STATE_LABELS: Record<string, string> = {
  ok: "正常",
  expired: "已失效",
  missing_lease: "没有租约",
  terminal: "已结束",
};

export const RECOVERY_ACTION_LABELS: Record<string, string> = {
  takeover: "建议：接管任务",
  takeover_and_resume: "建议：接管后从检查点继续",
  takeover_for_approval: "建议：接管后再处理审批",
  resume_from_checkpoint: "建议：从检查点继续",
  restart: "建议：重新运行",
  resume_paused_task: "建议：继续已暂停的任务",
};

export function statusMeta(status: EchoTaskStatus) {
  return STATUS[status] ?? UNKNOWN_STATUS;
}

const ENGINE_LABELS: Record<string, string> = {
  codex: "Codex",
  echo: "Echo 原生",
  antigravity: "AGY",
  opencode: "OpenCode",
  codebuddy: "CodeBuddy",
  dsh: "DSH",
  acp: "ACP",
};

export function executionEngineLabel(engine: string | null | undefined): string {
  const trimmed = engine?.trim();
  if (!trimmed) return "未记录";
  return ENGINE_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

const CUSTOM_MODEL_REF_RE = /^echo-custom-model:v\d+:/i;
const ENGINE_PREFIX_RE = /^(?:antigravity|codebuddy|dsh|acp|opencode)\//i;

export function formatTaskModelName(
  modelName: string | null | undefined,
): string | null {
  const trimmed = modelName?.trim();
  if (!trimmed) return null;
  if (CUSTOM_MODEL_REF_RE.test(trimmed)) {
    const sep = trimmed.indexOf("::");
    if (sep !== -1) {
      const suffix = trimmed.slice(sep + 2).trim();
      if (suffix) return suffix;
    }
    return "自定义模型";
  }
  return trimmed.replace(ENGINE_PREFIX_RE, "");
}

export function formatTaskSummaryText(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, "")
        .replace(/\[([^\]]+)\]\(file:\/\/\/[^)]+\)/gi, "$1")
        .replace(/file:\/\/\/\S+/gi, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[*_`~]{1,3}/g, "")
        .replace(/\s{2,}/g, " ")
        .trim(),
    )
    .filter(Boolean);
  return lines.join("\n") || plainSummaryLine(raw) || raw.trim();
}

export function matchesTaskFilter(task: EchoTaskProjection, filter: TaskFilter) {
  if (filter === "all") return true;
  if (filter === "active") {
    return ACTIVE_TASK_STATUSES.includes(task.displayStatus || task.status);
  }
  if (filter === "waiting") return task.status === "waiting_approval";
  if (filter === "paused") return task.status === "paused";
  if (filter === "recovery") return Boolean(task.leaseHealth?.recoveryNeeded);
  if (filter === "completed") return task.status === "completed";
  return FAILED_TASK_STATUSES.includes(task.displayStatus || task.status);
}

function relativeTime(value: string | null) {
  if (!value) return "";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "";
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1_000));
  if (seconds < 60) return "刚刚";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

export function TaskCard({
  task,
  selected,
  onSelect,
}: {
  task: EchoTaskProjection;
  selected: boolean;
  onSelect: () => void;
}) {
  const visibleStatus = task.displayStatus || task.status;
  const meta = statusMeta(visibleStatus);
  const StatusIcon = meta.icon;
  const latestCapability = task.capabilityDecisions.at(-1);
  return (
    <button
      type="button"
      aria-label={`查看任务：${task.title}`}
      onClick={onSelect}
      className={cn(
        "w-full rounded-2xl border bg-card/86 p-4 text-left shadow-sm transition hover:border-border hover:shadow-md",
        selected ? "border-core/30 ring-2 ring-core/30" : "border-border",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-core/25 bg-core/15 text-core shadow-sm dark:border-core/30 dark:bg-core/20">
          <BotIcon className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="truncate text-sm font-semibold text-foreground">
              {task.title}
            </h3>
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[12px] font-medium",
                meta.color,
              )}
            >
              <StatusIcon
                className={cn(
                  "size-3.5",
                  ["running", "verifying", "repairing"].includes(
                    visibleStatus,
                  ) && "animate-spin",
                )}
              />
              {meta.label}
            </span>
          </div>
          {task.summary && (
            <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
              {plainSummaryLine(task.summary) || task.summary}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            {[
              task.agentId,
              task.executionEngine
                ? executionEngineLabel(task.executionEngine)
                : null,
              formatTaskModelName(task.modelName),
              task.mode,
              relativeTime(task.updatedAt || task.startedAt),
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
      </div>

      {task.progressPercent !== null && task.status !== "completed" && (
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-[12px] text-muted-foreground">
            <span>任务进度</span>
            <span>{Math.round(task.progressPercent)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-core transition-all"
              style={{ width: `${task.progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {task.approval && (
        <div className="mt-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
          <div className="flex items-center gap-1.5 font-medium">
            <ShieldCheckIcon className="size-3.5" />
            需要管理员确认
          </div>
          <p className="mt-1 text-[12px] text-warning">{approvalText(task)}</p>
        </div>
      )}

      {isExpiredApproval(task) && (
        <div className="mt-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
          <div className="flex items-center gap-1.5 font-medium">
            <ClockAlertIcon className="size-3.5" />
            {APPROVAL_EXPIRED}
          </div>
          <p className="mt-1 text-[12px] text-warning">
            {task.canRerun
              ? "操作没有执行。打开详情可以重新运行。"
              : "操作没有执行，任务正在收尾。"}
          </p>
        </div>
      )}

      {task.leaseHealth?.recoveryNeeded && (
        <div className="mt-3 rounded-xl border border-breach/30 bg-breach/10 px-3 py-2 text-xs text-breach">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertCircleIcon className="size-3.5" />
            上次执行已中断
          </div>
          <p className="mt-1 text-[12px] text-breach">
            {task.leaseHealth.canResume
              ? "存在检查点，可在工作台接管并继续。"
              : "任务租约已失效，请在工作台检查后重新接管。"}
          </p>
        </div>
      )}

      {task.executionRecovery?.canStart && (
        <div className="mt-3 rounded-xl border border-core/30 bg-core/10 px-3 py-2 text-xs text-core">
          <div className="flex items-center gap-1.5 font-medium">
            <PlayIcon className="size-3.5" />
            检查点已验证
          </div>
          <p className="mt-1 text-[12px] text-core">
            可在原线程继续第 {task.executionRecovery.iteration ?? "?"}{" "}
            轮之后的执行。
          </p>
        </div>
      )}

      {latestCapability && (
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-[12px] text-muted-foreground">
          <ShieldCheckIcon className="size-3.5 text-muted-foreground" />
          <span className="font-medium text-muted-foreground">
            {latestCapability.capabilityId || latestCapability.target}
          </span>
          <span>· {latestCapability.outcome.toUpperCase()}</span>
          {latestCapability.risk && <span>· {latestCapability.risk}</span>}
        </div>
      )}
      <div className="mt-3 flex items-center justify-end gap-1 text-[12px] font-medium text-core">
        查看详情
        <ArrowRightIcon className="size-3" />
      </div>
    </button>
  );
}
