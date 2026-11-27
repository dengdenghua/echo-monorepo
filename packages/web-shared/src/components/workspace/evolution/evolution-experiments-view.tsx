import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  GitCompareArrowsIcon,
  PlayIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getDualHelixEvidence,
  getDualHelixShadowStatus,
  queueDualHelixShadowRun,
  setDualHelixShadowEnabled,
} from "@/core/evolution/api";
import { useLedger } from "@/core/evolution/hooks";
import { useI18n } from "@/core/i18n/hooks";
import { evolutionWorkbenchCopy } from "@/core/i18n/locales/evolution-workbench";
import { cn } from "@/lib/utils";

import { formatLedgerDescription } from "./evolution-formatters";

const helixQueryKey = ["evolution", "dual-helix"] as const;
const shadowQueryKey = [...helixQueryKey, "shadow"] as const;

export function EvolutionExperimentsView() {
  const { locale } = useI18n();
  const copy = evolutionWorkbenchCopy(locale);
  const queryClient = useQueryClient();

  const [goal, setGoal] = useState("");
  const [primaryEngine, setPrimaryEngine] = useState<"echo" | "codex">("echo");

  const paired = useQuery({
    queryKey: [...helixQueryKey, "paired-evidence"],
    queryFn: getDualHelixEvidence,
    staleTime: 30_000,
  });
  const shadow = useQuery({
    queryKey: shadowQueryKey,
    queryFn: getDualHelixShadowStatus,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
  const ledger = useLedger({ limit: 8 });

  const enableShadowMutation = useMutation({
    mutationFn: () => setDualHelixShadowEnabled(true),
    onSuccess: (next) => {
      queryClient.setQueryData(shadowQueryKey, next);
      toast.success(copy.toasts.shadowEnabled);
    },
    onError: (err) => {
      toast.error(
        copy.toasts.actionFailed(
          err instanceof Error ? err.message : String(err),
        ),
      );
    },
  });

  const queueMutation = useMutation({
    mutationFn: () =>
      queueDualHelixShadowRun({
        goal: goal.trim(),
        primary_engine: primaryEngine,
        primary_output: "",
      }),
    onSuccess: () => {
      setGoal("");
      toast.success(copy.toasts.shadowQueued);
      void queryClient.invalidateQueries({ queryKey: shadowQueryKey });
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
    paired.isFetching || shadow.isFetching || ledger.isFetching;
  const refresh = () => {
    void Promise.all([paired.refetch(), shadow.refetch(), ledger.refetch()]);
  };

  const controlled = paired.data?.controlled;
  const pairs = controlled?.pairs ?? [];
  const runs = shadow.data?.runs ?? [];
  const hasLoadError = Boolean(paired.error || shadow.error || ledger.error);

  return (
    <section
      className="space-y-4"
      aria-label={copy.experiments.sectionLabel}
      data-testid="evolution-experiments-view"
    >
      <div className="border-b border-border/70 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <GitCompareArrowsIcon className="size-4 text-primary" />
              {copy.experiments.title}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {copy.experiments.subtitle}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={refreshing}
          >
            <RefreshCwIcon
              className={cn("mr-1.5 size-3.5", refreshing && "animate-spin")}
            />
            {copy.experiments.refresh}
          </Button>
        </div>

        <div className="mt-4 grid border-y sm:grid-cols-2 xl:grid-cols-4">
          {[
            [
              copy.experiments.kpis.paired,
              paired.data ? (controlled?.paired_count ?? 0) : "—",
            ],
            [
              copy.experiments.kpis.echoWins,
              paired.data ? (controlled?.echo_wins ?? 0) : "—",
            ],
            [
              copy.experiments.kpis.codexWins,
              paired.data ? (controlled?.codex_wins ?? 0) : "—",
            ],
            [
              copy.experiments.kpis.shadowRuns,
              shadow.data ? runs.length : "—",
            ],
          ].map(([label, value]) => (
            <div
              key={String(label)}
              className="border-b px-3 py-2.5 last:border-b-0 sm:border-r xl:border-b-0"
            >
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="mt-1 font-mono text-lg font-semibold">
                {value}
              </div>
            </div>
          ))}
        </div>

        {hasLoadError ? (
          <div
            role="alert"
            className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <span>{copy.experiments.partialErrorTitle}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={refreshing}
              onClick={refresh}
            >
              {copy.candidates.retry}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Launch Read-only Shadow Review */}
      <article className="rounded-xl border border-border/70 bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheckIcon className="size-4 text-primary" />
              {copy.experiments.launchTitle}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {copy.experiments.launchSubtitle}
            </p>
          </div>
          {shadow.data && !shadow.data.enabled ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={enableShadowMutation.isPending}
              onClick={() => enableShadowMutation.mutate()}
            >
              {enableShadowMutation.isPending
                ? copy.experiments.enablingShadow
                : copy.experiments.enableShadow}
            </Button>
          ) : null}
        </div>

        {shadow.data && !shadow.data.enabled ? (
          <p className="mt-3 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {copy.experiments.shadowOffNotice}
          </p>
        ) : null}

        <form
          className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center"
          onSubmit={(event) => {
            event.preventDefault();
            if (!goal.trim() || !shadow.data?.enabled) return;
            queueMutation.mutate();
          }}
        >
          <Input
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder={copy.experiments.goalPlaceholder}
            aria-label={copy.experiments.goalLabel}
            className="h-9 flex-1 text-xs"
          />
          <Select
            value={primaryEngine}
            onValueChange={(value) =>
              setPrimaryEngine(value === "codex" ? "codex" : "echo")
            }
          >
            <SelectTrigger
              aria-label={copy.experiments.engineLabel}
              className="h-9 min-w-44 bg-background text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="echo" className="text-xs">
                {copy.experiments.engineEcho}
              </SelectItem>
              <SelectItem value="codex" className="text-xs">
                {copy.experiments.engineCodex}
              </SelectItem>
            </SelectContent>
          </Select>
          <Button
            type="submit"
            size="sm"
            disabled={
              !shadow.data?.enabled || !goal.trim() || queueMutation.isPending
            }
          >
            <PlayIcon className="mr-1.5 size-3.5" />
            {queueMutation.isPending
              ? copy.experiments.submittingShadow
              : copy.experiments.submitShadow}
          </Button>
        </form>
      </article>

      {/* Pairs + Shadow Runs */}
      <div className="grid gap-3 xl:grid-cols-2">
        <article className="rounded-xl border border-border/70 bg-card p-4">
          <h3 className="text-sm font-semibold">{copy.experiments.pairsTitle}</h3>
          <div className="mt-3 divide-y divide-border-subtle">
            {pairs.length ? (
              pairs.map((pair) => (
                <div key={pair.pair_key} className="py-2.5">
                  <div className="truncate text-xs font-medium">{pair.goal}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      {copy.experiments.trialLabel(pair.case_id, pair.trial_index)}
                    </span>
                    <span className="ml-auto">
                      {copy.experiments.winnerLabel(
                        pair.winner === "tie"
                          ? copy.experiments.tieLabel
                          : pair.winner,
                      )}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-lg border border-dashed px-3 py-8 text-center text-xs text-muted-foreground">
                {paired.error && !paired.data
                  ? copy.experiments.pairsUnavailable
                  : copy.experiments.pairsEmpty}
              </div>
            )}
          </div>
        </article>

        <article className="rounded-xl border border-border/70 bg-card p-4">
          <h3 className="text-sm font-semibold">
            {copy.experiments.shadowTitle}
          </h3>
          <div className="mt-3 divide-y divide-border-subtle">
            {runs.length ? (
              runs.map((run) => (
                <div key={run.run_id} className="py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium">
                        {run.goal}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {run.primary_engine} → {run.shadow_engine} ·{" "}
                        {copy.experiments.shadowIsolation}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-xs",
                        run.status === "completed"
                          ? "bg-success/10 text-success"
                          : run.status === "failed"
                            ? "bg-destructive/10 text-destructive"
                            : "bg-primary/10 text-primary",
                      )}
                    >
                      {run.status}
                    </span>
                  </div>
                  {run.result || run.error ? (
                    <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-muted-foreground">
                      {run.result || run.error}
                    </p>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="rounded-lg border border-dashed px-3 py-8 text-center text-xs text-muted-foreground">
                {shadow.error && !shadow.data
                  ? copy.experiments.shadowUnavailable
                  : copy.experiments.shadowEmpty}
              </div>
            )}
          </div>
        </article>
      </div>

      {/* Ledger */}
      <article className="rounded-xl border border-border/70 bg-card p-4">
        <h3 className="text-sm font-semibold">{copy.experiments.ledgerTitle}</h3>
        <div className="mt-3 divide-y divide-border-subtle">
          {(ledger.data?.records ?? []).map((record) => (
            <div key={record.id} className="flex items-center gap-3 py-2 text-xs">
              <span className="size-1.5 shrink-0 rounded-full bg-primary" />
              <span className="min-w-0 flex-1 truncate">
                {formatLedgerDescription(record.description, copy)}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {copy.candidates.statuses[record.status] ?? record.status}
              </span>
            </div>
          ))}
          {!ledger.data?.records?.length ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {ledger.error
                ? copy.experiments.ledgerUnavailable
                : copy.experiments.ledgerEmpty}
            </div>
          ) : null}
        </div>
      </article>
    </section>
  );
}
