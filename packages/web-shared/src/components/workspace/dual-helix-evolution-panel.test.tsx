import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type * as AgentsHooksModule from "@/core/agents/hooks";
import {
  approveCandidateShadow,
  getCodexGapReport,
  getDualHelixEvidence,
  getDualHelixShadowStatus,
  getEvolutionCandidates,
  queueDualHelixShadowRun,
  registerCandidateCanary,
  rejectEvolutionCandidate,
  rollbackEvolutionCandidate,
  runDeepEvolve,
  runDeepReflect,
} from "@/core/evolution/api";
import type * as EvolutionHooksModule from "@/core/evolution/hooks";
import { forgetRule, kickReflection } from "@/core/observability/api";
import { renderWithProviders } from "@/test/harness";

import { DualHelixEvolutionPanel } from "./dual-helix-evolution-panel";

vi.mock("@/core/agents/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof AgentsHooksModule>();
  return {
    ...actual,
    useAgents: () => ({
      agents: [
        {
          name: "coder",
          display_name: "Kane",
          description: "Code engineer",
          model: null,
          tool_groups: null,
        },
      ],
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    }),
  };
});

vi.mock("@/core/observability/api", () => ({
  getEvolutionStatus: vi.fn(async () => ({
    enabled: true,
    rules_count: 1,
    memories_count: 1,
    rules_lines: ["[verify] Always inspect diff before replying"],
    memories_lines: ["User prefers concise verification summaries"],
    trajectories: { total: 4, react_loop: 3, react_loop_failures: 1 },
  })),
  kickReflection: vi.fn(async () => ({
    rule_extractor: { rules: 1 },
    memory: { memories: 1 },
  })),
  forgetRule: vi.fn(async () => ({ dropped: "rule", remaining: 0 })),
  forgetMemory: vi.fn(async () => ({ dropped: "memory", remaining: 0 })),
}));

vi.mock("@/core/evolution/api", () => ({
  getCodexGapReport: vi.fn(async () => ({
    ok: true,
    schema: "echo.codex_gap_report.v1",
    parity_score: 0.9,
    advantage_score: 0.8,
    combined_score: 0.85,
    verdict: "differentiated",
    capabilities: [
      {
        id: "loop",
        area: "codex_parity",
        title: "Execution loop",
        why: "baseline",
        score: 0.7,
        target_score: 0.9,
        status: "gap",
        next_actions: ["Promote verified repair policy"],
      },
    ],
  })),
  getAgentBenchmarkReport: vi.fn(async () => ({
    ok: true,
    schema: "echo.agent_benchmark.v1",
    score: 0.75,
    passed: 9,
    total: 12,
    ready: false,
    cases: [],
  })),
  getFitness: vi.fn(async (agentId: string) => ({
    ok: true,
    agent_id: agentId,
    ts: "2026-11-23T00:00:00Z",
    l1: {
      score: 0.85,
      trend: "improving",
      success_rate: 0.8,
      avg_rounds: 3,
    },
    l2: null,
    governance: { score: 1, penalty: 0, reasons: [] },
    combined: 0.85,
    verdict: "healthy",
  })),
  getDrift: vi.fn(async (agentId: string) => ({
    ok: true,
    agent_id: agentId,
    ts: "2026-11-23T00:00:00Z",
    has_drift: false,
    max_severity: "none",
    events: [],
  })),
  getDualHelixEvidence: vi.fn(async () => ({
    ok: true,
    schema: "echo.dual_helix_evidence.v1",
    paired_count: 3,
    unpaired_count: 1,
    echo_wins: 2,
    codex_wins: 1,
    ties: 0,
    echo_win_rate: 0.667,
    evidence_quality: "controlled_same_task",
    controlled: {
      ok: true,
      schema: "echo.evolution.pair_evidence.v1",
      generated_at: "2026-08-25T00:00:00Z",
      trial_count: 6,
      paired_count: 3,
      pairable_key_count: 3,
      unpaired_key_count: 0,
      echo_wins: 2,
      codex_wins: 1,
      ties: 0,
      excluded: {
        infrastructure_failed: 0,
        incomplete: 0,
        hard_gate_failed: 0,
        duplicate_engine_trial: 0,
      },
      primary_metric: "quality",
      pairs: [],
    },
    strands: {
      echo: { samples: 4, successes: 3, success_rate: 0.75 },
      codex: { samples: 3, successes: 2, success_rate: 0.667 },
    },
    pairs: [],
  })),
  getDualHelixShadowStatus: vi.fn(async () => ({
    ok: true,
    enabled: true,
    isolation: "bounded_snapshot_read_only",
    runs: [],
  })),
  setDualHelixShadowEnabled: vi.fn(async (enabled: boolean) => ({
    ok: true,
    enabled,
    runs: [],
  })),
  queueDualHelixShadowRun: vi.fn(async () => ({
    run_id: "shadow_1",
    goal: "Audit auth edge cases",
    primary_engine: "echo",
    shadow_engine: "codex",
    status: "queued",
    created_at: "2026-11-23T00:00:00Z",
  })),
  getGeneLockSummary: vi.fn(async () => ({
    maturity_level: 2,
    mode: "dev",
    panic: { active: false, reason: "" },
  })),
  runDeepReflect: vi.fn(async () => ({
    ok: true,
    verdict: {
      overall_score: 84,
      trend: "improving",
      action: "add_lesson",
      action_detail: "Run vitest before replying",
    },
    scores_count: 4,
  })),
  runDeepEvolve: vi.fn(async ({ dry_run }: { dry_run?: boolean }) => ({
    ok: true,
    rounds_run: 1,
    dry_run: Boolean(dry_run),
    candidates: dry_run
      ? []
      : [
          {
            candidate_id: "cand_new",
            gene_type: "role",
            scope: "agent.general.soul",
            proposer: "deep_evolve",
            status: "proposed",
            role_id: "general",
            task_domain: "general",
            risk_level: "low",
            hard_gate_passed: true,
            hard_gate_results: { holdout: true },
            metric_vector: {},
            experiment_ids: [],
            metadata: {},
            deployment_key: "cand_new:general:general:default",
            runtime_consumer_ready: true,
            created_at: "2026-11-23T00:00:00Z",
            updated_at: "2026-11-23T00:00:00Z",
          },
        ],
  })),
  approveCandidateShadow: vi.fn(async () => ({
    ok: true,
    candidate: {
      candidate_id: "cand_proposed",
      status: "shadow",
    },
  })),
  rejectEvolutionCandidate: vi.fn(async () => ({
    ok: true,
    candidate: {
      candidate_id: "cand_proposed",
      status: "rejected",
    },
  })),
  registerCandidateCanary: vi.fn(async () => ({})),
  rollbackEvolutionCandidate: vi.fn(async () => ({})),
  getEvolutionCandidates: vi.fn(async () => ({
    ok: true,
    schema: "echo.evolution.candidate_list.v1",
    total: 4,
    by_status: { proposed: 1, shadow: 1, canary: 1, rejected: 0 },
    by_gene_type: { role: 1, skill: 1, routing: 1, prompt: 1 },
    candidates: [
      {
        candidate_id: "cand_proposed",
        gene_type: "role",
        scope: "agent.general.soul",
        proposer: "deep_evolve",
        status: "proposed",
        role_id: "general",
        task_domain: "general",
        risk_level: "low",
        hard_gate_passed: true,
        hard_gate_results: { holdout: true },
        metric_vector: { quality: 0.88 },
        experiment_ids: [],
        patch: {
          op: "append_lesson",
          tag: "testing",
          value: "Verify unit tests after edits",
        },
        source_failures: ["missing vitest run"],
        metadata: {},
        deployment_key: "cand_proposed:general:general:default",
        runtime_consumer_ready: true,
        created_at: "2026-08-25T00:00:00Z",
        updated_at: "2026-08-25T00:00:00Z",
      },
      {
        candidate_id: "cand_routing",
        gene_type: "routing",
        scope: "planner.routing:general",
        proposer: "gepa",
        status: "shadow",
        role_id: "general",
        task_domain: "planner",
        risk_level: "medium",
        hard_gate_passed: true,
        hard_gate_results: { native_replay: true },
        metric_vector: { quality: 0.8 },
        experiment_ids: [],
        metadata: {},
        deployment_key: "cand_routing:general:planner:default",
        runtime_consumer_ready: false,
        created_at: "2026-08-25T00:00:00Z",
        updated_at: "2026-08-25T00:00:00Z",
      },
      {
        candidate_id: "cand_skill",
        gene_type: "skill",
        scope: "skill.governed-flow",
        proposer: "skill_forge",
        status: "canary",
        role_id: "general",
        task_domain: "workflow",
        risk_level: "medium",
        hard_gate_passed: true,
        hard_gate_results: { replay: true },
        metric_vector: { quality: 0.9 },
        experiment_ids: ["exp-1"],
        metadata: {},
        deployment_key: "cand_skill:general:workflow:default",
        runtime_consumer_ready: true,
        created_at: "2026-08-25T00:00:00Z",
        updated_at: "2026-08-25T00:00:00Z",
        canary: {
          skill_name: "skill.governed-flow",
          phase: "canary_25",
          sample_count: 12,
          success_count: 11,
          failure_count: 1,
          current_rate: 0.917,
        },
      },
      {
        candidate_id: "cand_shadow_ready",
        gene_type: "prompt",
        scope: "planner.prompt:general",
        proposer: "gepa",
        status: "shadow",
        role_id: "general",
        task_domain: "planner",
        risk_level: "low",
        hard_gate_passed: true,
        hard_gate_results: { replay: true },
        metric_vector: { quality: 0.85 },
        experiment_ids: [],
        metadata: {},
        deployment_key: "cand_shadow_ready:general:planner:default",
        runtime_consumer_ready: true,
        created_at: "2026-08-25T00:00:00Z",
        updated_at: "2026-08-25T00:00:00Z",
      },
    ],
  })),
}));

vi.mock("@/core/coder/api", () => ({
  coderUpstreamUpdateQueryKey: ["coder", "upstream-update"],
  getCoderUpstreamUpdate: vi.fn(async () => ({
    current_version: "0.145.0",
    latest_version: "0.150.0",
    update_available: true,
  })),
}));

vi.mock("@/core/evolution/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof EvolutionHooksModule>();
  return {
    ...actual,
    useEvolutionStory: () => ({
      data: {
        has_real_change: true,
        observed_task_count: 5,
        durable_change_count: 2,
        rule_count: 1,
        memory_count: 1,
        skill_count: 0,
        changes: [],
        observations: [
          {
            task_id: "t1",
            thread_id: "th1",
            title: "修复工作台路由测试",
            timestamp: "2026-11-23T00:00:00Z",
            status: "completed",
            success: true,
            step_count: 3,
            tools: ["vitest"],
            learning_points: ["运行定向 vitest 确认无回归"],
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }),
    useLedger: () => ({
      isFetching: false,
      refetch: vi.fn(),
      data: {
        total: 2,
        records: [
          {
            id: "one",
            description: 'react_failed: {"additionalDetails":{"trace":"secret"}}',
            proposer: "echo",
            status: "proposed",
          },
          {
            id: "two",
            description: "turn_success | goal=整理本周反馈",
            proposer: "echo",
            status: "accepted",
          },
        ],
      },
    }),
  };
});

describe("DualHelixEvolutionPanel", () => {
  it("prioritizes plain-language growth progress, allows summarize/propose & forget, and collapses diagnostics", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DualHelixEvolutionPanel />, { locale: "zh-CN" });

    expect(
      await screen.findByRole("heading", { name: "AI 成长进度" }),
    ).toBeInTheDocument();
    expect(screen.getByText("观察日常任务")).toBeInTheDocument();
    expect(screen.getByText("提炼实用经验")).toBeInTheDocument();
    expect(screen.getByText("审核后安全生效")).toBeInTheDocument();
    expect(
      await screen.findByText("[verify] Always inspect diff before replying"),
    ).toBeInTheDocument();

    // Diagnostics drawer is collapsed by default; expand to inspect observations, ledger & baseline
    const diagnostics = screen.getByTestId("evolution-diagnostics-drawer");
    expect(diagnostics).not.toHaveAttribute("open");
    await user.click(within(diagnostics).getByText(/查看详细运行记录与开发者诊断/));
    expect(diagnostics).toHaveAttribute("open");

    expect(within(diagnostics).getByText("修复工作台路由测试")).toBeInTheDocument();
    expect(
      within(diagnostics).getByText("任务执行失败 · 内部错误详情已收起"),
    ).toBeInTheDocument();
    expect(
      within(diagnostics).getByText("任务完成 · 整理本周反馈"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/additionalDetails/)).not.toBeInTheDocument();

    const baseline = screen.getByTestId("evolution-static-baseline");
    expect(baseline).not.toHaveAttribute("open");
    await user.click(within(baseline).getByText(/静态基线自检/));
    expect(baseline).toHaveAttribute("open");
    expect(
      await within(baseline).findByText("Promote verified repair policy"),
    ).toBeVisible();
    expect(within(baseline).getAllByText("9/12").length).toBeGreaterThanOrEqual(1);

    // Run primary summarize action (deep-reflect + kickReflection)
    await user.click(screen.getByRole("button", { name: "总结近期经验" }));
    await waitFor(() => {
      expect(runDeepReflect).toHaveBeenCalledWith({ agent_id: "general" });
      expect(kickReflection).toHaveBeenCalled();
    });
    expect(
      await screen.findByTestId("evolution-reflect-result"),
    ).toHaveTextContent("表现评分 84/100");

    // Open More menu and generate improvement suggestions
    await user.click(screen.getByRole("button", { name: "更多操作" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "生成改进建议" }),
    );
    await waitFor(() => {
      expect(runDeepEvolve).toHaveBeenCalledWith({
        agent_id: "general",
        dry_run: false,
      });
    });
    expect(
      await screen.findByTestId("evolution-evolve-result"),
    ).toHaveTextContent("新增 1 项待审核建议");

    // Forget rule with confirm dialog
    await user.click(
      screen.getByRole("button", {
        name: "忘记 [verify] Always inspect diff before replying",
      }),
    );
    await user.click(screen.getByRole("button", { name: "忘记" }));
    await waitFor(() => {
      expect(forgetRule).toHaveBeenCalledWith(0);
    });
  });

  it("supports inline diff preview, technical inspection, approval, ignore, trial start, and undo", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DualHelixEvolutionPanel view="candidates" />, {
      locale: "zh-CN",
    });

    const proposedCard = await screen.findByTestId(
      "evolution-candidate-cand_proposed",
    );
    expect(proposedCard).toBeVisible();
    expect(
      within(proposedCard).getByText(/Verify unit tests after edits/),
    ).toBeVisible();

    // Expand technical inspection
    await user.click(
      within(proposedCard).getByRole("button", { name: "查看技术详情" }),
    );
    expect(within(proposedCard).getByText(/missing vitest run/)).toBeVisible();

    // Approve for trial
    await user.click(
      within(proposedCard).getByRole("button", { name: "同意试用" }),
    );
    await user.click(screen.getByRole("button", { name: "同意试用" }));
    await waitFor(() => {
      expect(approveCandidateShadow).toHaveBeenCalledWith("cand_proposed");
    });

    // Routing without runtime consumer stays marked record-only and can be ignored
    const routingCard = screen.getByTestId("evolution-candidate-cand_routing");
    expect(within(routingCard).getByText("仅作记录参考")).toBeVisible();
    await user.click(
      within(routingCard).getByRole("button", { name: "忽略" }),
    );
    await user.click(screen.getByRole("button", { name: "忽略" }));
    await waitFor(() => {
      expect(rejectEvolutionCandidate).toHaveBeenCalledWith("cand_routing");
    });

    // Ready-to-try candidate starts 5% trial
    const shadowReadyCard = screen.getByTestId(
      "evolution-candidate-cand_shadow_ready",
    );
    await user.click(
      within(shadowReadyCard).getByRole("button", { name: "开始小范围试用" }),
    );
    await waitFor(() => {
      expect(registerCandidateCanary).toHaveBeenCalledWith(
        "cand_shadow_ready",
      );
    });

    // Active trial candidate rolls back cleanly
    const skillCard = screen.getByTestId("evolution-candidate-cand_skill");
    await user.click(
      within(skillCard).getByRole("button", { name: "撤回改动" }),
    );
    await user.click(screen.getByRole("button", { name: "撤回改动" }));
    await waitFor(() => {
      expect(rollbackEvolutionCandidate).toHaveBeenCalledWith(
        "cand_skill",
        expect.any(String),
      );
    });
  });

  it("separates load failure from empty state in candidates view and offers retry", async () => {
    const user = userEvent.setup();
    vi.mocked(getEvolutionCandidates).mockRejectedValueOnce(
      new TypeError("Failed to fetch"),
    );

    renderWithProviders(<DualHelixEvolutionPanel view="candidates" />, {
      locale: "zh-CN",
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "改进建议暂时无法加载",
    );
    expect(screen.queryByText(/目前没有待审核的改进建议/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(
      await screen.findByTestId("evolution-candidate-cand_proposed"),
    ).toBeInTheDocument();
  });

  it("lets operators queue a read-only shadow review in experiments view", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DualHelixEvolutionPanel view="experiments" />, {
      locale: "zh-CN",
    });

    expect(
      await screen.findByRole("heading", { name: "双引擎同题对照与只读复核" }),
    ).toBeInTheDocument();

    await user.type(
      screen.getByLabelText("复核任务目标"),
      "Verify rollback atomicity",
    );
    await user.click(screen.getByRole("button", { name: "发起只读复核" }));

    await waitFor(() => {
      expect(queueDualHelixShadowRun).toHaveBeenCalledWith({
        goal: "Verify rollback atomicity",
        primary_engine: "echo",
        primary_output: "",
      });
    });
  });

  it("reports unavailable overview sources honestly without fake zero values", async () => {
    const failure = new TypeError("Failed to fetch");
    vi.mocked(getCodexGapReport).mockRejectedValueOnce(failure);
    vi.mocked(getDualHelixEvidence).mockRejectedValueOnce(failure);
    vi.mocked(getDualHelixShadowStatus).mockRejectedValueOnce(failure);
    vi.mocked(getEvolutionCandidates).mockRejectedValueOnce(failure);

    renderWithProviders(<DualHelixEvolutionPanel />, { locale: "zh-CN" });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "部分实时数据暂时无法加载",
    );
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
  });

  it("displays human-readable health status pill for the selected agent", async () => {
    renderWithProviders(<DualHelixEvolutionPanel />, { locale: "zh-CN" });

    const badge = await screen.findByTestId("evolution-agent-health-strip");
    await waitFor(() => {
      expect(badge).toHaveTextContent("85分");
      expect(badge).toHaveTextContent("健康");
    });
  });
});
