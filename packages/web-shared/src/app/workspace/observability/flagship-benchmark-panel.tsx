import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  CopyIcon,
  Loader2Icon,
  PlayIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";

export interface FlagshipPillarCatalogItem {
  id: string;
  title: string;
  subtitle: string;
}

export interface FlagshipPillarResult {
  id: string;
  title: string;
  subtitle: string;
  passed: boolean;
  passed_checks: number;
  total_checks: number;
  score: number;
  grade: string;
  duration_ms: number;
  highlights: string[];
}

export interface FlagshipBenchmarkSnapshot {
  has_run: boolean;
  schema: string;
  suite: string;
  overall_passed: boolean;
  overall_score: number;
  grade: string;
  passed_pillars: number;
  total_pillars: number;
  passed_checks: number;
  total_checks: number;
  total_duration_ms: number;
  ran_at: number | null;
  pillars: FlagshipPillarResult[];
  catalog?: FlagshipPillarCatalogItem[];
  markdown?: string;
}

export function FlagshipBenchmarkPanel() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["observability", "flagship-benchmark"],
    queryFn: () =>
      untypedApi.get<FlagshipBenchmarkSnapshot>(
        "/api/observability/flagship-benchmark",
        {
          baseUrl: getBackendBaseURL(),
          reason: "Load Echo AI 4-pillar flagship benchmark scorecard",
        },
      ),
    retry: false,
  });

  const runMutation = useMutation({
    mutationFn: () =>
      untypedApi.post<FlagshipBenchmarkSnapshot>(
        "/api/observability/flagship-benchmark/run",
        {
          baseUrl: getBackendBaseURL(),
          reason: "Execute unified 4-pillar Echo AI flagship benchmark",
        },
      ),
    onSuccess: (snapshot) => {
      qc.setQueryData(["observability", "flagship-benchmark"], snapshot);
      toast.success(
        `4 维标杆评测完成：${snapshot.passed_pillars}/${snapshot.total_pillars} 维度通过 · ${snapshot.overall_score} 分 (${snapshot.grade})`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "运行 4 维标杆评测失败");
    },
  });

  const snap = query.data;
  const catalog = snap?.catalog ?? [];

  const handleCopyMarkdown = async () => {
    if (!snap?.markdown) return;
    try {
      await navigator.clipboard.writeText(snap.markdown);
      toast.success("已复制 Markdown 评测报告");
    } catch {
      toast.error("复制失败，请检查剪贴板权限");
    }
  };

  return (
    <section
      data-testid="flagship-benchmark-panel"
      aria-label="Echo 全栈 4 维标杆评测"
      className="workspace-panel space-y-3 px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheckIcon
              className="size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <h2 className="text-base font-semibold">全栈 4 维标杆评测</h2>
            {snap?.has_run ? (
              <Badge
                variant={snap.overall_passed ? "default" : "destructive"}
                data-testid="flagship-benchmark-grade"
                className="font-mono text-xs"
              >
                {snap.passed_pillars}/{snap.total_pillars} 维度 ·{" "}
                {snap.passed_checks}/{snap.total_checks} 项通过 ·{" "}
                {snap.overall_score} 分 ({snap.grade})
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-xs">
                待运行全栈验证
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            一键复现多文件 SWE 重构、Computer Use V2 桌面操控、多智能体记忆治理与安全护栏 4 维确定性实测。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {snap?.has_run && snap.markdown ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="btn-copy-flagship-markdown"
              onClick={() => void handleCopyMarkdown()}
            >
              <CopyIcon className="mr-1.5 size-3.5" />
              复制报告
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            data-testid="btn-run-flagship-benchmark"
            disabled={runMutation.isPending}
            onClick={() => runMutation.mutate()}
          >
            {runMutation.isPending ? (
              <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <PlayIcon className="mr-1.5 size-3.5" />
            )}
            运行 4 维标杆评测
          </Button>
        </div>
      </div>

      {query.isPending ? (
        <p className="text-xs text-muted-foreground">正在读取标杆基线…</p>
      ) : snap?.has_run && snap.pillars.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {snap.pillars.map((pillar) => (
            <div
              key={pillar.id}
              data-testid={`flagship-pillar-${pillar.id}`}
              className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-background/70 p-3 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {pillar.passed ? (
                    <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
                  ) : (
                    <XCircleIcon className="size-4 shrink-0 text-destructive" />
                  )}
                  <span className="truncate font-medium text-foreground">
                    {pillar.title}
                  </span>
                </div>
                <Badge
                  variant={pillar.passed ? "secondary" : "destructive"}
                  className="shrink-0 font-mono text-micro"
                >
                  {pillar.passed_checks}/{pillar.total_checks} · {pillar.grade}
                </Badge>
              </div>
              <p className="truncate text-micro text-muted-foreground">
                {pillar.highlights[0] ?? pillar.subtitle}
              </p>
              <div className="flex items-center justify-between text-micro text-muted-foreground/85 font-mono">
                <span>得分 {pillar.score}</span>
                <span>{pillar.duration_ms.toFixed(0)} ms</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">
          {catalog.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {catalog.map((item) => (
                <div
                  key={item.id}
                  className="min-w-0 rounded-md border border-border/70 bg-background/60 px-2.5 py-2"
                >
                  <div className="truncate font-medium text-foreground">
                    {item.title}
                  </div>
                  <div className="truncate text-micro text-muted-foreground">
                    {item.subtitle}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          <p>
            点击右上角「运行 4 维标杆评测」即可离线执行全部实测并生成可复制的 Markdown 证据卡。
          </p>
        </div>
      )}
    </section>
  );
}
