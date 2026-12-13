import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2Icon, Loader2Icon, PlayIcon, SparklesIcon, XCircleIcon } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";

export interface HarnessEvalTaskMeta {
  name: string;
  title: string;
  description: string;
}

export interface HarnessEvalTaskResult {
  name: string;
  passed: boolean;
  pytest_ok: boolean;
  duration_ms: number;
  detail: string;
}

export interface HarnessEvalSnapshot {
  has_run: boolean;
  suite: string;
  total: number;
  passed: number;
  pass_rate: number;
  grade: string;
  total_duration_ms: number;
  ran_at: number | null;
  tasks?: HarnessEvalTaskMeta[];
  results: HarnessEvalTaskResult[];
}

export function HarnessEvalPanel() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["observability", "harness-eval"],
    queryFn: () =>
      untypedApi.get<HarnessEvalSnapshot>("/api/observability/harness-eval", {
        baseUrl: getBackendBaseURL(),
        reason: "Load Echo Native Engine SWE benchmark scorecard",
      }),
    retry: false,
  });

  const runMutation = useMutation({
    mutationFn: () =>
      untypedApi.post<HarnessEvalSnapshot>("/api/observability/harness-eval/run", {
        baseUrl: getBackendBaseURL(),
        reason: "Execute Echo Native Engine deterministic SWE evaluation suite",
      }),
    onSuccess: (snapshot) => {
      qc.setQueryData(["observability", "harness-eval"], snapshot);
      toast.success(
        `SWE 基准回归完成：${snapshot.passed}/${snapshot.total} 通过（评级 ${snapshot.grade}）`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "运行 SWE 基准回归失败");
    },
  });

  const snap = query.data;
  const metaMap = new Map((snap?.tasks ?? []).map((t) => [t.name, t]));

  return (
    <section
      data-testid="harness-eval-panel"
      aria-label="Echo 原生 Harness SWE 基准评测"
      className="workspace-panel space-y-3 px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <SparklesIcon className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold">原生 Harness SWE 基准评测</h2>
            {snap?.has_run ? (
              <Badge
                variant={snap.passed === snap.total ? "default" : "destructive"}
                data-testid="harness-eval-grade"
                className="font-mono text-xs"
              >
                {snap.passed}/{snap.total} 通过 · {Math.round(snap.pass_rate * 100)}% ({snap.grade})
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-xs">
                待运行基准回归
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            使用真实临时多文件仓库与 pytest 子进程验证跨文件签名重构、上下文驱逐、Repo Map 导航与原子回滚。
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          data-testid="btn-run-harness-eval"
          disabled={runMutation.isPending}
          onClick={() => runMutation.mutate()}
        >
          {runMutation.isPending ? (
            <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
          ) : (
            <PlayIcon className="mr-1.5 size-3.5" />
          )}
          运行 SWE 基准回归
        </Button>
      </div>

      {query.isPending ? (
        <p className="text-xs text-muted-foreground">正在读取评测基线…</p>
      ) : snap?.has_run && snap.results.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {snap.results.map((item) => {
            const meta = metaMap.get(item.name);
            return (
              <div
                key={item.name}
                data-testid={`harness-eval-row-${item.name}`}
                className="flex items-start justify-between gap-2 rounded-lg border border-border bg-background/70 p-2.5 text-xs"
              >
                <div className="flex min-w-0 items-start gap-2">
                  {item.passed ? (
                    <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                  ) : (
                    <XCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">
                      {meta?.title ?? item.name}
                    </div>
                    <div className="truncate text-micro text-muted-foreground">
                      {meta?.description ?? item.detail}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-micro text-muted-foreground">
                  {item.duration_ms.toFixed(0)} ms
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
          点击右上角「运行 SWE 基准回归」，可在数秒内对当前代码分支执行 4 项确定性 SWE 基准验证并持久化成绩卡。
        </div>
      )}
    </section>
  );
}
