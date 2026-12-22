import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  DnaIcon,
  Loader2Icon,
  PlayIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";

export interface RsiHardGate {
  schema: string;
  passed: boolean;
  composite_score: number;
  grade: string;
  reason: string;
  memory_passed: number;
  memory_total: number;
  memory_pass_rate: number;
  swe_has_run: boolean;
  swe_passed: number;
  swe_total: number;
  swe_pass_rate: number | null;
}

export interface RsiProposal {
  proposal_id: string;
  kind: string;
  description: string;
  status: string;
  proposer: string;
  ts: string;
  fitness_before: number | null;
  fitness_after: number | null;
  proposed_rule: string;
  memory_fact_id?: string;
}

export interface HarnessSquaredComponentStat {
  proposed: number;
  adopted: number;
  promoted: number;
  rolled_back: number;
}

export interface HarnessSquaredSummary {
  schema: string;
  version: number;
  total_cycles: number;
  adopted_count: number;
  rejected_count: number;
  component_stats: Record<string, HarnessSquaredComponentStat>;
  meta_lessons?: string[];
}

export interface RsiSnapshot {
  schema: string;
  hard_gate: RsiHardGate;
  dual_helix: {
    paired_count: number;
    echo_wins: number;
    codex_wins: number;
    ties: number;
  };
  counts: {
    total: number;
    proposed: number;
    applied: number;
    rolled_back: number;
    samples: number;
  };
  proposals: RsiProposal[];
  harness_squared?: HarnessSquaredSummary | null;
}

const HARNESS2_COMPONENTS: readonly string[] = [
  "system_prompt",
  "guardrails",
  "memory",
  "tool_guidance",
  "subagents",
  "skills",
  "scripts",
  "plugins",
];

const HARNESS2_COMPONENT_LABELS: Record<string, string> = {
  system_prompt: "Prompt",
  guardrails: "Guardrails",
  memory: "Memory",
  tool_guidance: "Tool",
  subagents: "Subagents",
  skills: "Skills",
  scripts: "Scripts",
  plugins: "Plugins",
};

const KIND_LABELS: Record<string, string> = {
  dual_helix_distill: "双螺旋蒸馏",
  failure_guard_rule: "失败模式防护",
  memory_consolidation: "记忆巩固整理",
};

const STATUS_LABELS: Record<string, string> = {
  proposed: "待验证晋升",
  applied: "已晋升至 L0 记忆",
  rolled_back: "已回滚",
  rejected: "已拒绝",
};

export interface HarnessSquaredRunSummary {
  mode: string;
  probe_mode?: string;
  proposer_mode?: string;
  reference_trace: { error_count: number; verification_passed: boolean };
  final_trace: { error_count: number; verification_passed: boolean };
  composed_patches: Array<{ component: string; kind: string; scope: string; rationale: string }>;
  registered_candidate_ids: string[];
  duration_ms: number;
}

export function RsiEvolutionPanel() {
  const qc = useQueryClient();
  const [h2Goal, setH2Goal] = useState("Verify multi-step task workflow");
  const [h2Domain, setH2Domain] = useState<"general" | "coding" | "desktop" | "office">("general");
  const [h2UseShadow, setH2UseShadow] = useState(false);
  const [h2UseLlmProposer, setH2UseLlmProposer] = useState(false);
  const [lastH2Run, setLastH2Run] = useState<HarnessSquaredRunSummary | null>(null);

  const rsiQuery = useQuery({
    queryKey: ["observability", "rsi"],
    queryFn: () =>
      untypedApi.get<RsiSnapshot>("/api/observability/rsi", {
        baseUrl: getBackendBaseURL(),
        reason: "Load Echo Closed-Loop RSI snapshot",
      }),
    retry: false,
  });

  const seedMutation = useMutation({
    mutationFn: () =>
      untypedApi.post<{ snapshot: RsiSnapshot }>(
        "/api/observability/rsi/seed-demo",
        {
          baseUrl: getBackendBaseURL(),
          reason: "Seed Dual-Helix Echo vs Codex sample pair",
        },
      ),
    onSuccess: (res) => {
      if (res?.snapshot) qc.setQueryData(["observability", "rsi"], res.snapshot);
      toast.success("已注入 Dual-Helix Echo↔Codex 对拍样本");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "生成样本失败");
    },
  });

  const cycleMutation = useMutation({
    mutationFn: () =>
      untypedApi.post<{
        new_proposals_count: number;
        snapshot: RsiSnapshot;
      }>("/api/observability/rsi/cycle", {
        body: { dry_run: false, auto_promote: false, run_swe: false },
        baseUrl: getBackendBaseURL(),
        reason: "Run Echo RSI proposal synthesis cycle",
      }),
    onSuccess: (res) => {
      if (res?.snapshot) qc.setQueryData(["observability", "rsi"], res.snapshot);
      toast.success(
        res.new_proposals_count > 0
          ? `RSI 进化周期完成：新生成 ${res.new_proposals_count} 条可验证进化提案`
          : "RSI 进化周期完成：暂无新增可提取提案",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "执行 RSI 进化周期失败");
    },
  });

  const promoteMutation = useMutation({
    mutationFn: (proposalId: string) =>
      untypedApi.post<{ snapshot: RsiSnapshot }>(
        `/api/observability/rsi/proposals/${encodeURIComponent(proposalId)}/promote`,
        {
          body: { promote_to_l0: true, run_swe: false },
          baseUrl: getBackendBaseURL(),
          reason: "Validate hard gate and promote RSI proposal to Memory L0",
        },
      ),
    onSuccess: (res) => {
      if (res?.snapshot) qc.setQueryData(["observability", "rsi"], res.snapshot);
      void qc.invalidateQueries({ queryKey: ["memory"] });
      toast.success("已通过双硬基准校验并晋升至 L0 长期记忆");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "RSI 晋升失败");
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: (proposalId: string) =>
      untypedApi.post<{ snapshot: RsiSnapshot }>(
        `/api/observability/rsi/proposals/${encodeURIComponent(proposalId)}/rollback`,
        {
          baseUrl: getBackendBaseURL(),
          reason: "Rollback promoted RSI proposal from Memory L0",
        },
      ),
    onSuccess: (res) => {
      if (res?.snapshot) qc.setQueryData(["observability", "rsi"], res.snapshot);
      void qc.invalidateQueries({ queryKey: ["memory"] });
      toast.success("已从 L0 记忆撤回并回滚该 RSI 提案");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "RSI 回滚失败");
    },
  });

  const harness2Mutation = useMutation({
    mutationFn: (mode: "parallel" | "sequential") =>
      untypedApi.post<
        HarnessSquaredRunSummary & {
          ok: boolean;
          improvement_harness: HarnessSquaredSummary;
        }
      >("/api/observability/rsi/harness2/run", {
        body: {
          goal: h2Goal.trim() || "Verify multi-step task workflow",
          task_domain: h2Domain,
          mode,
          k: 2,
          dry_run: false,
          use_shadow: h2UseShadow,
          use_llm_proposer: h2UseLlmProposer,
        },
        baseUrl: getBackendBaseURL(),
        reason: `Run Harness² ${mode} recursive optimization`,
      }),
    onSuccess: (res, mode) => {
      setLastH2Run(res);
      void qc.invalidateQueries({ queryKey: ["observability", "rsi"] });
      toast.success(
        `Harness² ${mode === "parallel" ? "并行" : "串行"}递归完成：合成 ${
          res.composed_patches?.length ?? 0
        } 项补丁，入库 ${res.registered_candidate_ids?.length ?? 0} 条候选`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "执行 Harness² 递归失败");
    },
  });

  const snap = rsiQuery.data;
  const gate = snap?.hard_gate;
  const dual = snap?.dual_helix;
  const proposals = snap?.proposals ?? [];
  const h2 = snap?.harness_squared ?? null;
  const h2Lessons = h2?.meta_lessons?.slice(-2) ?? [];

  return (
    <section
      data-testid="rsi-evolution-panel"
      aria-label="Echo RSI 闭环自进化中心"
      className="workspace-panel space-y-3 px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <DnaIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">Echo 闭环 RSI 自进化引擎</h3>
            {gate ? (
              <Badge
                variant={gate.passed ? "default" : "destructive"}
                className="gap-1 text-micro"
              >
                <ShieldCheckIcon className="size-3" />
                {gate.passed
                  ? `硬基准闸门通过 (${gate.grade})`
                  : "硬基准拦截中"}
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {gate
              ? `Memory V2.5：${gate.memory_passed}/${gate.memory_total} · SWE：${
                  gate.swe_has_run
                    ? `${gate.swe_passed}/${gate.swe_total}`
                    : "按快照"
                } · Dual-Helix 配对 ${dual?.paired_count ?? 0}（Echo 胜 ${
                  dual?.echo_wins ?? 0
                } / Codex 胜 ${dual?.codex_wins ?? 0}）`
              : "正在加载 RSI 进化状态与硬基准闸门……"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="btn-seed-rsi-dual-helix"
            disabled={seedMutation.isPending}
            onClick={() => seedMutation.mutate()}
          >
            <SparklesIcon className="mr-1.5 size-3.5" />
            生成对拍样本
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="btn-run-rsi-cycle"
            disabled={cycleMutation.isPending}
            onClick={() => cycleMutation.mutate()}
          >
            {cycleMutation.isPending ? (
              <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <PlayIcon className="mr-1.5 size-3.5" />
            )}
            执行 RSI 进化周期
          </Button>
        </div>
      </div>

      {snap ? (
        <div className="flex flex-wrap items-center gap-3 text-micro text-muted-foreground">
          <span>执行样本：{snap.counts.samples}</span>
          <span>待审批提案：{snap.counts.proposed}</span>
          <span>已晋升 L0：{snap.counts.applied}</span>
          <span>已回滚：{snap.counts.rolled_back}</span>
        </div>
      ) : null}

      <div
        data-testid="harness2-control-card"
        className="space-y-2 rounded-lg border border-border/70 bg-muted/15 p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-foreground">
              Harness² 双层递归优化
            </span>
            <Badge variant="outline" className="font-mono text-micro">
              v{h2?.version ?? 0}
            </Badge>
            <span className="text-micro text-muted-foreground">
              周期 {h2?.total_cycles ?? 0} · 采纳 {h2?.adopted_count ?? 0} · 拒绝{" "}
              {h2?.rejected_count ?? 0}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-micro"
              data-testid="btn-harness2-parallel"
              disabled={harness2Mutation.isPending}
              onClick={() => harness2Mutation.mutate("parallel")}
            >
              {harness2Mutation.isPending ? (
                <Loader2Icon className="mr-1 size-3 animate-spin" />
              ) : (
                <PlayIcon className="mr-1 size-3" />
              )}
              并行递归 (Parallel)
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-micro"
              data-testid="btn-harness2-sequential"
              disabled={harness2Mutation.isPending}
              onClick={() => harness2Mutation.mutate("sequential")}
            >
              {harness2Mutation.isPending ? (
                <Loader2Icon className="mr-1 size-3 animate-spin" />
              ) : (
                <SparklesIcon className="mr-1 size-3" />
              )}
              串行深化 (Sequential)
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-micro">
          <input
            type="text"
            value={h2Goal}
            onChange={(e) => setH2Goal(e.target.value)}
            data-testid="input-harness2-goal"
            placeholder="输入待优化的任务目标…"
            aria-label="Harness² 优化目标"
            className="h-7 min-w-52 flex-1 rounded-md border border-border/70 bg-background/90 px-2.5 text-xs text-foreground outline-none focus:border-primary/60"
          />
          <select
            value={h2Domain}
            onChange={(e) => {
              const v = e.target.value;
              if (
                v === "general" ||
                v === "coding" ||
                v === "desktop" ||
                v === "office"
              ) {
                setH2Domain(v);
              }
            }}
            data-testid="select-harness2-domain"
            aria-label="Harness² 任务域"
            className="h-7 rounded-md border border-border/70 bg-background/90 px-2 text-xs text-foreground outline-none focus:border-primary/60"
          >
            <option value="general">general</option>
            <option value="coding">coding</option>
            <option value="desktop">desktop</option>
            <option value="office">office</option>
          </select>
          <label className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground">
            <input
              type="checkbox"
              checked={h2UseShadow}
              onChange={(e) => setH2UseShadow(e.target.checked)}
              data-testid="toggle-harness2-shadow"
              className="size-3.5 accent-primary"
            />
            <span>隔离影子快照 (Shadow)</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground">
            <input
              type="checkbox"
              checked={h2UseLlmProposer}
              onChange={(e) => setH2UseLlmProposer(e.target.checked)}
              data-testid="toggle-harness2-llm"
              className="size-3.5 accent-primary"
            />
            <span>LLM 提案 (Proposer)</span>
          </label>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {HARNESS2_COMPONENTS.map((comp) => {
            const stat = h2?.component_stats?.[comp];
            const adopted = stat?.adopted ?? 0;
            const promoted = stat?.promoted ?? 0;
            return (
              <Badge
                key={comp}
                variant={promoted > 0 || adopted > 0 ? "secondary" : "outline"}
                className="font-mono text-micro"
              >
                {HARNESS2_COMPONENT_LABELS[comp] ?? comp}: {adopted}/{promoted}
              </Badge>
            );
          })}
        </div>

        {lastH2Run ? (
          <div
            data-testid="harness2-last-run"
            className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/8 px-2.5 py-1.5 text-micro"
          >
            <Badge variant="outline" className="font-mono text-micro">
              {lastH2Run.mode} · {lastH2Run.probe_mode ?? "deterministic"} /{" "}
              {lastH2Run.proposer_mode ?? "deterministic"}
            </Badge>
            <span>
              错误：{lastH2Run.reference_trace.error_count} →{" "}
              {lastH2Run.final_trace.error_count}
            </span>
            <Badge
              variant={lastH2Run.final_trace.verification_passed ? "default" : "secondary"}
              className="text-micro"
            >
              {lastH2Run.final_trace.verification_passed ? "已验证通过" : "待验证"}
            </Badge>
            <span className="text-muted-foreground">
              合成：{lastH2Run.composed_patches.map((p) => p.component).join(", ") || "无"}（
              {lastH2Run.duration_ms.toFixed(1)}ms）
            </span>
          </div>
        ) : null}

        {h2Lessons.length > 0 ? (
          <div className="space-y-1 border-t border-border/50 pt-2 text-micro text-muted-foreground">
            {h2Lessons.map((lesson, idx) => (
              <p key={idx} className="line-clamp-1">
                · {lesson}
              </p>
            ))}
          </div>
        ) : null}
      </div>

      {proposals.length === 0 ? (
        <div className="rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
          暂无进化提案；可点击「生成对拍样本」并「执行 RSI 进化周期」，验证从 Codex 胜出轨迹自动蒸馏规则并经双硬基准晋升至 L0 长期记忆。
        </div>
      ) : (
        <div className="grid gap-2 md:grid-cols-2">
          {proposals.slice(0, 6).map((p) => {
            const isApplied = p.status === "applied";
            const isRolledBack = p.status === "rolled_back";
            return (
              <div
                key={p.proposal_id}
                data-testid={`rsi-proposal-card-${p.proposal_id}`}
                data-rsi-status={p.status}
                className="flex flex-col justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 p-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline" className="text-micro">
                        {KIND_LABELS[p.kind] ?? p.kind}
                      </Badge>
                      <Badge
                        variant={isApplied ? "default" : "secondary"}
                        className="text-micro"
                      >
                        {STATUS_LABELS[p.status] ?? p.status}
                      </Badge>
                    </div>
                    <span className="font-mono text-micro text-muted-foreground">
                      {p.proposal_id}
                    </span>
                  </div>
                  <p className="font-medium text-foreground">{p.description}</p>
                  <p className="rounded bg-background/80 px-2 py-1 text-micro text-muted-foreground">
                    {p.proposed_rule}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {p.status === "proposed" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-micro"
                      data-testid={`btn-rsi-promote-${p.proposal_id}`}
                      disabled={promoteMutation.isPending}
                      onClick={() => promoteMutation.mutate(p.proposal_id)}
                    >
                      <CheckCircle2Icon className="mr-1 size-3" />
                      验证并晋升
                    </Button>
                  ) : null}
                  {isApplied ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2.5 text-micro text-amber-600 hover:text-amber-700"
                      data-testid={`btn-rsi-rollback-${p.proposal_id}`}
                      disabled={rollbackMutation.isPending}
                      onClick={() => rollbackMutation.mutate(p.proposal_id)}
                    >
                      <RotateCcwIcon className="mr-1 size-3" />
                      一键回滚
                    </Button>
                  ) : null}
                  {isRolledBack ? (
                    <span className="text-micro text-muted-foreground">
                      已从 L0 撤回
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
