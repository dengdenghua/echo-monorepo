import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  CrosshairIcon,
  LayersIcon,
  PlayIcon,
  RefreshCwIcon,
  SparklesIcon,
  XCircleIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type ComputerRoutePreviewResponse,
  type ComputerUseBenchmarkReport,
  fetchComputerUseV2Benchmark,
  previewComputerUseRoute,
  runComputerUseV2Benchmark,
} from "@/core/computer/api";
import { cn } from "@/lib/utils";

const _ROUTE_PRESETS = [
  { label: "CLI / API", goal: "Run git status and pytest unit tests for billing" },
  { label: "浏览器 CDP", goal: "Open https://example.com in browser and submit login form" },
  { label: "原生 UIA", goal: "打开 Windows 设置窗口并切换深色模式" },
  { label: "2× 画布缩放", goal: "Click the tiny unlabeled Canvas export icon in Figma" },
];

const _TIER_BADGE_STYLES: Record<string, string> = {
  cli_api: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  browser_cdp: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/30",
  uia_structured: "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/30",
  vision_zoom_gui: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
};

export function ComputerUseV2Panel({
  currentGoal,
  defaultExpanded = true,
}: {
  currentGoal?: string;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [report, setReport] = useState<ComputerUseBenchmarkReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [probeGoal, setProbeGoal] = useState(
    currentGoal?.trim() || "打开 Windows 设置窗口并切换深色模式",
  );
  const [routePreview, setRoutePreview] =
    useState<ComputerRoutePreviewResponse | null>(null);
  const [routing, setRouting] = useState(false);

  const loadBenchmark = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchComputerUseV2Benchmark();
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 Computer Use V2 基准失败");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleRunBenchmark = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      const data = await runComputerUseV2Benchmark();
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "运行 Computer Use V2 基准失败");
    } finally {
      setRunning(false);
    }
  }, []);

  const handleRoutePreview = useCallback(async (goalToTest: string) => {
    setRouting(true);
    try {
      const data = await previewComputerUseRoute(goalToTest);
      setRoutePreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "路由预览失败");
    } finally {
      setRouting(false);
    }
  }, []);

  useEffect(() => {
    if (!expanded || report !== null) return;
    void loadBenchmark();
    void handleRoutePreview(probeGoal);
  }, [expanded, report, loadBenchmark, handleRoutePreview, probeGoal]);

  if (!expanded) {
    return (
      <section
        aria-label="Computer Use V2 Codex Parity Engine"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-muted/15 px-4 py-3"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
            <SparklesIcon className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground">
              Computer Use V2 · 桌面执行引擎高级诊断
            </div>
            <div className="text-micro text-muted-foreground">
              三层路由预演、2× 缩放精确定位与基准评测（默认折叠）
            </div>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="toggle-computer-v2-diag"
          onClick={() => setExpanded(true)}
        >
          展开高级诊断
          <ChevronDownIcon className="ml-1 size-3.5" />
        </Button>
      </section>
    );
  }

  return (
    <section
      aria-label="Computer Use V2 Codex Parity Engine"
      className="workspace-panel flex flex-col gap-4 p-5"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <SparklesIcon className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight">
                Computer Use V2 · 桌面执行引擎
              </h2>
              {report && (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                >
                  {report.grade} · {report.passed}/{report.total} 通过
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              三层结构化路由（命令行/网页接口 → 浏览器接口 → 系统控件）+ 2× 局部缩放精确定位 + 单轮批量动作 + 局部变化自愈
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap">
          <Button
            size="sm"
            variant="outline"
            className="shrink-0"
            onClick={() => void loadBenchmark()}
            disabled={loading || running}
          >
            <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
            刷新指标
          </Button>
          <Button
            size="sm"
            className="shrink-0"
            onClick={() => void handleRunBenchmark()}
            disabled={running}
          >
            <PlayIcon className="size-3.5" />
            {running ? "评测中..." : "运行基准评测"}
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="shrink-0"
            aria-label="收起"
            title="收起"
            data-testid="toggle-computer-v2-diag"
            onClick={() => setExpanded(false)}
          >
            <ChevronUpIcon className="size-4" />
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/25 bg-destructive/8 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {/* 4 Codex-Parity Pillars + Live Score Summary */}
      <div className="grid gap-3 md:grid-cols-4">
        <div className="rounded-lg border bg-background/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <LayersIcon className="size-3.5 text-primary" />
            V1 → V2 综合跃升
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight">
              {report ? `${report.v2_score}` : "-"}
            </span>
            {report && (
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                V1 {report.v1_score} (+{report.delta})
              </span>
            )}
          </div>
        </div>

        <div className="rounded-lg border bg-background/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CrosshairIcon className="size-3.5 text-sky-500" />
            Zoom 2× 亚像素定位
          </div>
          <div className="mt-1 text-sm font-medium">局部放大点击 · ≤1px</div>
          <div className="text-xs text-muted-foreground">
            320×320 裁切放大与原点回映
          </div>
        </div>

        <div className="rounded-lg border bg-background/60 p-3">
          <div className="text-xs text-muted-foreground">单轮动作批处理</div>
          <div className="mt-1 text-sm font-medium">单轮批量动作 (至多 6 步)</div>
          <div className="text-xs text-muted-foreground">
            表单输入/快捷键单轮吞吐 ↑4×
          </div>
        </div>

        <div className="rounded-lg border bg-background/60 p-3">
          <div className="text-xs text-muted-foreground">视觉变化检测 + 技能沉淀</div>
          <div className="mt-1 text-sm font-medium">局部变化比对 + 技能复用</div>
          <div className="text-xs text-muted-foreground">
            点击无变化自动触发纠偏提示
          </div>
        </div>
      </div>

      {/* Interactive 3-Tier Execution Router Preview */}
      <div className="flex flex-col gap-2.5 rounded-lg border bg-background/50 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium">
            三层执行路由实时预演（避免盲目像素点击）
          </span>
          <div className="flex flex-wrap gap-1.5">
            {_ROUTE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setProbeGoal(preset.goal);
                  void handleRoutePreview(preset.goal);
                }}
                className="rounded-md border bg-background px-2 py-0.5 text-micro text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-2">
          <Input
            value={probeGoal}
            onChange={(e) => setProbeGoal(e.target.value)}
            placeholder="输入任意桌面或自动化任务目标，查看推荐执行层级..."
            className="h-8 text-xs"
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={routing || !probeGoal.trim()}
            onClick={() => void handleRoutePreview(probeGoal)}
          >
            {routing ? "分析中..." : "路由检测"}
          </Button>
        </div>

        {routePreview && (
          <div className="flex flex-col gap-1.5 rounded-md border bg-background/70 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className={
                  _TIER_BADGE_STYLES[routePreview.tier] ??
                  "border-border bg-muted text-foreground"
                }
              >
                {routePreview.label}
              </Badge>
              <span className="font-mono text-micro text-muted-foreground">
                tools: {routePreview.preferred_tools.join(" · ")}
              </span>
            </div>
            <p className="text-muted-foreground">{routePreview.rationale}</p>
          </div>
        )}
      </div>

      {/* 6-Scenario Benchmark Scorecard */}
      {report && (
        <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-3">
          {report.scenarios.map((item) => (
            <div
              key={item.id}
              className="flex flex-col justify-between gap-2 rounded-lg border bg-background/60 p-3 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium text-foreground">{item.title}</div>
                  <div className="text-micro text-muted-foreground">
                    {item.codex_pillar}
                  </div>
                </div>
                {item.passed ? (
                  <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
                ) : (
                  <XCircleIcon className="size-4 shrink-0 text-destructive" />
                )}
              </div>

              <div className="space-y-1 rounded-md bg-muted/40 px-2.5 py-2 text-micro">
                <div className="text-muted-foreground">
                  <span className="font-medium">V1:</span> {item.v1_baseline}
                </div>
                <div className="font-medium text-emerald-600 dark:text-emerald-400">
                  <span>V2:</span> {item.v2_result}
                </div>
              </div>

              <div className="text-micro text-muted-foreground">{item.detail}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
