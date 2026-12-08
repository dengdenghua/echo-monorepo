import {
  AlertTriangleIcon,
  ListChecksIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
} from "lucide-react";

import { useI18n } from "@/core/i18n/hooks";
import type {
  BatchRecoverySnapshot,
  ParallelBatchCoordinationSummary,
} from "@/core/parallel-agents/api";
import { cn } from "@/lib/utils";
import {
  formatCoordinationAction,
  hasCoordinationSignal,
} from "./parallel-agents-helpers";

export function CoordinationSummaryNotice({
  summary,
}: {
  summary: ParallelBatchCoordinationSummary | undefined;
}) {
  const { t } = useI18n();
  if (!hasCoordinationSignal(summary)) return null;

  const labels = t.parallelAgents;
  const checkpoint = summary.checkpoint?.after_sequence;
  const failedTaskIds = summary.failed_task_ids ?? [];
  const cancelledTaskIds = summary.cancelled_task_ids ?? [];
  const dependencyBlockedTaskIds = summary.dependency_blocked_task_ids ?? [];
  const warningCount =
    (summary.conflict_count ?? 0) +
    (summary.contract_issue_count ?? 0) +
    (summary.contract_warning_count ?? 0);

  return (
    <div className="border-b bg-muted/20 px-4 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1 font-medium text-foreground">
          <ListChecksIcon className="size-3.5 text-muted-foreground" />
          {labels.coordinationSummary}
        </span>
        <span
          className={cn(
            "font-medium",
            summary.ready ? "text-success" : "text-warning",
          )}
        >
          {labels.coordinationAction(
            formatCoordinationAction(summary.recommended_next_action),
          )}
        </span>
        {summary.primary_task_id && (
          <span className="text-muted-foreground font-mono">
            {labels.primaryTask(summary.primary_task_id)}
          </span>
        )}
        {failedTaskIds.length > 0 && (
          <span className="text-destructive">
            {labels.failedTasks(failedTaskIds.length)}
          </span>
        )}
        {cancelledTaskIds.length > 0 && (
          <span className="text-warning">
            {labels.cancelledTasks(cancelledTaskIds.length)}
          </span>
        )}
        {dependencyBlockedTaskIds.length > 0 && (
          <span className="text-warning">
            {labels.dependencyBlocked(dependencyBlockedTaskIds.length)}
          </span>
        )}
        {warningCount > 0 && (
          <span className="inline-flex items-center gap-1 text-warning">
            <AlertTriangleIcon className="size-3" />
            {labels.coordinationWarnings(warningCount)}
          </span>
        )}
        {typeof checkpoint === "number" && (
          <span className="text-muted-foreground font-mono">
            {labels.checkpointSequence(checkpoint)}
          </span>
        )}
      </div>
    </div>
  );
}

export function RecoverySnapshotNotice({
  snapshot,
  onResume,
  resuming = false,
  error,
}: {
  snapshot: BatchRecoverySnapshot | null;
  onResume?: (taskIds: string[]) => void;
  resuming?: boolean;
  error?: string | null;
}) {
  const { t } = useI18n();
  if (!snapshot) return null;

  const labels = t.parallelAgents;
  const rerunnable = snapshot.recovery_hints.rerunnable_task_ids ?? [];
  const failed = snapshot.recovery_hints.failed_task_ids ?? [];
  const blocked = snapshot.recovery_hints.blocked_by_dependency ?? [];
  const afterSequence = snapshot.recovery_hints.checkpoint?.after_sequence;
  const rawOutputsIncluded =
    snapshot.safety.raw_subagent_outputs_included === true ||
    snapshot.safety.event_payloads_included === true ||
    snapshot.safety.owner_id_included === true;
  const durableOnly = snapshot.safety.durable_only === true;

  if (
    !snapshot.resume_available &&
    failed.length === 0 &&
    blocked.length === 0 &&
    !durableOnly
  ) {
    return null;
  }

  return (
    <div className="border-b bg-warning/5 px-4 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1 font-medium text-warning">
          <RotateCcwIcon className="size-3.5" />
          {labels.recoveryReady}
        </span>
        {rerunnable.length > 0 && (
          <span className="text-muted-foreground">
            {labels.rerunnableTasks(rerunnable.length)}
          </span>
        )}
        {failed.length > 0 && (
          <span className="text-destructive">
            {labels.failedTasks(failed.length)}
          </span>
        )}
        {blocked.length > 0 && (
          <span className="text-warning">
            {labels.dependencyBlocked(blocked.length)}
          </span>
        )}
        {typeof afterSequence === "number" && (
          <span className="text-muted-foreground font-mono">
            {labels.checkpointSequence(afterSequence)}
          </span>
        )}
        <span
          className={cn(
            "inline-flex items-center gap-1",
            rawOutputsIncluded ? "text-destructive" : "text-success",
          )}
        >
          <ShieldCheckIcon className="size-3" />
          {rawOutputsIncluded ? labels.recoveryUnsafe : labels.recoverySafe}
        </span>
        {durableOnly && (
          <span className="text-muted-foreground">
            {labels.durableRecovery}
          </span>
        )}
        {snapshot.resume_available && rerunnable.length > 0 && onResume && (
          <button
            type="button"
            disabled={resuming}
            onClick={() => onResume(rerunnable)}
            className="rounded-md border border-warning/30 px-2 py-0.5 text-warning hover:bg-warning/10 disabled:opacity-50"
          >
            {resuming ? labels.recoveryResuming : labels.recoveryResume}
          </button>
        )}
      </div>
      {durableOnly && (
        <p className="text-muted-foreground mt-1 text-xs">
          {labels.durableRecoveryHint}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
