import {
  BanIcon,
  CheckCircle2Icon,
  ClockIcon,
  CpuIcon,
  Loader2Icon,
  PauseCircleIcon,
  XCircleIcon,
} from "lucide-react";

import {
  STATUS_TEXT_COLOR as STATUS_COLORS,
  type BatchRecoverySnapshot,
  type BatchRecoveryTask,
  type BatchResult,
  type ParallelBatchCoordinationSummary,
} from "@/core/parallel-agents/api";
import { cn } from "@/lib/utils";

export type ViewMode = "grid" | "list";

export function getStatusIcon(status: string, className?: string) {
  const cls = cn("size-3.5", STATUS_COLORS[status], className);
  switch (status) {
    case "running":
      return <Loader2Icon className={cn(cls, "animate-spin")} />;
    case "completed":
      return <CheckCircle2Icon className={cls} />;
    case "failed":
      return <XCircleIcon className={cls} />;
    case "cancelled":
      return <BanIcon className={cls} />;
    case "timed_out":
      return <ClockIcon className={cls} />;
    case "pending":
      return <PauseCircleIcon className={cls} />;
    default:
      return <CpuIcon className={cls} />;
  }
}

export function batchStatusDotClass(status: string): string {
  switch (status) {
    case "running":
      return "bg-info";
    case "completed":
      return "bg-success";
    case "failed":
    case "timed_out":
      return "bg-destructive";
    case "cancelled":
      return "bg-warning";
    case "partial":
      return "bg-warning";
    default:
      return "bg-muted-foreground";
  }
}

export function pickFocusBatchId(batches: Record<string, string>): string | null {
  const entries = Object.entries(batches);
  const running = entries.find(([, status]) => status === "running");
  return (running ?? entries[0])?.[0] ?? null;
}

export function recoverySnapshotToBatch(
  snapshot: BatchRecoverySnapshot,
): BatchResult {
  const results = snapshot.tasks.map((task: BatchRecoveryTask) => ({
    task_id: task.task_id,
    batch_id: snapshot.batch_id,
    description: task.description_preview ?? "",
    status: task.status,
    result: null,
    error: task.error ?? null,
    started_at: task.started_at ?? null,
    completed_at: task.completed_at ?? null,
    duration_seconds: task.duration_seconds ?? null,
    subagent_name: task.subagent_name,
    work_contract: task.work_contract ?? null,
  }));
  return {
    batch_id: snapshot.batch_id,
    host_task_id: snapshot.host_task_id ?? null,
    status: snapshot.status,
    total_tasks: snapshot.task_count,
    completed_tasks: snapshot.completed_tasks,
    failed_tasks: snapshot.failed_tasks,
    cancelled_tasks: snapshot.cancelled_tasks,
    created_at: snapshot.created_at,
    completed_at: snapshot.completed_at,
    results,
    aggregated_content: null,
    aggregation_strategy: snapshot.plan?.strategy ?? null,
    conflicts: snapshot.conflicts,
    plan: snapshot.plan ?? null,
    event_log: [],
    completion_receipt: snapshot.completion_receipt,
    file_write_observability: snapshot.file_write_observability,
    coordination_summary: snapshot.coordination_summary,
  };
}

export function parallelStatusLabel(
  status: string,
  labels: Record<string, string>,
) {
  return (
    labels[status] ??
    labels[status.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] ??
    status
  );
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "--";
  if (seconds < 1) return `${(seconds * 1000).toFixed(0)}ms`;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${(seconds / 60).toFixed(1)}m`;
}

export function hasCoordinationSignal(
  summary: ParallelBatchCoordinationSummary | undefined,
): summary is ParallelBatchCoordinationSummary {
  if (!summary) return false;
  return Boolean(
    summary.recommended_next_action ||
      summary.primary_task_id ||
      summary.failed_task_ids?.length ||
      summary.cancelled_task_ids?.length ||
      summary.dependency_blocked_task_ids?.length ||
      summary.conflict_count ||
      summary.contract_issue_count ||
      summary.contract_warning_count,
  );
}

export function formatCoordinationAction(action: string): string {
  if (!action) return "";
  return action
    .replace(/^use_/, "use ")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function ProgressRing({
  completed,
  total,
  failed,
  size = 48,
}: {
  completed: number;
  total: number;
  failed: number;
  size?: number;
}) {
  const radius = (size - 6) / 2;
  const circumference = 2 * Math.PI * radius;
  const successPct = total > 0 ? completed / total : 0;
  const failPct = total > 0 ? failed / total : 0;

  return (
    <svg width={size} height={size} className="shrink-0">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        className="text-muted/30"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - successPct)}
        strokeLinecap="round"
        className="text-success transition-colors duration-slow"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      {failPct > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - failPct)}
          strokeLinecap="round"
          className="text-destructive transition-colors duration-slow"
          transform={`rotate(${-90 + successPct * 360} ${size / 2} ${size / 2})`}
        />
      )}
      <text
        x={size / 2}
        y={size / 2}
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-foreground text-xs font-bold"
      >
        {completed}/{total}
      </text>
    </svg>
  );
}
