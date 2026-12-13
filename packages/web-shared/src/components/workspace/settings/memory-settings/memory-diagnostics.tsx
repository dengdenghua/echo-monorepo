import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  FlaskConicalIcon,
  Loader2Icon,
  SparklesIcon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { MEMORY_DIAGNOSTICS_COPY } from "@/core/i18n/locales/memory-diagnostics";
import {
  consolidateMemory,
  getMemoryStatus,
  runMemoryBenchmark,
} from "@/core/memory/api";
import type {
  MemoryBenchmarkResult,
  MemoryEngineStatus,
} from "@/core/memory/types";

export function MemoryDiagnostics({
  factsLength,
  onConsolidated,
}: {
  factsLength: number;
  onConsolidated: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const copy = MEMORY_DIAGNOSTICS_COPY[locale];
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [isBenchmarking, setIsBenchmarking] = useState(false);
  const [advancedDiagOpen, setAdvancedDiagOpen] = useState(false);
  const [benchmarkResult, setBenchmarkResult] =
    useState<MemoryBenchmarkResult | null>(null);
  const [engineStatus, setEngineStatus] = useState<MemoryEngineStatus | null>(
    null,
  );

  useEffect(() => {
    if (!advancedDiagOpen) return;
    let cancelled = false;
    void Promise.resolve(getMemoryStatus?.())
      .then((res) => {
        if (!cancelled && res && typeof res.active_facts === "number") {
          setEngineStatus(res);
        }
      })
      .catch(() => {
        /* ignore offline status load */
      });
    return () => {
      cancelled = true;
    };
  }, [advancedDiagOpen, factsLength]);

  async function handleConsolidateMemory() {
    setIsConsolidating(true);
    try {
      const res = await consolidateMemory();
      await onConsolidated();
      toast.success(
        [
          copy.consolidated,
          [copy.superseded, res.superseded_count].join(" "),
          [copy.archived, res.archived_count].join(" "),
          [copy.active, res.active_count].join(" "),
        ].join(" · "),
      );
    } catch {
      toast.error(t.settings.memory.actionFailed);
    } finally {
      setIsConsolidating(false);
    }
  }

  async function handleRunMemoryBenchmark() {
    setIsBenchmarking(true);
    try {
      const res = await runMemoryBenchmark();
      setBenchmarkResult(res);
      toast.success(
        `${copy.benchmark} · ${copy.baseline} ${res.baseline_passed}/${res.total} → ${copy.enhanced} ${res.v2_passed}/${res.total} (${res.grade})`,
      );
    } catch {
      toast.error(t.settings.memory.actionFailed);
    } finally {
      setIsBenchmarking(false);
    }
  }

  return (
    <div className="rounded-lg border border-border-subtle bg-muted/15 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-foreground">
            {copy.title}
          </div>
          <div className="text-xs text-muted-foreground">
            {copy.hint}
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="toggle-memory-advanced-diag"
          aria-expanded={advancedDiagOpen}
          onClick={() => setAdvancedDiagOpen((prev) => !prev)}
        >
          {advancedDiagOpen ? (
            <>
              {copy.collapse}
              <ChevronUpIcon className="ml-1 size-3.5" />
            </>
          ) : (
            <>
              {copy.expand}
              <ChevronDownIcon className="ml-1 size-3.5" />
            </>
          )}
        </Button>
      </div>

      {advancedDiagOpen ? (
        <div className="mt-3 space-y-3 border-t border-border-subtle pt-3">
          {engineStatus ? (
            <div
              data-testid="memory-v2-status-strip"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3.5 py-2 text-xs text-muted-foreground"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="h-5 px-1.5 text-xs">
                  {engineStatus.embedding.dense_available
                    ? copy.dense
                    : copy.hybrid}
                </Badge>
                <span>
                  {copy.active} {engineStatus.active_facts} · {copy.pinned}{" "}
                  {engineStatus.pinned_l0_facts} · {copy.superseded}{" "}
                  {engineStatus.superseded_facts}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  {copy.relations} {engineStatus.knowledge_graph.active_triples}
                  {engineStatus.knowledge_graph.superseded_triples > 0 && (
                    <> · {copy.superseded} {engineStatus.knowledge_graph.superseded_triples}</>
                  )}
                </span>
                {engineStatus.embedding.cached_vectors > 0 ? (
                  <span>
                    {copy.cache} {engineStatus.embedding.cached_vectors}/
                    {engineStatus.active_facts}
                  </span>
                ) : null}
                {engineStatus.mobile_sync_ready ? (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {copy.sync}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              data-testid="btn-memory-consolidate"
              onClick={() => void handleConsolidateMemory()}
              disabled={isConsolidating}
            >
              {isConsolidating ? (
                <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <SparklesIcon className="mr-1.5 size-3.5" />
              )}
              {copy.consolidate}
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-testid="btn-memory-benchmark"
              onClick={() => void handleRunMemoryBenchmark()}
              disabled={isBenchmarking}
            >
              {isBenchmarking ? (
                <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <FlaskConicalIcon className="mr-1.5 size-3.5" />
              )}
              {copy.benchmark}
            </Button>
          </div>

          {benchmarkResult ? (
            <div
              data-testid="memory-benchmark-card"
              className="space-y-3 rounded-lg border border-border bg-background p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <span>{copy.benchmark}</span>
                  <Badge variant="default" className="text-xs">
                    {benchmarkResult.grade}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-muted-foreground">
                    {copy.baseline} {benchmarkResult.baseline_passed}/{benchmarkResult.total} (
                    {Math.round(benchmarkResult.baseline_pass_rate * 100)}%)
                  </span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    {copy.enhanced} {benchmarkResult.v2_passed}/{benchmarkResult.total} (
                    {Math.round(benchmarkResult.v2_pass_rate * 100)}%) · +
                    {benchmarkResult.improvement_pp}pp
                  </span>
                </div>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {benchmarkResult.scenarios.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-md border border-border/70 bg-muted/20 p-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                      <span className="truncate">{s.title}</span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">
                        {s.baseline_pass ? (
                          <span className="text-muted-foreground">{copy.baseline}✓</span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-amber-600">
                            <XCircleIcon className="size-3" />
                            {copy.baseline}✗
                          </span>
                        )}
                        <span>→</span>
                        {s.v2_pass ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2Icon className="size-3" />
                            {copy.enhanced}✓
                          </span>
                        ) : (
                          <span className="text-destructive">{copy.enhanced}✗</span>
                        )}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {s.v2_detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
