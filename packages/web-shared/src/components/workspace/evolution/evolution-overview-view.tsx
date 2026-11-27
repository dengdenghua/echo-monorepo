import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightIcon,
  BrainCircuitIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAgents } from "@/core/agents/hooks";
import {
  coderUpstreamUpdateQueryKey,
  getCoderUpstreamUpdate,
} from "@/core/coder/api";
import {
  getAgentBenchmarkReport,
  getCodexGapReport,
  getDrift,
  getDualHelixShadowStatus,
  getEvolutionCandidates,
  getFitness,
  getGeneLockSummary,
  runDeepEvolve,
  runDeepReflect,
  type DeepEvolveResponse,
  type DeepReflectResponse,
} from "@/core/evolution/api";
import { useEvolutionStory, useLedger } from "@/core/evolution/hooks";
import { useI18n } from "@/core/i18n/hooks";
import { evolutionWorkbenchCopy } from "@/core/i18n/locales/evolution-workbench";
import {
  forgetMemory,
  forgetRule,
  getEvolutionStatus,
  kickReflection,
} from "@/core/observability/api";
import { cn } from "@/lib/utils";

import { EvolutionDiagnosticsDrawer } from "./evolution-diagnostics-drawer";

const helixQueryKey = ["evolution", "dual-helix"] as const;
const statusQueryKey = ["evolution", "status"] as const;

export function EvolutionOverviewView() {
  const { locale } = useI18n();
  const copy = evolutionWorkbenchCopy(locale);
  const queryClient = useQueryClient();
  const [, setSearchParams] = useSearchParams();
  const { confirm, confirmDialog } = useConfirmDialog();
  const { agents } = useAgents();

  const [selectedAgent, setSelectedAgent] = useState("general");
  const [lastReflect, setLastReflect] = useState<DeepReflectResponse | null>(
    null,
  );
  const [lastEvolve, setLastEvolve] = useState<DeepEvolveResponse | null>(null);

  const evoStatus = useQuery({
    queryKey: statusQueryKey,
    queryFn: ({ signal }) => getEvolutionStatus(signal),
    staleTime: 15_000,
    retry: false,
  });
  const story = useEvolutionStory();
  const candidates = useQuery({
    queryKey: [...helixQueryKey, "candidates"],
    queryFn: getEvolutionCandidates,
    staleTime: 30_000,
  });
  const shadow = useQuery({
    queryKey: [...helixQueryKey, "shadow"],
    queryFn: getDualHelixShadowStatus,
    staleTime: 15_000,
  });
  const geneLock = useQuery({
    queryKey: ["evolution", "gene-locks", "status"],
    queryFn: getGeneLockSummary,
    staleTime: 30_000,
    retry: false,
  });
  const ledger = useLedger({ limit: 6 });

  const fitness = useQuery({
    queryKey: [...helixQueryKey, "fitness", selectedAgent],
    queryFn: () => getFitness(selectedAgent),
    staleTime: 30_000,
    retry: false,
  });
  const drift = useQuery({
    queryKey: [...helixQueryKey, "drift", selectedAgent],
    queryFn: () => getDrift(selectedAgent),
    staleTime: 30_000,
    retry: false,
  });

  const gap = useQuery({
    queryKey: [...helixQueryKey, "gap"],
    queryFn: getCodexGapReport,
    staleTime: 60_000,
  });
  const benchmark = useQuery({
    queryKey: [...helixQueryKey, "benchmark"],
    queryFn: getAgentBenchmarkReport,
    staleTime: 60_000,
  });
  const upstream = useQuery({
    queryKey: coderUpstreamUpdateQueryKey,
    queryFn: ({ signal }) => getCoderUpstreamUpdate(signal),
    staleTime: 60_000,
  });

  const agentOptions = useMemo(() => {
    const seen = new Set<string>(["general"]);
    const rows = [{ id: "general", label: copy.overview.defaultAgentLabel }];
    for (const agent of agents) {
      const id = agent.name.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rows.push({
        id,
        label: agent.display_name?.trim() || id,
      });
    }
    return rows;
  }, [agents, copy.overview.defaultAgentLabel]);

  const reflectMutation = useMutation({
    mutationFn: async (agentId: string) => {
      const [deepRes] = await Promise.allSettled([
        runDeepReflect({ agent_id: agentId }),
        kickReflection(),
      ]);
      if (deepRes.status === "rejected") {
        throw deepRes.reason;
      }
      if (!deepRes.value.ok && deepRes.value.error) {
        throw new Error(deepRes.value.error);
      }
      return deepRes.value;
    },
    onSuccess: (res) => {
      setLastReflect(res);
      toast.success(copy.toasts.reflectCompleted);
      void queryClient.invalidateQueries({ queryKey: statusQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["evolution", "overview"] });
    },
    onError: (err) => {
      toast.error(
        copy.toasts.reflectFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const evolveMutation = useMutation({
    mutationFn: async ({
      agentId,
      dryRun,
    }: {
      agentId: string;
      dryRun: boolean;
    }) => {
      const res = await runDeepEvolve({ agent_id: agentId, dry_run: dryRun });
      if (!res.ok && res.error) {
        throw new Error(res.reason || res.error);
      }
      return res;
    },
    onSuccess: (res) => {
      setLastEvolve(res);
      const count = res.candidates?.length ?? 0;
      toast.success(
        res.dry_run
          ? copy.toasts.evolvePreviewReady
          : copy.toasts.evolveCandidateCreated(count),
      );
      void queryClient.invalidateQueries({
        queryKey: [...helixQueryKey, "candidates"],
      });
    },
    onError: (err) => {
      toast.error(
        copy.toasts.evolveFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const forgetRuleMutation = useMutation({
    mutationFn: (index: number) => forgetRule(index),
    onSuccess: () => {
      toast.success(copy.toasts.ruleForgotten);
      void queryClient.invalidateQueries({ queryKey: statusQueryKey });
    },
    onError: (err) => {
      toast.error(
        copy.toasts.actionFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const forgetMemoryMutation = useMutation({
    mutationFn: (index: number) => forgetMemory(index),
    onSuccess: () => {
      toast.success(copy.toasts.memoryForgotten);
      void queryClient.invalidateQueries({ queryKey: statusQueryKey });
    },
    onError: (err) => {
      toast.error(
        copy.toasts.actionFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const refreshing =
    evoStatus.isFetching ||
    candidates.isFetching ||
    shadow.isFetching ||
    ledger.isFetching ||
    fitness.isFetching ||
    drift.isFetching;

  const refreshAll = () => {
    void Promise.all([
      evoStatus.refetch(),
      story.refetch(),
      candidates.refetch(),
      shadow.refetch(),
      geneLock.refetch(),
      ledger.refetch(),
      fitness.refetch(),
      drift.refetch(),
      gap.refetch(),
      benchmark.refetch(),
      upstream.refetch(),
    ]);
  };

  const goToCandidates = () => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("section", "candidates");
        next.delete("detail");
        return next;
      },
      { replace: true },
    );
  };

  const fitnessData = fitness.data?.ok ? fitness.data : null;
  const hasRealScores = Boolean(
    fitnessData?.l1 &&
      (fitnessData.l1.avg_rounds > 0 ||
        fitnessData.l1.success_rate > 0 ||
        fitnessData.l1.score !== 0.5 ||
        Boolean(fitnessData.l2?.dominant_failure)),
  );
  const driftData = drift.data?.ok ? drift.data : null;
  const penaltyPct = Math.round((fitnessData?.governance?.penalty ?? 0) * 100);

  const rulesLines = evoStatus.data?.rules_lines ?? [];
  const memoriesLines = evoStatus.data?.memories_lines ?? [];
  const rulesCount = evoStatus.data?.rules_count ?? rulesLines.length;
  const memoriesCount = evoStatus.data?.memories_count ?? memoriesLines.length;
  const learnedTotal = rulesCount + memoriesCount;
  const trajCount = evoStatus.data?.trajectories?.total ?? 0;

  const pendingCount =
    (candidates.data?.by_status?.proposed ?? 0) +
    (candidates.data?.by_status?.validated ?? 0) +
    (candidates.data?.by_status?.shadow ?? 0);
  const activeCount =
    (candidates.data?.by_status?.canary ?? 0) +
    (candidates.data?.by_status?.promoted ?? 0);

  const partialError =
    Boolean(candidates.error || shadow.error || ledger.error) &&
    (!candidates.data || !shadow.data || !ledger.data);

  const panicActive = Boolean(geneLock.data?.panic?.active);
  const scoredPct = fitnessData ? Math.round(fitnessData.combined * 100) : 0;
  const statusPillLabel = panicActive
    ? copy.overview.statusPill.paused
    : driftData?.has_drift
      ? copy.overview.statusPill.drift
      : hasRealScores && fitnessData
        ? copy.overview.statusPill.scored(
            scoredPct,
            copy.overview.healthStrip.verdictLabels[fitnessData.verdict] ??
              fitnessData.verdict,
          )
        : copy.overview.statusPill.steady;
  const statusPillTone = panicActive
    ? "border-destructive/35 bg-destructive/10 text-destructive"
    : driftData?.has_drift
      ? "border-warning/35 bg-warning/10 text-warning"
      : hasRealScores && fitnessData?.verdict === "critical"
        ? "border-destructive/35 bg-destructive/10 text-destructive"
        : hasRealScores &&
            fitnessData &&
            fitnessData.verdict !== "healthy"
          ? "border-warning/35 bg-warning/10 text-warning"
          : "border-success/35 bg-success/10 text-success";

  const observations = story.data?.observations ?? [];
  const ledgerRecords = ledger.data?.records ?? [];

  return (
    <section
      className="space-y-4"
      aria-label={copy.overview.sectionLabel}
      data-testid="evolution-overview-view"
    >
      {/* Hero + 3-Step Visual Growth Flow */}
      <div className="rounded-2xl border border-border/70 bg-card p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight">
                {copy.overview.heroTitle}
              </h2>
              <Badge
                variant="outline"
                data-testid="evolution-agent-health-strip"
                className={cn("h-5 rounded-full px-2 text-xs", statusPillTone)}
              >
                {statusPillLabel}
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {learnedTotal > 0
                ? copy.overview.heroSubtitleActive(learnedTotal)
                : copy.overview.heroSubtitleEmpty}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Select value={selectedAgent} onValueChange={setSelectedAgent}>
              <SelectTrigger
                size="sm"
                aria-label={copy.overview.agentLabel}
                className="h-8 min-w-28 bg-background text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {agentOptions.map((option) => (
                  <SelectItem
                    key={option.id}
                    value={option.id}
                    className="text-xs"
                  >
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              type="button"
              size="sm"
              disabled={reflectMutation.isPending}
              onClick={() => reflectMutation.mutate(selectedAgent)}
            >
              <SparklesIcon className="mr-1.5 size-3.5" />
              {reflectMutation.isPending
                ? copy.overview.reflecting
                : copy.overview.runReflect}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={copy.overview.moreActions}
                >
                  <MoreHorizontalIcon className="mr-1 size-3.5" />
                  <span>{copy.overview.moreActions}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem
                  disabled={evolveMutation.isPending}
                  onSelect={() =>
                    evolveMutation.mutate({
                      agentId: selectedAgent,
                      dryRun: false,
                    })
                  }
                >
                  <GitBranchIcon className="size-3.5" />
                  <span>
                    {evolveMutation.isPending && !evolveMutation.variables?.dryRun
                      ? copy.overview.proposing
                      : copy.overview.runPropose}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={evolveMutation.isPending}
                  onSelect={() =>
                    evolveMutation.mutate({
                      agentId: selectedAgent,
                      dryRun: true,
                    })
                  }
                >
                  <FlaskConicalIcon className="size-3.5" />
                  <span>
                    {evolveMutation.isPending && evolveMutation.variables?.dryRun
                      ? copy.overview.previewing
                      : copy.overview.runDryPreview}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={refreshing} onSelect={refreshAll}>
                  <RefreshCwIcon
                    className={cn("size-3.5", refreshing && "animate-spin")}
                  />
                  <span>{copy.overview.refresh}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Visual 3-Step Pipeline */}
        <div className="mt-5 grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-border/60 bg-muted/25 p-3.5">
            <div className="flex items-center gap-2">
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary">
                1
              </span>
              <span className="text-xs font-medium text-foreground">
                {copy.overview.steps.observeTitle}
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-semibold tracking-tight">
                {story.data ? story.data.observed_task_count : "—"}
              </span>
              <span className="text-xs text-muted-foreground">
                {copy.overview.steps.observeUnit}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {copy.overview.steps.observeHint}
            </p>
          </div>

          <div className="rounded-xl border border-border/60 bg-muted/25 p-3.5">
            <div className="flex items-center gap-2">
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary">
                2
              </span>
              <span className="text-xs font-medium text-foreground">
                {copy.overview.steps.learnTitle}
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-semibold tracking-tight">
                {evoStatus.data ? learnedTotal : "—"}
              </span>
              <span className="text-xs text-muted-foreground">
                {copy.overview.steps.learnUnit}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {evoStatus.data
                ? copy.overview.steps.learnHint(rulesCount, memoriesCount)
                : "—"}
            </p>
          </div>

          <button
            type="button"
            onClick={goToCandidates}
            className={cn(
              "group rounded-xl border p-3.5 text-left transition-colors",
              pendingCount > 0
                ? "border-primary/40 bg-primary/5 hover:border-primary/60 hover:bg-primary/10"
                : "border-border/60 bg-muted/25 hover:border-foreground/25 hover:bg-muted/40",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary">
                  3
                </span>
                <span className="text-xs font-medium text-foreground">
                  {copy.overview.steps.applyTitle}
                </span>
              </div>
              {activeCount > 0 ? (
                <Badge
                  variant="outline"
                  className="h-5 border-success/35 bg-success/10 px-1.5 text-xs text-success"
                >
                  {copy.overview.steps.applyActiveBadge(activeCount)}
                </Badge>
              ) : null}
            </div>
            <div className="mt-2.5 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-semibold tracking-tight">
                {candidates.data ? pendingCount : "—"}
              </span>
              <span className="text-xs text-muted-foreground">
                {copy.overview.steps.applyUnit}
              </span>
            </div>
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
              <span>
                {pendingCount > 0
                  ? copy.overview.steps.applyHintPending
                  : copy.overview.steps.applyHintEmpty}
              </span>
            </p>
          </button>
        </div>

        {/* Action Results (shown only after manual trigger) */}
        {lastReflect?.verdict ? (
          <div
            data-testid="evolution-reflect-result"
            className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-border/70 bg-background/85 px-3.5 py-2.5 text-xs"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                <span>{copy.overview.reflectResultTitle}</span>
                <Badge
                  variant="outline"
                  className="h-5 px-1.5 font-mono text-xs"
                >
                  {typeof lastReflect.verdict.overall_score === "number"
                    ? copy.overview.reflectScore(lastReflect.verdict.overall_score)
                    : copy.overview.reflectNoScore}
                </Badge>
                {lastReflect.verdict.action ? (
                  <span className="text-muted-foreground">
                    · {copy.overview.reflectAction(lastReflect.verdict.action)}
                  </span>
                ) : null}
              </div>
              {lastReflect.verdict.action_detail ? (
                <p className="mt-1 text-muted-foreground">
                  {lastReflect.verdict.action_detail}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={copy.overview.dismiss}
              onClick={() => setLastReflect(null)}
              className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        ) : null}

        {lastEvolve ? (
          <div
            data-testid="evolution-evolve-result"
            className="mt-2.5 flex items-start justify-between gap-3 rounded-xl border border-border/70 bg-background/85 px-3.5 py-2.5 text-xs"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                <span>{copy.overview.evolveResultTitle}</span>
                <Badge variant="outline" className="h-5 px-1.5 text-xs">
                  {lastEvolve.dry_run
                    ? copy.overview.evolveDryRunTag
                    : copy.overview.evolveRegisteredTag}
                </Badge>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
                <span>
                  {copy.overview.evolveRoundsSummary(
                    lastEvolve.rounds_run ?? 0,
                    lastEvolve.candidates?.length ?? 0,
                  )}
                </span>
                {!lastEvolve.dry_run && (lastEvolve.candidates?.length ?? 0) > 0 ? (
                  <button
                    type="button"
                    onClick={goToCandidates}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <span>{copy.overview.goReview}</span>
                    <ArrowRightIcon className="size-3" />
                  </button>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              aria-label={copy.overview.dismiss}
              onClick={() => setLastEvolve(null)}
              className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      {partialError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-xs"
        >
          <div>
            <p className="font-medium text-destructive">
              {copy.overview.loadErrorTitle}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {copy.overview.loadErrorBody}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={refreshAll}
          >
            {copy.overview.retry}
          </Button>
        </div>
      ) : null}

      {/* Internalized Rules & Memories */}
      <article className="rounded-2xl border border-border/70 bg-card p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BrainCircuitIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">
              {copy.overview.learnedSectionTitle}
            </h3>
          </div>
          <Badge variant="outline" className="h-5 px-2 text-xs">
            {copy.overview.learnedCount(rulesLines.length + memoriesLines.length)}
          </Badge>
        </div>

        {rulesLines.length === 0 && memoriesLines.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-border/80 bg-muted/15 px-4 py-8 text-center">
            <p className="text-xs font-medium text-foreground">
              {copy.overview.learnedEmptyTitle}
            </p>
            <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-muted-foreground">
              {copy.overview.learnedEmpty}
            </p>
          </div>
        ) : (
          <div
            className={cn(
              "mt-4 grid gap-4",
              rulesLines.length > 0 && memoriesLines.length > 0
                ? "md:grid-cols-2"
                : "grid-cols-1",
            )}
          >
            {rulesLines.length > 0 ? (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {copy.overview.learnedRulesTitle} ({rulesLines.length})
                </div>
                <ul className="space-y-2">
                  {rulesLines.map((line, index) => (
                    <li
                      key={`rule-${index}`}
                      className="flex items-start justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 px-3.5 py-2.5 text-xs"
                    >
                      <span className="min-w-0 flex-1 leading-relaxed">
                        {line}
                      </span>
                      <button
                        type="button"
                        aria-label={`${copy.overview.forget} ${line}`}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: copy.overview.forgetConfirmTitle,
                              description: copy.overview.forgetRuleDescription,
                              confirmLabel: copy.overview.forget,
                            })
                          ) {
                            forgetRuleMutation.mutate(index);
                          }
                        }}
                        className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {memoriesLines.length > 0 ? (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {copy.overview.learnedMemoriesTitle} ({memoriesLines.length})
                </div>
                <ul className="space-y-2">
                  {memoriesLines.map((line, index) => (
                    <li
                      key={`mem-${index}`}
                      className="flex items-start justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 px-3.5 py-2.5 text-xs"
                    >
                      <span className="min-w-0 flex-1 leading-relaxed">
                        {line}
                      </span>
                      <button
                        type="button"
                        aria-label={`${copy.overview.forget} ${line}`}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: copy.overview.forgetConfirmTitle,
                              description: copy.overview.forgetMemoryDescription,
                              confirmLabel: copy.overview.forget,
                            })
                          ) {
                            forgetMemoryMutation.mutate(index);
                          }
                        }}
                        className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </article>

      {/* Collapsed Diagnostics & Developer Drawer */}
      <EvolutionDiagnosticsDrawer
        copy={copy}
        observations={observations}
        ledgerRecords={ledgerRecords}
        ledgerUnavailable={Boolean(ledger.error)}
        benchmark={benchmark.data}
        fitnessData={fitnessData}
        hasRealScores={hasRealScores}
        scoredPct={scoredPct}
        penaltyPct={penaltyPct}
        driftData={driftData}
        panicActive={panicActive}
        shadowEnabled={shadow.data ? shadow.data.enabled : null}
        maturityLevel={geneLock.data?.maturity_level}
        trajCount={trajCount}
        gap={gap.data}
        upstream={upstream.data}
        gapError={Boolean(gap.error)}
      />

      {confirmDialog}
    </section>
  );
}
