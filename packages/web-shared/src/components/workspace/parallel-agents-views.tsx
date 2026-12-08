import {
  AlertTriangleIcon,
  BotIcon,
  ChevronLeftIcon,
  TimerIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useI18n } from "@/core/i18n/hooks";
import {
  STATUS_BG,
  STATUS_TEXT_COLOR as STATUS_COLORS,
  type BatchResult,
  type TaskResult,
} from "@/core/parallel-agents/api";
import { cn } from "@/lib/utils";
import {
  formatDuration,
  getStatusIcon,
  parallelStatusLabel,
} from "./parallel-agents-helpers";
import { CoordinationSummaryNotice } from "./parallel-agents-notices";

export function AgentCard({
  task,
  index,
  compact,
  onCancel,
  onClick,
}: {
  task: TaskResult;
  index: number;
  compact?: boolean;
  onCancel?: (taskId: string) => void;
  onClick?: () => void;
}) {
  const { t } = useI18n();
  const isTerminal = ["completed", "failed", "cancelled", "timed_out"].includes(
    task.status,
  );

  if (compact) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors transition-shadow hover:shadow-[var(--shadow-xs)]",
          STATUS_BG[task.status] ?? "bg-card",
        )}
      >
        {getStatusIcon(task.status)}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-xs font-medium">
              {task.subagent_name || `Agent-${index}`}
            </span>
            <span className="text-muted-foreground font-mono text-xs">
              #{String(index).padStart(2, "0")}
            </span>
          </div>
          <p className="text-muted-foreground truncate text-xs">
            {task.result?.slice(0, 60) ??
              task.error ??
              task.description?.slice(0, 60) ??
              "Pending..."}
          </p>
        </div>
        {task.duration_seconds !== null && (
          <span className="text-muted-foreground text-xs">
            {formatDuration(task.duration_seconds)}
          </span>
        )}
      </button>
    );
  }

  return (
    <div
      className={cn(
        "rounded-lg border transition-colors",
        STATUS_BG[task.status] ?? "bg-card",
      )}
    >
      <div className="flex items-start gap-3 p-3">
        <div className="relative shrink-0">
          <div
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-lg",
              task.status === "running" ? "bg-info/15" : "bg-muted",
            )}
          >
            <BotIcon className="text-muted-foreground size-5" />
          </div>
          <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-lg bg-foreground text-micro font-bold text-background">
            {String(index).padStart(2, "0")}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">
              {task.subagent_name || `Agent-${index}`}
            </span>
            {getStatusIcon(task.status)}
            <span
              className={cn("text-xs font-medium", STATUS_COLORS[task.status])}
            >
              {parallelStatusLabel(task.status, { ...t.parallelAgents.statusLabels })}
            </span>
            {task.duration_seconds !== null && (
              <span className="text-muted-foreground ml-auto flex items-center gap-0.5 text-xs">
                <TimerIcon className="size-2.5" />
                {formatDuration(task.duration_seconds)}
              </span>
            )}
          </div>

          <p className="text-muted-foreground mt-0.5 font-mono text-xs">
            {task.task_id}
          </p>

          {task.description && (
            <p className="text-muted-foreground mt-1 line-clamp-2 text-xs">
              {task.description}
            </p>
          )}

          {task.result && (
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-foreground/80">
              {task.result.slice(0, 200)}
              {task.result.length > 200 ? "..." : ""}
            </p>
          )}
          {task.error && (
            <p className="mt-1.5 line-clamp-2 text-xs text-destructive">
              {task.error}
            </p>
          )}

          {task.status === "running" && (
            <div className="mt-2 flex items-center gap-[3px]">
              {Array.from({ length: 8 }).map((_, i) => (
                <span
                  key={i}
                  className="size-[5px] rounded-lg bg-info"
                  style={{
                    opacity: 0.25,
                    animation: `dotPulse 1.2s ease-in-out ${i * 0.12}s infinite`,
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {!isTerminal && onCancel && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCancel(task.task_id);
            }}
            className="text-muted-foreground hover:text-destructive shrink-0 rounded p-1 transition-colors"
          >
            <XIcon className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

export function AggregatedResultsView({
  batch,
  onBack,
}: {
  batch: BatchResult;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [showRaw, setShowRaw] = useState(false);

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label={t.common.back}
          className="text-muted-foreground hover:text-foreground"
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <span className="text-sm font-semibold">
          {t.parallelAgents.aggregatedResults}
        </span>
        <span className="text-muted-foreground text-xs">
          {batch.aggregation_strategy}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRaw(!showRaw)}
            className={cn(
              "rounded px-2 py-0.5 text-xs font-medium transition-colors",
              showRaw
                ? "bg-foreground/10 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {showRaw
              ? t.parallelAgents.aggregated
              : t.parallelAgents.rawResults}
          </button>
        </div>
      </div>

      {batch.conflicts.length > 0 && (
        <div className="border-b bg-warning/5 px-4 py-2">
          <div className="flex items-center gap-1.5 text-warning">
            <AlertTriangleIcon className="size-3.5" />
            <span className="text-xs font-medium">
              {t.parallelAgents.conflictsDetected(batch.conflicts.length)}
            </span>
          </div>
          {batch.conflicts.map((c, i) => (
            <p key={i} className="text-muted-foreground mt-1 text-xs">
              {c}
            </p>
          ))}
        </div>
      )}

      <CoordinationSummaryNotice summary={batch.coordination_summary} />

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {showRaw ? (
          <div className="space-y-3">
            {batch.results.map((r, i) => (
              <div key={r.task_id} className="rounded-lg border p-3">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-xs font-semibold">
                    {r.subagent_name || `Agent-${i + 1}`}
                  </span>
                  {getStatusIcon(r.status)}
                  {r.duration_seconds !== null && (
                    <span className="text-muted-foreground text-xs">
                      {formatDuration(r.duration_seconds)}
                    </span>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/80">
                  {r.result || r.error || t.parallelAgents.noOutput}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/80">
            {batch.aggregated_content || t.parallelAgents.noOutput}
          </div>
        )}
      </div>
    </div>
  );
}
