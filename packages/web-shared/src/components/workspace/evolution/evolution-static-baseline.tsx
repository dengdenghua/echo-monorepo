import { ChevronDownIcon, InfoIcon } from "lucide-react";

import type { CoderUpstreamUpdate } from "@/core/coder/api";
import type {
  AgentBenchmarkReport,
  CodexGapReport,
} from "@/core/evolution/api";
import type { EvolutionWorkbenchCopy } from "@/core/i18n/locales/evolution-workbench";
import { cn } from "@/lib/utils";

import { percent } from "./evolution-formatters";

function ScoreBar({ value }: { value?: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-foreground/55 transition-[width] duration-500"
        style={{ width: percent(value) }}
      />
    </div>
  );
}

export function EvolutionStaticBaseline({
  copy,
  gap,
  benchmark,
  upstream,
  gapError,
}: {
  copy: EvolutionWorkbenchCopy;
  gap: CodexGapReport | undefined;
  benchmark: AgentBenchmarkReport | undefined;
  upstream: CoderUpstreamUpdate | undefined;
  gapError: boolean;
}) {
  const capabilities = gap?.capabilities ?? [];
  const gaps = capabilities
    .filter((item) => item.score < item.target_score)
    .sort((a, b) => a.score - b.score)
    .slice(0, 3);
  const nextActions = (gaps.length ? gaps : capabilities)
    .flatMap((item) => item.next_actions ?? [])
    .slice(0, 3);

  const verdictText = gap?.verdict
    ? gap.verdict === "differentiated"
      ? copy.overview.staticVerdictDifferentiated
      : gap.verdict
    : "—";

  return (
    <details
      data-testid="evolution-static-baseline"
      className="group rounded-xl border border-border/70 bg-muted/15 px-4 py-3"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-muted-foreground hover:text-foreground">
        <span className="flex items-center gap-2">
          <InfoIcon className="size-3.5 shrink-0" />
          <span>{copy.overview.staticBaselineSummary}</span>
          {benchmark ? (
            <span className="rounded bg-background px-1.5 py-0.5 font-mono text-xs text-foreground/80">
              {benchmark.passed}/{benchmark.total}
            </span>
          ) : null}
        </span>
        <ChevronDownIcon className="size-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>

      <div className="mt-4 space-y-4 border-t border-border/60 pt-3">
        <p className="text-xs leading-relaxed text-muted-foreground">
          {copy.overview.staticBaselineNotice}
        </p>

        <div className="grid gap-3 md:grid-cols-2">
          <article className="rounded-lg border border-border/60 bg-background/70 p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs text-muted-foreground">
                  {copy.overview.echoStrandLabel}
                </div>
                <div className="mt-0.5 text-sm font-semibold">Echo Native</div>
              </div>
              <span className="font-mono text-xs text-foreground/75">
                {verdictText}
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {copy.overview.staticEstimateNote}
              </span>
              <span className="font-mono font-semibold">
                {gap ? percent(gap.advantage_score) : "—"}
              </span>
            </div>
            <div className="mt-1.5">
              <ScoreBar value={gap?.advantage_score} />
            </div>
          </article>

          <article className="rounded-lg border border-border/60 bg-background/70 p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs text-muted-foreground">
                  {copy.overview.codexStrandLabel}
                </div>
                <div className="mt-0.5 text-sm font-semibold">OpenAI Codex</div>
              </div>
              <span className="font-mono text-xs text-foreground/75">
                v{upstream?.current_version ?? "—"}
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {copy.overview.staticParityNote}
              </span>
              <span className="font-mono font-semibold">
                {gap ? percent(gap.parity_score) : "—"}
              </span>
            </div>
            <div className="mt-1.5">
              <ScoreBar value={gap?.parity_score} />
            </div>
          </article>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {copy.overview.verifiedCapabilities}:{" "}
            <strong className="font-mono text-foreground">
              {benchmark ? `${benchmark.passed}/${benchmark.total}` : "—"}
            </strong>
          </span>
          <span>
            {upstream
              ? upstream.update_available
                ? copy.overview.upstreamUpdatePending(
                    upstream.latest_version ?? "",
                  )
                : copy.overview.upstreamSynced
              : copy.overview.upstreamUnavailable}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-foreground/85">
            {copy.overview.nextActionsTitle}
          </div>
          {nextActions.length ? (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {nextActions.map((action, index) => (
                <li key={`${action}-${index}`} className="flex gap-2">
                  <span className="font-mono text-xs text-primary">
                    {index + 1}.
                  </span>
                  <span>{action}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p
              className={cn(
                "text-xs",
                gap && !gapError ? "text-success" : "text-muted-foreground",
              )}
            >
              {gap && !gapError
                ? copy.overview.noBaselineGaps
                : copy.overview.baselineUnavailable}
            </p>
          )}
        </div>
      </div>
    </details>
  );
}
