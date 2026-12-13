/**
 * Parallel Agents Panel
 *
 * Visualizes up to 100 concurrent SubAgent executions:
 * - Grid/list view of all running agents
 * - Each agent card shows: task description, status, progress, model
 * - Real-time progress via SSE
 * - Cancel individual or all agents
 * - Results aggregation view
 * - Simple dependency DAG visualization
 */

import {
  ActivityIcon,
  GridIcon,
  LayoutListIcon,
  MaximizeIcon,
  MinimizeIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
  ZapIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useI18n } from "@/core/i18n/hooks";
import {
  cancelAll as apiCancelAll,
  cancelTask as apiCancelTask,
  fetchBatch as apiFetchBatch,
  fetchBatchRecoverySnapshot as apiFetchBatchRecoverySnapshot,
  fetchOrchestratorStatus as apiFetchOrchestratorStatus,
  fetchParallelRecoverySnapshots as apiFetchParallelRecoverySnapshots,
  resumeParallelBatch as apiResumeParallelBatch,
  type BatchRecoverySnapshot,
  type BatchResult,
  type OrchestratorStatus,
} from "@/core/parallel-agents/api";
import { cn } from "@/lib/utils";
import {
  ProgressRing,
  batchStatusDotClass,
  pickFocusBatchId,
  recoverySnapshotToBatch,
  type ViewMode,
} from "./parallel-agents-helpers";
import {
  CoordinationSummaryNotice,
  RecoverySnapshotNotice,
} from "./parallel-agents-notices";
import { AgentCard, AggregatedResultsView } from "./parallel-agents-views";

export function ParallelAgentsPanel({ className }: { className?: string }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<OrchestratorStatus | null>(null);
  const [activeBatch, setActiveBatch] = useState<BatchResult | null>(null);
  const [recoverySnapshot, setRecoverySnapshot] =
    useState<BatchRecoverySnapshot | null>(null);
  const [durableRecoverySnapshots, setDurableRecoverySnapshots] = useState<
    BatchRecoverySnapshot[]
  >([]);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [collapsed, setCollapsed] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("");
  const pollRef = useRef<ReturnType<typeof setInterval>>(undefined);
  const batchRequestGenerationRef = useRef(0);

  const fetchStatus = useCallback(async () => {
    const data = await apiFetchOrchestratorStatus();
    if (data) setStatus(data);
  }, []);

  const fetchDurableRecoverySnapshots = useCallback(async () => {
    const data = await apiFetchParallelRecoverySnapshots();
    if (data) setDurableRecoverySnapshots(data.snapshots);
  }, []);

  const durableSnapshotById = useMemo(
    () =>
      new Map(
        durableRecoverySnapshots.map((snapshot) => [
          snapshot.batch_id,
          snapshot,
        ]),
      ),
    [durableRecoverySnapshots],
  );

  const fetchBatch = useCallback(
    async (batchId: string) => {
      const requestGeneration = ++batchRequestGenerationRef.current;
      const data = await apiFetchBatch(batchId);
      if (requestGeneration !== batchRequestGenerationRef.current) return;
      if (!data) {
        const snapshot =
          (await apiFetchBatchRecoverySnapshot(batchId)) ??
          durableSnapshotById.get(batchId) ??
          null;
        if (requestGeneration !== batchRequestGenerationRef.current) return;
        if (!snapshot) return;
        setActiveBatch(recoverySnapshotToBatch(snapshot));
        setRecoverySnapshot(snapshot);
        setShowResults(false);
        return;
      }
      setActiveBatch(data);
      if (data.status === "running") {
        setRecoverySnapshot(null);
        return;
      }
      const snapshot = await apiFetchBatchRecoverySnapshot(batchId);
      if (requestGeneration !== batchRequestGenerationRef.current) return;
      setRecoverySnapshot(snapshot);
    },
    [durableSnapshotById],
  );

  useEffect(() => {
    void fetchStatus();
    void fetchDurableRecoverySnapshots();
    pollRef.current = setInterval(() => {
      void fetchStatus();
      void fetchDurableRecoverySnapshots();
    }, 3000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [fetchDurableRecoverySnapshots, fetchStatus]);

  // Auto-fetch the first running batch, or keep the latest terminal batch
  // visible so failed/cancelled evidence is not hidden behind an empty state.
  useEffect(() => {
    const nextBatchId = pickFocusBatchId(status?.batches ?? {});
    if (!nextBatchId) {
      const snapshot = durableRecoverySnapshots[0];
      if (
        snapshot &&
        (snapshot.batch_id !== activeBatch?.batch_id ||
          snapshot.status !== activeBatch?.status ||
          snapshot.completed_tasks !== activeBatch?.completed_tasks ||
          snapshot.failed_tasks !== activeBatch?.failed_tasks ||
          snapshot.cancelled_tasks !== activeBatch?.cancelled_tasks ||
          snapshot.task_count !== activeBatch?.total_tasks)
      ) {
        batchRequestGenerationRef.current += 1;
        setActiveBatch(recoverySnapshotToBatch(snapshot));
        setRecoverySnapshot(snapshot);
        setShowResults(false);
      }
      return;
    }
    const nextBatchStatus = status?.batches[nextBatchId];
    if (
      nextBatchStatus === "running" ||
      nextBatchId !== activeBatch?.batch_id ||
      nextBatchStatus !== activeBatch?.status
    ) {
      void fetchBatch(nextBatchId);
    }
  }, [
    activeBatch?.batch_id,
    activeBatch?.status,
    activeBatch?.cancelled_tasks,
    activeBatch?.completed_tasks,
    activeBatch?.failed_tasks,
    activeBatch?.total_tasks,
    durableRecoverySnapshots,
    status,
    fetchBatch,
  ]);

  const cancelTask = useCallback(
    async (taskId: string, batchId: string) => {
      await apiCancelTask(taskId, batchId);
      void fetchStatus();
    },
    [fetchStatus],
  );

  const cancelAll = useCallback(async () => {
    await apiCancelAll();
    void fetchStatus();
  }, [fetchStatus]);

  const resumeRecovery = useCallback(
    async (taskIds: string[]) => {
      if (!recoverySnapshot || recoveryBusy || taskIds.length === 0) return;
      setRecoveryBusy(true);
      setRecoveryError(null);
      const response = await apiResumeParallelBatch(
        recoverySnapshot.batch_id,
        taskIds,
      );
      if (!response) {
        setRecoveryError(t.parallelAgents.recoveryResumeFailed);
        setRecoveryBusy(false);
        return;
      }
      batchRequestGenerationRef.current += 1;
      setActiveBatch(response.batch);
      setRecoverySnapshot(null);
      setShowResults(false);
      setRecoveryBusy(false);
      void fetchStatus();
      void fetchDurableRecoverySnapshots();
    },
    [
      fetchDurableRecoverySnapshots,
      fetchStatus,
      recoveryBusy,
      recoverySnapshot,
      t.parallelAgents.recoveryResumeFailed,
    ],
  );

  const totalActive =
    (status?.active_count ?? 0) + (status?.pending_count ?? 0);
  const hasActiveWork =
    totalActive > 0 ||
    Boolean(
      activeBatch?.results.some(
        (task) => task.status === "running" || task.status === "pending",
      ),
    );
  const isActive = hasActiveWork || Boolean(activeBatch);
  const visibleBatches = useMemo(() => {
    const batches = new Map(Object.entries(status?.batches ?? {}));
    for (const snapshot of durableRecoverySnapshots) {
      if (!batches.has(snapshot.batch_id)) {
        batches.set(snapshot.batch_id, snapshot.status);
      }
    }
    return Array.from(batches.entries());
  }, [durableRecoverySnapshots, status?.batches]);
  const batchCount = visibleBatches.length;

  const filteredResults = useMemo(() => {
    if (!activeBatch) return [];
    if (!filter) return activeBatch.results;
    const lower = filter.toLowerCase();
    return activeBatch.results.filter(
      (r) =>
        r.subagent_name.toLowerCase().includes(lower) ||
        r.task_id.toLowerCase().includes(lower) ||
        r.status.toLowerCase().includes(lower),
    );
  }, [activeBatch, filter]);

  return (
    <div className={cn("flex flex-col", className)}>
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ZapIcon className="size-4 text-warning" />
          {t.parallelAgents.title}
        </div>
        <div className="flex items-center gap-2">
          {totalActive > 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-info/10 px-2 py-0.5 text-xs font-medium text-info">
              <span className="size-1.5 animate-pulse rounded-lg bg-info" />
              {totalActive} {t.parallelAgents.active}
            </span>
          )}
          {status && (
            <span className="text-muted-foreground text-xs">
              {t.parallelAgents.max}: {status.max_concurrency}
            </span>
          )}
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground transition-colors"
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? (
              <MaximizeIcon className="size-3.5" />
            ) : (
              <MinimizeIcon className="size-3.5" />
            )}
          </button>
        </div>
      </div>

      {collapsed ? (
        <div className="text-muted-foreground px-4 py-3 text-center text-xs">
          {hasActiveWork
            ? t.parallelAgents.agentsRunning(totalActive)
            : t.parallelAgents.noActiveTasks}
        </div>
      ) : showResults && activeBatch ? (
        <AggregatedResultsView
          batch={activeBatch}
          onBack={() => setShowResults(false)}
        />
      ) : !isActive && !activeBatch ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-12">
          <div className="rounded-lg bg-muted/40 p-4">
            <ZapIcon className="text-muted-foreground size-8" />
          </div>
          <p className="text-muted-foreground text-sm font-medium">
            {t.parallelAgents.noParallelTasks}
          </p>
          <p className="text-muted-foreground text-center text-xs leading-relaxed">
            {t.parallelAgents.noParallelTasksHint}
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col">
          <div className="flex items-center gap-3 border-b px-4 py-2">
            {activeBatch && (
              <ProgressRing
                completed={activeBatch.completed_tasks}
                total={activeBatch.total_tasks}
                failed={activeBatch.failed_tasks + activeBatch.cancelled_tasks}
                size={36}
              />
            )}
            <div className="min-w-0 flex-1">
              {status && (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                  <span className="text-success">
                    {status.completed_count} {t.parallelAgents.completed}
                  </span>
                  {status.failed_count > 0 && (
                    <span className="text-destructive">
                      {status.failed_count} {t.parallelAgents.failed}
                    </span>
                  )}
                  {status.cancelled_count > 0 && (
                    <span className="text-warning">
                      {status.cancelled_count} {t.parallelAgents.cancelled}
                    </span>
                  )}
                  <span className="text-muted-foreground">
                    {batchCount} batch(es)
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setViewMode(viewMode === "grid" ? "list" : "grid")
                }
                className="text-muted-foreground hover:text-foreground rounded p-1"
              >
                {viewMode === "grid" ? (
                  <LayoutListIcon className="size-3.5" />
                ) : (
                  <GridIcon className="size-3.5" />
                )}
              </button>

              {activeBatch &&
                activeBatch.status !== "running" &&
                activeBatch.aggregated_content && (
                  <button
                    type="button"
                    onClick={() => setShowResults(true)}
                    className="text-muted-foreground hover:text-foreground rounded p-1"
                  >
                    <ActivityIcon className="size-3.5" />
                  </button>
                )}

              <button
                type="button"
                onClick={() => {
                  void fetchStatus();
                  void fetchDurableRecoverySnapshots();
                  if (activeBatch) void fetchBatch(activeBatch.batch_id);
                }}
                className="text-muted-foreground hover:text-foreground rounded p-1"
              >
                <RefreshCwIcon className="size-3.5" />
              </button>

              {totalActive > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void cancelAll();
                  }}
                  className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <SquareIcon className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          <RecoverySnapshotNotice
            snapshot={recoverySnapshot}
            onResume={(taskIds) => {
              void resumeRecovery(taskIds);
            }}
            resuming={recoveryBusy}
            error={recoveryError}
          />
          <CoordinationSummaryNotice
            summary={
              recoverySnapshot?.coordination_summary ??
              activeBatch?.coordination_summary
            }
          />

          {activeBatch && activeBatch.results.length > 5 && (
            <div className="border-b px-4 py-1.5">
              <div className="flex items-center gap-1.5 rounded-lg bg-muted/50 px-2 py-1">
                <SearchIcon className="text-muted-foreground size-3" />
                <input
                  type="text"
                  placeholder={t.parallelAgents.filterAgents}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  className="flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>
          )}

          <div
            className={cn(
              "flex-1 overflow-y-auto p-3",
              viewMode === "grid"
                ? "grid auto-rows-min grid-cols-1 gap-2 sm:grid-cols-2"
                : "space-y-1.5",
            )}
          >
            {filteredResults.map((task, idx) => (
              <AgentCard
                key={`${task.batch_id}:${task.task_id}`}
                task={task}
                index={idx + 1}
                compact={viewMode === "list"}
                onCancel={
                  task.status === "running" || task.status === "pending"
                    ? (taskId) => {
                        void cancelTask(taskId, task.batch_id);
                      }
                    : undefined
                }
                onClick={() => {
                  /* could open detail view */
                }}
              />
            ))}
            {filteredResults.length === 0 && activeBatch && (
              <div className="text-muted-foreground col-span-2 py-8 text-center text-xs">
                {filter
                  ? t.parallelAgents.noMatchingAgents
                  : t.parallelAgents.waitingForAgents}
              </div>
            )}
          </div>

          {batchCount > 1 && status && (
            <div className="flex items-center gap-1.5 border-t px-3 py-2">
              <span className="text-muted-foreground text-xs">
                {t.parallelAgents.batches}
              </span>
              {visibleBatches.map(([bid, bstatus]) => (
                <button
                  key={bid}
                  type="button"
                  onClick={() => {
                    void fetchBatch(bid);
                  }}
                  className={cn(
                    "rounded-lg px-2 py-0.5 text-xs font-medium transition-colors",
                    activeBatch?.batch_id === bid
                      ? "bg-foreground/10 text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {bid.slice(0, 6)}
                  <span
                    className={cn(
                      "ml-1 inline-block size-1.5 rounded-lg",
                      batchStatusDotClass(bstatus),
                    )}
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <style>{`
        @keyframes dotPulse {
          0%, 100% { opacity: 0.25; }
          50% { opacity: 1; }
        }
      `}</style>
    </div>
  );
}

export default ParallelAgentsPanel;
