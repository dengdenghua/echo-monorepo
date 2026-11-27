import { ActivityIcon, ChevronDownIcon } from "lucide-react";

import type { CoderUpstreamUpdate } from "@/core/coder/api";
import type {
  AgentBenchmarkReport,
  CodexGapReport,
  DriftReport,
  EvolutionStoryObservation,
  FitnessReport,
  LedgerRecord,
} from "@/core/evolution/api";
import type { EvolutionWorkbenchCopy } from "@/core/i18n/locales/evolution-workbench";
import { cn } from "@/lib/utils";

import { formatLedgerDescription } from "./evolution-formatters";
import { EvolutionStaticBaseline } from "./evolution-static-baseline";

export function EvolutionDiagnosticsDrawer({
  copy,
  observations,
  ledgerRecords,
  ledgerUnavailable,
  benchmark,
  fitnessData,
  hasRealScores,
  scoredPct,
  penaltyPct,
  driftData,
  panicActive,
  shadowEnabled,
  maturityLevel,
  trajCount,
  gap,
  upstream,
  gapError,
}: {
  copy: EvolutionWorkbenchCopy;
  observations: readonly EvolutionStoryObservation[];
  ledgerRecords: readonly LedgerRecord[];
  ledgerUnavailable: boolean;
  benchmark: AgentBenchmarkReport | undefined;
  fitnessData: FitnessReport | null;
  hasRealScores: boolean;
  scoredPct: number;
  penaltyPct: number;
  driftData: DriftReport | null;
  panicActive: boolean;
  shadowEnabled: boolean | null;
  maturityLevel: number | undefined;
  trajCount: number;
  gap: CodexGapReport | undefined;
  upstream: CoderUpstreamUpdate | undefined;
  gapError: boolean;
}) {
  return (
    <details
      data-testid="evolution-diagnostics-drawer"
      className="group rounded-2xl border border-border/70 bg-card/70 px-4 py-3"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-xs font-medium text-muted-foreground hover:text-foreground">
        <span className="flex flex-wrap items-center gap-2">
          <ActivityIcon className="size-3.5 shrink-0" />
          <span>{copy.overview.diagnostics.summary}</span>
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {copy.overview.diagnostics.tasksBadge(observations.length)}
          </span>
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {copy.overview.diagnostics.ledgerBadge(ledgerRecords.length)}
          </span>
          {benchmark ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
              {copy.overview.diagnostics.baselineBadge(
                benchmark.passed,
                benchmark.total,
              )}
            </span>
          ) : null}
        </span>
        <ChevronDownIcon className="size-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>

      <div className="mt-4 space-y-4 border-t border-border/60 pt-4">
        {/* Technical Telemetry & Guardrails */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/60 bg-background/75 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">
              {copy.overview.healthStrip.fitnessLabel}
            </span>
            {fitnessData ? (
              hasRealScores ? (
                <>
                  <span className="font-mono font-medium text-foreground">
                    {scoredPct}%
                  </span>
                  {fitnessData.l1?.trend ? (
                    <span className="text-muted-foreground">
                      ·{" "}
                      {copy.overview.healthStrip.trendLabels[
                        fitnessData.l1.trend
                      ] ?? fitnessData.l1.trend}
                    </span>
                  ) : null}
                  {penaltyPct > 0 ? (
                    <span className="text-warning">
                      ·{" "}
                      {copy.overview.healthStrip.governancePenalty(penaltyPct)}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground">
                  {copy.overview.healthStrip.noScoresYet}
                </span>
              )
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </div>

          <span className="hidden h-3.5 w-px bg-border/80 sm:inline-block" />

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">
              {copy.overview.healthStrip.driftLabel}
            </span>
            <span className="text-foreground">
              {driftData
                ? driftData.has_drift
                  ? copy.overview.healthStrip.driftDetected(
                      driftData.events.length,
                      copy.overview.healthStrip.severityLabels[
                        driftData.max_severity
                      ] ?? driftData.max_severity,
                    )
                  : copy.overview.healthStrip.driftClear
                : "—"}
            </span>
          </div>

          <span className="hidden h-3.5 w-px bg-border/80 sm:inline-block" />

          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span>{copy.overview.diagnostics.guardrailsLabel}:</span>
            <span className="text-foreground">
              {panicActive
                ? copy.overview.diagnostics.guardrailsPanic
                : shadowEnabled !== null
                  ? shadowEnabled
                    ? copy.overview.diagnostics.guardrailsShadowOn
                    : copy.overview.diagnostics.guardrailsShadowOff
                  : "—"}
            </span>
            {typeof maturityLevel === "number" ? (
              <span>
                · {copy.overview.diagnostics.geneLockLevel(maturityLevel)}
              </span>
            ) : null}
            <span>
              · {copy.overview.diagnostics.trajectoriesDetail(trajCount)}
            </span>
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <article className="rounded-xl border border-border/70 bg-background/80 p-3.5">
            <h3 className="text-xs font-semibold">{copy.overview.storyTitle}</h3>
            <div className="mt-2.5 space-y-2">
              {observations.slice(0, 4).map((obs) => (
                <div
                  key={obs.task_id}
                  className="flex items-start gap-2 border-b border-border/40 pb-2 text-xs last:border-b-0 last:pb-0"
                >
                  <span
                    className={cn(
                      "mt-1.5 size-1.5 shrink-0 rounded-full",
                      obs.success ? "bg-success" : "bg-destructive",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{obs.title}</div>
                    <div className="mt-0.5 truncate text-muted-foreground">
                      {obs.learning_points[0] ?? obs.status}
                    </div>
                  </div>
                </div>
              ))}
              {!observations.length ? (
                <p className="text-xs text-muted-foreground">
                  {copy.overview.storyEmpty}
                </p>
              ) : null}
            </div>
          </article>

          <article className="rounded-xl border border-border/70 bg-background/80 p-3.5">
            <h3 className="text-xs font-semibold">
              {copy.overview.ledgerTitle}
            </h3>
            <div className="mt-2.5 space-y-2">
              {ledgerRecords.slice(0, 4).map((record) => (
                <div
                  key={record.id}
                  className="flex items-start gap-2 border-b border-border/40 pb-2 text-xs last:border-b-0 last:pb-0"
                >
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate">
                      {formatLedgerDescription(record.description, copy)}
                    </div>
                    <div className="mt-0.5 text-muted-foreground">
                      {record.proposer} ·{" "}
                      {copy.candidates.statuses[record.status] ?? record.status}
                    </div>
                  </div>
                </div>
              ))}
              {!ledgerRecords.length ? (
                <p className="text-xs text-muted-foreground">
                  {ledgerUnavailable
                    ? copy.overview.ledgerUnavailable
                    : copy.overview.ledgerEmpty}
                </p>
              ) : null}
            </div>
          </article>
        </div>

        <EvolutionStaticBaseline
          copy={copy}
          gap={gap}
          benchmark={benchmark}
          upstream={upstream}
          gapError={gapError}
        />
      </div>
    </details>
  );
}
