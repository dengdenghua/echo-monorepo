import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  ChevronDownIcon,
  RefreshCwIcon,
  RocketIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  approveCandidateShadow,
  getEvolutionCandidates,
  registerCandidateCanary,
  rejectEvolutionCandidate,
  rollbackEvolutionCandidate,
} from "@/core/evolution/api";
import { useI18n } from "@/core/i18n/hooks";
import {
  evolutionWorkbenchCopy,
  type EvolutionCandidateFilter,
} from "@/core/i18n/locales/evolution-workbench";
import { cn } from "@/lib/utils";

import { formatPatchSummary, percent } from "./evolution-formatters";

const candidatesQueryKey = ["evolution", "dual-helix", "candidates"] as const;
const FILTER_ORDER: readonly EvolutionCandidateFilter[] = [
  "all",
  "pending",
  "shadow",
  "deployments",
  "history",
];

function matchesFilter(status: string, filter: EvolutionCandidateFilter): boolean {
  if (filter === "all") return true;
  if (filter === "pending") {
    return status === "proposed" || status === "validated";
  }
  if (filter === "shadow") return status === "shadow";
  if (filter === "deployments") {
    return status === "canary" || status === "promoted";
  }
  return status === "rejected" || status === "rolled_back";
}

export function EvolutionCandidatesView({
  initialFilter = "all",
}: {
  initialFilter?: EvolutionCandidateFilter;
}) {
  const { locale } = useI18n();
  const copy = evolutionWorkbenchCopy(locale);
  const queryClient = useQueryClient();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [filter, setFilter] = useState<EvolutionCandidateFilter>(initialFilter);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const candidates = useQuery({
    queryKey: candidatesQueryKey,
    queryFn: getEvolutionCandidates,
    staleTime: 20_000,
    refetchInterval: 15_000,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: candidatesQueryKey });

  const approveShadow = useMutation({
    mutationFn: (candidateId: string) => approveCandidateShadow(candidateId),
    onSuccess: () => {
      toast.success(copy.toasts.shadowApproved);
      void invalidate();
    },
    onError: (err) => {
      toast.error(
        copy.toasts.actionFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const rejectCandidate = useMutation({
    mutationFn: (candidateId: string) => rejectEvolutionCandidate(candidateId),
    onSuccess: () => {
      toast.success(copy.toasts.candidateRejected);
      void invalidate();
    },
    onError: (err) => {
      toast.error(
        copy.toasts.actionFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const startCanary = useMutation({
    mutationFn: (candidateId: string) => registerCandidateCanary(candidateId),
    onSuccess: () => {
      toast.success(copy.toasts.canaryStarted);
      void invalidate();
    },
    onError: (err) => {
      toast.error(
        copy.toasts.actionFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const rollback = useMutation({
    mutationFn: (candidateId: string) =>
      rollbackEvolutionCandidate(
        candidateId,
        "operator rollback from evolution console",
      ),
    onSuccess: () => {
      toast.success(copy.toasts.candidateRolledBack);
      void invalidate();
    },
    onError: (err) => {
      toast.error(
        copy.toasts.actionFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const rows = useMemo(
    () => candidates.data?.candidates ?? [],
    [candidates.data?.candidates],
  );
  const visibleRows = useMemo(
    () => rows.filter((row) => matchesFilter(row.status, filter)),
    [filter, rows],
  );

  const pendingMutation =
    approveShadow.isPending ||
    rejectCandidate.isPending ||
    startCanary.isPending ||
    rollback.isPending;

  const hasInitialLoadError = Boolean(candidates.error) && !candidates.data;
  const hasRefreshError = Boolean(candidates.error) && Boolean(candidates.data);

  return (
    <section
      className="space-y-4"
      aria-label={copy.candidates.sectionLabel}
      data-testid="evolution-candidates-view"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight">
            {copy.candidates.title}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {copy.candidates.subtitle}
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={candidates.isFetching}
          onClick={() => void candidates.refetch()}
        >
          <RefreshCwIcon
            className={cn(
              "mr-1.5 size-3.5",
              candidates.isFetching && "animate-spin",
            )}
          />
          {copy.overview.refresh}
        </Button>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5" role="tablist">
        {FILTER_ORDER.map((key) => {
          const count = rows.filter((row) => matchesFilter(row.status, key)).length;
          const active = filter === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`evolution-candidates-filter-${key}`}
              onClick={() => setFilter(key)}
              className={cn(
                "h-7 rounded-full px-3 text-xs font-medium transition-colors",
                active
                  ? "bg-foreground text-background"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {copy.candidates.filters[key]} ({count})
            </button>
          );
        })}
      </div>

      {candidates.isLoading ? (
        <div className="rounded-2xl border border-border/60 bg-card py-16 text-center text-xs text-muted-foreground">
          {copy.candidates.loading}
        </div>
      ) : hasInitialLoadError ? (
        <div
          role="alert"
          className="rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-10 text-center"
        >
          <p className="text-sm font-medium text-destructive">
            {initialFilter === "deployments"
              ? copy.candidates.deploymentsErrorTitle
              : copy.candidates.loadErrorTitle}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {copy.candidates.loadErrorBody}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            disabled={candidates.isFetching}
            onClick={() => void candidates.refetch()}
          >
            {copy.candidates.retry}
          </Button>
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed py-14 text-center text-xs text-muted-foreground">
          {rows.length === 0
            ? copy.candidates.emptyAll
            : copy.candidates.emptyFiltered}
        </div>
      ) : (
        <div className="divide-y divide-border/60 rounded-2xl border border-border/70 bg-card">
          {visibleRows.map((row) => {
            const expanded = expandedId === row.candidate_id;
            const patchInfo = formatPatchSummary(row.patch);
            const gateEntries = Object.entries(row.hard_gate_results ?? {});
            const canApproveShadow =
              (row.status === "proposed" || row.status === "validated") &&
              row.runtime_consumer_ready;
            const canReject =
              row.status === "proposed" ||
              row.status === "validated" ||
              row.status === "shadow";
            const canEnterCanary =
              row.status === "shadow" && row.runtime_consumer_ready;
            const canRollback =
              row.status === "canary" || row.status === "promoted";
            const geneTypeLabel =
              copy.candidates.geneTypes[row.gene_type] ??
              row.gene_type.toUpperCase();
            const riskLabel =
              copy.candidates.riskLabels[row.risk_level] ??
              copy.candidates.riskLabel(row.risk_level);

            return (
              <div
                key={row.candidate_id}
                data-testid={`evolution-candidate-${row.candidate_id}`}
                className="p-4"
              >
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          row.status === "promoted"
                            ? "bg-success"
                            : row.status === "rolled_back" ||
                                row.status === "rejected"
                              ? "bg-destructive"
                              : row.status === "canary" || row.status === "shadow"
                                ? "bg-primary"
                                : "bg-muted-foreground/50",
                        )}
                      />
                      <span className="truncate text-sm font-medium">
                        {row.scope}
                      </span>
                      <Badge variant="outline" className="h-5 px-2 text-xs">
                        {geneTypeLabel}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={cn(
                          "h-5 px-2 text-xs",
                          row.risk_level === "high"
                            ? "border-destructive/40 text-destructive"
                            : row.risk_level === "medium"
                              ? "border-warning/40 text-warning"
                              : "border-success/35 text-success",
                        )}
                      >
                        {riskLabel}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="h-5 px-2 text-xs font-normal"
                      >
                        {copy.candidates.statuses[row.status] ?? row.status}
                      </Badge>
                    </div>

                    {patchInfo.preview !== "—" ? (
                      <p className="line-clamp-2 pl-4 text-xs leading-relaxed text-muted-foreground">
                        {patchInfo.preview}
                      </p>
                    ) : null}

                    {row.canary ? (
                      <div className="pl-4 text-xs text-muted-foreground">
                        {copy.candidates.canaryPhases[row.canary.phase] ??
                          row.canary.phase}{" "}
                        ·{" "}
                        {row.canary.sample_count > 0
                          ? copy.candidates.canaryRate(
                              row.canary.sample_count,
                              percent(row.canary.current_rate),
                            )
                          : copy.candidates.waitingLiveTask}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-4 md:pl-0">
                    {!row.runtime_consumer_ready &&
                    (row.status === "proposed" ||
                      row.status === "validated" ||
                      row.status === "shadow") ? (
                      <span className="px-2 text-xs text-muted-foreground">
                        {copy.candidates.awaitingRuntime}
                      </span>
                    ) : null}

                    {canApproveShadow ? (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={pendingMutation}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: copy.candidates.confirms.approveShadowTitle,
                              description:
                                copy.candidates.confirms.approveShadowDescription,
                              confirmLabel: copy.candidates.actions.approveShadow,
                            })
                          ) {
                            approveShadow.mutate(row.candidate_id);
                          }
                        }}
                      >
                        <CheckIcon className="mr-1 size-3.5" />
                        {copy.candidates.actions.approveShadow}
                      </Button>
                    ) : null}

                    {canEnterCanary ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-7 px-2.5 text-xs"
                        disabled={pendingMutation}
                        onClick={() => startCanary.mutate(row.candidate_id)}
                      >
                        <RocketIcon className="mr-1 size-3.5" />
                        {copy.candidates.actions.enterCanary}
                      </Button>
                    ) : null}

                    {canReject ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                        disabled={pendingMutation}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: copy.candidates.confirms.rejectTitle,
                              description:
                                copy.candidates.confirms.rejectDescription,
                              confirmLabel: copy.candidates.actions.reject,
                            })
                          ) {
                            rejectCandidate.mutate(row.candidate_id);
                          }
                        }}
                      >
                        <XIcon className="mr-1 size-3.5" />
                        {copy.candidates.actions.reject}
                      </Button>
                    ) : null}

                    {canRollback ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        disabled={pendingMutation}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: copy.candidates.confirms.rollbackTitle,
                              description:
                                copy.candidates.confirms.rollbackDescription,
                              confirmLabel: copy.candidates.actions.rollback,
                            })
                          ) {
                            rollback.mutate(row.candidate_id);
                          }
                        }}
                      >
                        <RotateCcwIcon className="mr-1 size-3.5" />
                        {copy.candidates.actions.rollback}
                      </Button>
                    ) : null}

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-muted-foreground"
                      onClick={() =>
                        setExpandedId(expanded ? null : row.candidate_id)
                      }
                    >
                      <ChevronDownIcon
                        className={cn(
                          "mr-1 size-3.5 transition-transform",
                          expanded && "rotate-180",
                        )}
                      />
                      {expanded
                        ? copy.candidates.hideDetails
                        : copy.candidates.showDetails}
                    </Button>
                  </div>
                </div>

                {expanded ? (
                  <div className="mt-3 space-y-2.5 rounded-xl border border-border/60 bg-muted/20 p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                      <span className="font-mono">{row.candidate_id}</span>
                      <span>
                        · {copy.candidates.proposerLabel}: {row.proposer}
                      </span>
                      <span>
                        ·{" "}
                        {row.hard_gate_passed
                          ? copy.candidates.gatePassed
                          : copy.candidates.gateIncomplete}
                      </span>
                    </div>
                    <div>
                      <div className="font-medium text-foreground">
                        {copy.candidates.patchLabel} ({patchInfo.op})
                      </div>
                      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-background/80 p-2.5 font-mono text-xs text-muted-foreground">
                        {patchInfo.preview}
                      </pre>
                    </div>
                    {gateEntries.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-muted-foreground">
                          {copy.candidates.gatesLabel}:
                        </span>
                        {gateEntries.map(([name, ok]) => (
                          <Badge
                            key={name}
                            variant="outline"
                            className={cn(
                              "h-5 px-1.5 font-mono text-micro",
                              ok
                                ? "border-success/40 text-success"
                                : "border-destructive/40 text-destructive",
                            )}
                          >
                            {name}: {ok ? "PASS" : "FAIL"}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                    {row.source_failures?.length ? (
                      <div>
                        <span className="font-medium text-muted-foreground">
                          {copy.candidates.failuresLabel}:{" "}
                        </span>
                        <span className="text-muted-foreground">
                          {row.source_failures.join(" · ")}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {hasRefreshError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          <span>{copy.candidates.refreshError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={candidates.isFetching}
            onClick={() => void candidates.refetch()}
          >
            {copy.candidates.retry}
          </Button>
        </div>
      ) : null}

      {confirmDialog}
    </section>
  );
}
