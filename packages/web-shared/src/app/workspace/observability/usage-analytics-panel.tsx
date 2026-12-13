import { useQuery } from "@tanstack/react-query";
import {
  BellIcon,
  CoinsIcon,
  DownloadIcon,
  LightbulbIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { compactTokenCount } from "@/components/workspace/chat-input-box/context-usage-details";
import {
  accountApi,
  type UsageAnalyticsPeriod,
  type UsageAnalyticsResponse,
  type UsageTaskBreakdown,
} from "@/core/account/api";
import { fetchAgentTraceTaskRuns } from "@/core/agent-trace/api";
import { useI18n } from "@/core/i18n/hooks";
import { observabilityCopy } from "@/core/i18n/locales/observability";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { cn } from "@/lib/utils";

import {
  EngineQuotaStrip,
  type UsageBudgetAlertConfig,
} from "./engine-quota-strip";
import { shortTs } from "./observability-format";

const BUDGET_ALERT_STORAGE_KEY = "echo:usage_budget_alert";

function readBudgetAlert(): UsageBudgetAlertConfig {
  try {
    if (typeof window === "undefined") return { dailyUsd: null, weeklyUsd: null };
    const raw = window.localStorage.getItem(BUDGET_ALERT_STORAGE_KEY);
    if (!raw) return { dailyUsd: null, weeklyUsd: null };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { dailyUsd: null, weeklyUsd: null };
    return {
      dailyUsd:
        "dailyUsd" in parsed && typeof parsed.dailyUsd === "number" && Number.isFinite(parsed.dailyUsd) && parsed.dailyUsd > 0
          ? parsed.dailyUsd
          : null,
      weeklyUsd:
        "weeklyUsd" in parsed && typeof parsed.weeklyUsd === "number" && Number.isFinite(parsed.weeklyUsd) && parsed.weeklyUsd > 0
          ? parsed.weeklyUsd
          : null,
    };
  } catch {
    return { dailyUsd: null, weeklyUsd: null };
  }
}

function saveBudgetAlert(next: UsageBudgetAlertConfig): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(BUDGET_ALERT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Best-effort preference persistence
  }
}

function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.0001) return "< $0.0001";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

const ENGINE_LABELS: Record<string, string> = {
  codex: "Codex",
  codebuddy: "CodeBuddy",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  dsh: "DeepSeek Harness",
};

type TaskSortKey = "cost" | "tokens" | "recent";
type TrendMetric = "tokens" | "cost";

function csvCell(val: unknown): string {
  const s = String(val ?? "").replaceAll('"', '""');
  return `"${s}"`;
}

export function UsageAnalyticsPanel() {
  const { locale } = useI18n();
  const obs = observabilityCopy(locale);
  const engineLabels: Record<string, string> = { ...ENGINE_LABELS, echo: obs.echoNative, acp: obs.acpEngine };
  const [searchParams] = useSearchParams();
  const [period, setPeriod] = useState<UsageAnalyticsPeriod>("7d");
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("tokens");
  const [taskSort, setTaskSort] = useState<TaskSortKey>("cost");
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [budgetAlert, setBudgetAlert] = useState<UsageBudgetAlertConfig>(() =>
    readBudgetAlert(),
  );
  const [dailyInput, setDailyInput] = useState(() =>
    budgetAlert.dailyUsd ? String(budgetAlert.dailyUsd) : "",
  );
  const [weeklyInput, setWeeklyInput] = useState(() =>
    budgetAlert.weeklyUsd ? String(budgetAlert.weeklyUsd) : "",
  );

  const analyticsQuery = useQuery<UsageAnalyticsResponse>({
    queryKey: ["observability", "usage-analytics", period],
    queryFn: ({ signal }) => accountApi.getUsageAnalytics(period, signal),
    refetchInterval: 15_000,
    retry: 1,
  });

  const traceRunsQuery = useQuery({
    queryKey: ["observability", "usage-trace-runs"],
    queryFn: () => fetchAgentTraceTaskRuns(100),
    staleTime: 15_000,
    retry: false,
  });

  const taskMetaById = useMemo(() => {
    const map = new Map<string, { title: string; threadId: string | null }>();
    for (const run of traceRunsQuery.data ?? []) {
      const title = (run.title || run.summary || "").trim();
      const tid = run.thread_id ?? null;
      if (run.task_id) {
        map.set(run.task_id, { title, threadId: tid });
      }
      if (tid && !map.has(tid)) {
        map.set(tid, { title, threadId: tid });
      }
    }
    return map;
  }, [traceRunsQuery.data]);

  const data = analyticsQuery.data;
  const totals = data?.totals;

  const sortedTasks = useMemo(() => {
    const rows = [...(data?.by_task ?? [])];
    rows.sort((a, b) => {
      if (taskSort === "tokens") return b.total_tokens - a.total_tokens;
      if (taskSort === "recent") {
        return (b.last_ts ?? "").localeCompare(a.last_ts ?? "");
      }
      return b.cost_usd - a.cost_usd || b.total_tokens - a.total_tokens;
    });
    return rows;
  }, [data?.by_task, taskSort]);

  const trend = data?.trend ?? [];
  const maxTrendVal = useMemo(() => {
    let max = 0;
    for (const pt of trend) {
      const v = trendMetric === "cost" ? pt.cost_usd : pt.total_tokens;
      if (v > max) max = v;
    }
    return max;
  }, [trend, trendMetric]);

  const handleSaveBudget = () => {
    const d = Number(dailyInput);
    const w = Number(weeklyInput);
    const next: UsageBudgetAlertConfig = {
      dailyUsd: Number.isFinite(d) && d > 0 ? Math.round(d * 100) / 100 : null,
      weeklyUsd: Number.isFinite(w) && w > 0 ? Math.round(w * 100) / 100 : null,
    };
    setBudgetAlert(next);
    saveBudgetAlert(next);
    setShowBudgetForm(false);
    toast.success(obs.savedBudget);
  };

  const resolveTaskDisplay = (row: UsageTaskBreakdown) => {
    const meta =
      taskMetaById.get(row.task_id) ||
      (row.thread_id ? taskMetaById.get(row.thread_id) : undefined);
    const title =
      meta?.title ||
      (row.task_id === "(unbound)"
        ? obs.standaloneCalls
        : obs.taskName(row.task_id.slice(0, 8)));
    const threadId = row.thread_id || meta?.threadId || null;
    const href = threadId
      ? preserveWorkbenchPresentation(
          `/workspace/realtime/${encodeURIComponent(threadId)}`,
          searchParams.toString(),
        )
      : null;
    return { title, href };
  };

  const handleExportCsv = () => {
    if (!sortedTasks.length) return;
    const headers = [
      "Task Title",
      "Task ID",
      "Engine",
      "Model",
      "Requests",
      "Input Tokens",
      "Cached Tokens",
      "Thinking Tokens",
      "Output Tokens",
      "Total Tokens",
      "Cost USD",
      "Cache Hit Rate",
      "Last Active",
    ];
    const lines = [
      headers.map(csvCell).join(","),
      ...sortedTasks.map((row) => {
        const { title } = resolveTaskDisplay(row);
        return [
          title,
          row.task_id,
          row.engine,
          row.model,
          row.requests,
          row.input_tokens,
          row.cached_tokens,
          row.thinking_tokens,
          row.output_tokens,
          row.total_tokens,
          row.cost_usd.toFixed(6),
          `${(row.cache_hit_rate * 100).toFixed(1)}%`,
          row.last_ts ?? "",
        ]
          .map(csvCell)
          .join(",");
      }),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `echo-usage-${period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(obs.exportedCsv);
  };

  const periods: Array<{ id: UsageAnalyticsPeriod; label: string }> = [
        { id: "5h", label: obs.period5h },
        { id: "today", label: obs.periodToday },
        { id: "7d", label: obs.period7d },
        { id: "30d", label: obs.period30d },
        { id: "all", label: obs.periodAll },
      ];

  // Token segment breakdown (normalized without double-counting)
  const totalTok = totals?.total_tokens ?? 0;
  const cachedTok = Math.min(totals?.cached_tokens ?? 0, totals?.input_tokens ?? 0);
  const uncachedInTok = Math.max(0, (totals?.input_tokens ?? 0) - cachedTok);
  const thinkingTok = Math.min(
    totals?.thinking_tokens ?? 0,
    totals?.output_tokens ?? 0,
  );
  const replyOutTok = Math.max(0, (totals?.output_tokens ?? 0) - thinkingTok);

  const pct = (part: number) =>
    totalTok > 0 ? Math.round((part / totalTok) * 1000) / 10 : 0;

  return (
    <div className="space-y-4" data-testid="usage-analytics-panel">
      {/* Toolbar: period selector + budget alert + CSV export */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="group"
          aria-label={obs.timeframe}
          data-testid="usage-period-selector"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1"
        >
          {periods.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`usage-period-${item.id}`}
              aria-pressed={period === item.id}
              onClick={() => setPeriod(item.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                period === item.id
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="btn-budget-alert-settings"
            onClick={() => setShowBudgetForm((v) => !v)}
            className="h-8 px-2.5 text-xs"
          >
            <BellIcon className="mr-1.5 size-3.5" />
            {obs.budgetAlert}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="btn-export-usage-csv"
            disabled={sortedTasks.length === 0}
            onClick={handleExportCsv}
            className="h-8 px-2.5 text-xs"
          >
            <DownloadIcon className="mr-1.5 size-3.5" />
            {obs.exportCsv}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={obs.refreshUsage}
            onClick={() => {
              void analyticsQuery.refetch();
              void traceRunsQuery.refetch();
            }}
            className="h-8 w-8 p-0"
          >
            <RefreshCwIcon
              className={cn(
                "size-3.5",
                analyticsQuery.isFetching && "animate-spin",
              )}
            />
          </Button>
        </div>
      </div>

      {showBudgetForm ? (
        <div
          data-testid="budget-alert-form"
          className="flex flex-wrap items-end gap-3 rounded-lg border border-border-default bg-background/70 p-3 text-xs"
        >
          <label className="space-y-1">
            <span className="block text-muted-foreground">
              {obs.dailyAlert}
            </span>
            <Input
              type="number"
              min="0"
              step="0.5"
              placeholder={obs.exampleAmount("2.00")}
              data-testid="input-daily-budget"
              value={dailyInput}
              onChange={(e) => setDailyInput(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-muted-foreground">
              {obs.weeklyAlert}
            </span>
            <Input
              type="number"
              min="0"
              step="1"
              placeholder={obs.exampleAmount("10.00")}
              data-testid="input-weekly-budget"
              value={weeklyInput}
              onChange={(e) => setWeeklyInput(e.target.value)}
              className="h-8 w-36 text-xs"
            />
          </label>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              data-testid="btn-save-budget-alert"
              onClick={handleSaveBudget}
              className="h-8 px-3 text-xs"
            >
              {obs.save}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowBudgetForm(false)}
              className="h-8 px-2.5 text-xs"
            >
              {obs.cancel}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Engine real-time rate limit & budget cap strip */}
      <EngineQuotaStrip
        todayUsd={data?.windows?.today?.cost_usd ?? 0}
        weekUsd={data?.windows?.["7d"]?.cost_usd ?? 0}
        budgetAlert={budgetAlert}
      />

      {/* 4 Primary KPI Tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div
          data-testid="cost-total-tokens"
          className="rounded-lg border border-border-default bg-background/60 p-3.5"
        >
          <div className="text-xs text-muted-foreground">
            {obs.totalTokens}
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums">
            {compactTokenCount(totalTok)}
          </div>
          <div className="mt-0.5 text-micro text-muted-foreground tabular-nums">
            {totalTok.toLocaleString()} tokens
          </div>
        </div>

        <div
          data-testid="usage-total-cost"
          className="rounded-lg border border-border-default bg-background/60 p-3.5"
        >
          <div className="text-xs text-muted-foreground">
            {obs.estimatedCost}
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums">
            {formatUsd(totals?.total_cost_usd ?? 0)}
          </div>
          <div className="mt-0.5 text-micro text-muted-foreground tabular-nums">
            {totals?.total_requests
              ? obs.averageCost(formatUsd(totals.avg_cost_per_request))
              : obs.noCalls}
          </div>
        </div>

        <div
          data-testid="usage-cache-hit-rate"
          className="rounded-lg border border-border-default bg-background/60 p-3.5"
        >
          <div className="text-xs text-muted-foreground">
            {obs.cacheHitRate}
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums">
            {totals && totals.input_tokens > 0
              ? `${(totals.cache_hit_rate * 100).toFixed(1)}%`
              : "0.0%"}
          </div>
          <div className="mt-0.5 text-micro text-muted-foreground tabular-nums">
            {totals && totals.estimated_cache_savings_usd > 0
              ? obs.savedCost(formatUsd(totals.estimated_cache_savings_usd))
              : obs.cacheHint}
          </div>
        </div>

        <div
          data-testid="cost-commit-count"
          className="rounded-lg border border-border-default bg-background/60 p-3.5"
        >
          <div className="text-xs text-muted-foreground">
            {obs.modelCalls}
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums">
            {(totals?.total_requests ?? 0).toLocaleString()}
          </div>
          <div className="mt-0.5 text-micro text-muted-foreground tabular-nums">
            {obs.taskCount(totals?.task_count ?? 0)}
          </div>
        </div>
      </div>

      {/* 2-Column Analytics: Token Composition + Trend Chart */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card data-testid="usage-token-breakdown">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <SparklesIcon className="size-4 text-primary" />
              {obs.tokenBreakdown}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
              {uncachedInTok > 0 ? (
                <div
                  title={`${obs.uncachedInput}: ${uncachedInTok.toLocaleString()}`}
                  className="h-full bg-sky-500"
                  style={{ width: `${pct(uncachedInTok)}%` }}
                />
              ) : null}
              {cachedTok > 0 ? (
                <div
                  title={`${obs.cached}: ${cachedTok.toLocaleString()}`}
                  className="h-full bg-emerald-500"
                  style={{ width: `${pct(cachedTok)}%` }}
                />
              ) : null}
              {thinkingTok > 0 ? (
                <div
                  title={`${obs.reasoning}: ${thinkingTok.toLocaleString()}`}
                  className="h-full bg-amber-500"
                  style={{ width: `${pct(thinkingTok)}%` }}
                />
              ) : null}
              {replyOutTok > 0 ? (
                <div
                  title={`${obs.output}: ${replyOutTok.toLocaleString()}`}
                  className="h-full bg-violet-500"
                  style={{ width: `${pct(replyOutTok)}%` }}
                />
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <LegendItem
                dotClass="bg-sky-500"
                label={obs.uncachedLegend}
                value={compactTokenCount(uncachedInTok)}
                share={pct(uncachedInTok)}
              />
              <LegendItem
                dotClass="bg-emerald-500"
                label={obs.cacheRead}
                value={compactTokenCount(cachedTok)}
                share={pct(cachedTok)}
              />
              <LegendItem
                dotClass="bg-amber-500"
                label={obs.reasoning}
                value={compactTokenCount(thinkingTok)}
                share={pct(thinkingTok)}
              />
              <LegendItem
                dotClass="bg-violet-500"
                label={obs.output}
                value={compactTokenCount(replyOutTok)}
                share={pct(replyOutTok)}
              />
            </div>

            {(data?.insights?.length ?? 0) > 0 ? (
              <div className="space-y-1.5 border-t border-border-default pt-2.5">
                {data!.insights.map((ins) => (
                  <div
                    key={ins.code}
                    className="flex items-start gap-2 rounded-md bg-muted/40 px-2.5 py-2 text-xs"
                  >
                    <LightbulbIcon className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">
                        {ins.title}
                      </div>
                      <div className="text-micro text-muted-foreground">
                        {ins.detail}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card data-testid="usage-trend-chart">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">
                {obs.usageTrend}
              </CardTitle>
              <div className="inline-flex rounded-md bg-muted p-0.5 text-micro">
                <button
                  type="button"
                  onClick={() => setTrendMetric("tokens")}
                  className={cn(
                    "rounded px-2 py-0.5 font-medium",
                    trendMetric === "tokens"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground",
                  )}
                >
                  Token
                </button>
                <button
                  type="button"
                  onClick={() => setTrendMetric("cost")}
                  className={cn(
                    "rounded px-2 py-0.5 font-medium",
                    trendMetric === "cost"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground",
                  )}
                >
                  USD
                </button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {trend.length === 0 ? (
              <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
                {obs.noTrend}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex h-36 items-end gap-1 pt-2">
                  {trend.map((pt) => {
                    const val =
                      trendMetric === "cost" ? pt.cost_usd : pt.total_tokens;
                    const heightPct =
                      maxTrendVal > 0
                        ? Math.max(val > 0 ? 8 : 3, Math.round((val / maxTrendVal) * 100))
                        : 3;
                    const tip = `${pt.label}: ${pt.total_tokens.toLocaleString()} tok · ${formatUsd(pt.cost_usd)} · ${pt.requests} ${obs.callsUnit}`;
                    return (
                      <div
                        key={pt.key}
                        title={tip}
                        data-testid={`trend-bar-${pt.key}`}
                        className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end"
                      >
                        <div
                          className={cn(
                            "w-full max-w-[22px] rounded-t transition-all",
                            val > 0
                              ? "bg-primary/80 group-hover:bg-primary"
                              : "bg-muted",
                          )}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-micro text-muted-foreground font-mono">
                  <span>{trend[0]?.label}</span>
                  <span>
                    {trend.length > 2
                      ? trend[Math.floor(trend.length / 2)]?.label
                      : ""}
                  </span>
                  <span>{trend[trend.length - 1]?.label}</span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 2-Column Attribution: By Engine + By Model */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card data-testid="usage-engine-breakdown">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">
              {obs.usageByEngine}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {(data?.by_engine?.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">
                {obs.noEngineCalls}
              </p>
            ) : (
              data!.by_engine.map((eng) => (
                <div key={eng.engine} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {engineLabels[eng.engine] ?? eng.engine}
                    </span>
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {compactTokenCount(eng.total_tokens)} ·{" "}
                      {formatUsd(eng.cost_usd)} · {eng.share_pct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary/80"
                      style={{ width: `${Math.max(4, eng.share_pct)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card data-testid="usage-model-breakdown">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">
              {obs.topModels}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(data?.by_model?.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">
                {obs.noModelUsage}
              </p>
            ) : (
              data!.by_model.slice(0, 6).map((mod) => (
                <div
                  key={`${mod.engine}:${mod.model}`}
                  className="flex items-center justify-between gap-2 rounded-md bg-muted/30 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Badge variant="outline" className="shrink-0 text-micro">
                      {engineLabels[mod.engine] ?? mod.engine}
                    </Badge>
                    <span className="truncate font-mono" title={mod.model}>
                      {mod.model}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                    {compactTokenCount(mod.total_tokens)} ·{" "}
                    {formatUsd(mod.cost_usd)}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Task Cost Table */}
      <Card data-testid="usage-task-table">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold">
              {obs.usageByTask} · {sortedTasks.length}
            </CardTitle>
            <div className="inline-flex rounded-md bg-muted p-0.5 text-micro">
              {(
                [
                  ["cost", obs.sortCost],
                  ["tokens", obs.sortTokens],
                  ["recent", obs.sortRecent],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTaskSort(key)}
                  className={cn(
                    "rounded px-2 py-0.5 font-medium",
                    taskSort === key
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {sortedTasks.length === 0 ? (
            <Empty className="border-0 bg-transparent shadow-none">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CoinsIcon />
                </EmptyMedia>
                <EmptyTitle>
                  {obs.noUsage}
                </EmptyTitle>
                <EmptyDescription>
                  {obs.usageHint}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="max-h-[55vh] overflow-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-1.5 pr-3">
                      {obs.taskColumn}
                    </th>
                    <th className="py-1.5 pr-3">
                      {obs.engineModel}
                    </th>
                    <th className="py-1.5 pr-3">
                      {obs.tokenColumns}
                    </th>
                    <th className="py-1.5 pr-3">
                      {obs.costColumn}
                    </th>
                    <th className="py-1.5 pr-3">
                      {obs.callsColumn}
                    </th>
                    <th className="py-1.5">{obs.lastActive}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedTasks.map((row) => {
                    const { title, href } = resolveTaskDisplay(row);
                    return (
                      <tr
                        key={row.task_id}
                        className="border-b border-border-subtle"
                      >
                        <td
                          className="max-w-[14rem] truncate py-2 pr-3 font-medium"
                          title={`${title} (${row.task_id})`}
                        >
                          {href ? (
                            <Link
                              to={href}
                              className="text-foreground underline-offset-4 hover:underline"
                            >
                              {title}
                            </Link>
                          ) : (
                            title
                          )}
                        </td>
                        <td className="max-w-[12rem] truncate py-2 pr-3 font-mono text-micro text-muted-foreground">
                          {row.model}
                        </td>
                        <td className="py-2 pr-3 font-mono text-micro tabular-nums">
                          {compactTokenCount(row.input_tokens)} /{" "}
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {compactTokenCount(row.cached_tokens)}
                          </span>{" "}
                          / {compactTokenCount(row.output_tokens)}
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">
                          {formatUsd(row.cost_usd)}
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">
                          {row.requests}
                        </td>
                        <td className="py-2 text-muted-foreground">
                          {row.last_ts ? shortTs(row.last_ts) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function LegendItem({
  dotClass,
  label,
  value,
  share,
}: {
  dotClass: string;
  label: string;
  value: string;
  share: number;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md bg-muted/30 px-2.5 py-1.5">
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <span aria-hidden="true" className={cn("size-2 rounded-full", dotClass)} />
        <span>{label}</span>
      </div>
      <span className="font-mono tabular-nums">
        {value}{" "}
        <span className="text-micro text-muted-foreground">({share}%)</span>
      </span>
    </div>
  );
}
