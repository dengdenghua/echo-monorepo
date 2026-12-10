import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { AgentOperatorPanel } from "./agent-operator-panel";
import {
  resetCoreOperatorMocks,
  type OperatorMockRecord,
} from "./agent-operator-panel.test-helpers";
import { resetExtendedOperatorMocks } from "./agent-operator-panel.replay-mocks.test-helpers";

const api = vi.hoisted(() => ({
  E2E_SURPASS_TARGET_SCORE: 95,
  AgentTraceRequestError: class AgentTraceRequestError extends Error {
    status: number;
    detail: unknown;

    constructor(status: number, detail: unknown) {
      super(`Agent trace request failed: ${status}`);
      this.name = "AgentTraceRequestError";
      this.status = status;
      this.detail = detail;
    }
  },
  applyAgentTraceReviewQueuePromotions: vi.fn(),
  decideAgentTraceReviewQueueItem: vi.fn(),
  decideSubagentPolicy: vi.fn(),
  fetchAgentCompetitorScorecard: vi.fn(),
  fetchAgentTraceProcessTimeline: vi.fn(),
  fetchAgentTraceExperienceQualitySummary: vi.fn(),
  fetchAgentTracePolicyReviewRuleDrafts: vi.fn(),
  fetchAgentTracePromotionAuditSummary: vi.fn(),
  fetchAgentTraceReplayGate: vi.fn(),
  fetchAgentTraceReviewQueue: vi.fn(),
  fetchAgentTraceReviewQueueSummary: vi.fn(),
  fetchAgentTraceTaskRuns: vi.fn(),
  fetchAgentTraceTrustDenialSummary: vi.fn(),
  fetchTaskRecoveryQueue: vi.fn(),
  fetchAutomationPolicyRuleDrafts: vi.fn(),
  fetchAutomationRadar: vi.fn(),
  fetchAutoVerifierMetrics: vi.fn(),
  fetchBrowserDesktopQuality: vi.fn(),
  fetchBrowserDesktopRepairRecipeVerifications: vi.fn(),
  fetchBrowserDesktopRepairRecipes: vi.fn(),
  fetchE2ESurpassCertification: vi.fn(),
  fetchRepairRouteQuality: vi.fn(),
  fetchOrganizationTopologyLift: vi.fn(),
  fetchOrganizationTopologyProposals: vi.fn(),
  fetchOrganizationTopologies: vi.fn(),
  fetchSubagentFitness: vi.fn(),
  installAutomationPolicyRuleDraft: vi.fn(),
  installAgentTracePolicyReviewRuleDraft: vi.fn(),
  queueComputerActivityReplayCase: vi.fn(),
  queueReplayEvidenceHint: vi.fn(),
  queueAgentTraceTaskRunReview: vi.fn(),
  queueAgentScorecardGaps: vi.fn(),
  queueBrowserDesktopRepairRecipes: vi.fn(),
  queueLatestBrowserSessionReplayCase: vi.fn(),
  queueRepairRoutePromotionCandidates: vi.fn(),
  rejectStaleBrowserDesktopReplayArtifacts: vi.fn(),
  rerunBrowserDesktopRepairRecipeEvidenceBatch: vi.fn(),
  takeoverTaskRun: vi.fn(),
}));

const pluginApi = vi.hoisted(() => ({
  fetchPluginLifecycleHistory: vi.fn(),
  fetchPluginPublisherTrust: vi.fn(),
  fetchPluginSmokeSummary: vi.fn(),
  revokePluginPublisherKey: vi.fn(),
  rotatePluginPublisherKey: vi.fn(),
}));

vi.mock("@/core/agent-trace/api", () => api);
vi.mock("@/core/plugins/api", () => pluginApi);

describe("<AgentOperatorPanel />", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const apiMocks = api as unknown as OperatorMockRecord;
    resetCoreOperatorMocks(apiMocks);
    resetExtendedOperatorMocks(apiMocks, pluginApi);
  });

  it("renders task runs, timeline and pending review queue", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    // The loading placeholder reuses the same heading text, so wait for the
    // ready surface before querying it or we grab the node that is about to
    // be unmounted.
    await waitFor(() =>
      expect(
        document.querySelector('[data-operator-state="ready"]'),
      ).not.toBeNull(),
    );
    expect(
      await screen.findByText("Agent evolution queue"),
    ).toBeInTheDocument();
    expect((await screen.findAllByText("Build report")).length).toBeGreaterThan(
      0,
    );
    expect(
      await screen.findByText("Useful workflow pattern"),
    ).toBeInTheDocument();
    expect(await screen.findByText("score 0.92")).toBeInTheDocument();
    expect(await screen.findByText("Replay gate")).toBeInTheDocument();
    expect(
      await screen.findByText("all_replay_evaluations_passed"),
    ).toBeInTheDocument();
    expect(await screen.findByText("Task recovery queue")).toBeInTheDocument();
    expect(await screen.findByText("Expired loop task")).toBeInTheDocument();
    expect(await screen.findByText("take over + resume")).toBeInTheDocument();
    expect(
      await screen.findByText("takeover_task -> resume_from_checkpoint"),
    ).toBeInTheDocument();
    expect(await screen.findByText("resume checkpoint")).toBeInTheDocument();
    expect(
      await screen.findByText("resume_from_checkpoint"),
    ).toBeInTheDocument();
    expect(await screen.findByText("lease expired")).toBeInTheDocument();
    expect(await screen.findByText("Competitor scorecard")).toBeInTheDocument();
    expect(await screen.findByText("Architecture")).toBeInTheDocument();
    expect(await screen.findByText("Static evidence")).toBeInTheDocument();
    expect(await screen.findByText("Behavior %")).toBeInTheDocument();
    expect(api.fetchAgentCompetitorScorecard).toHaveBeenCalledWith(95);
    expect(api.fetchAutomationRadar).toHaveBeenCalledWith(95);
    expect(api.fetchE2ESurpassCertification).toHaveBeenCalledWith(95);
    expect(
      await screen.findByText("E2E surpass certification"),
    ).toBeInTheDocument();
    expect(await screen.findByText("quality 6/6")).toBeInTheDocument();
    expect(await screen.findByText("behavior verified")).toBeInTheDocument();
    expect(
      await screen.findByText(
        /scorecard 97 vs best external 97 .* automation 95 vs Codex 93/,
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("all checks passed")).toBeInTheDocument();
    expect(
      await screen.findByText(/pass\^k 100% vs Codex 96%/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Browser/Desktop replay review"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Review browser replay case: workspace"),
    ).toBeInTheDocument();
    expect(await screen.findByText("browser 2")).toBeInTheDocument();
    expect(await screen.findByText("1 recipes")).toBeInTheDocument();
    expect(await screen.findByText("0/1 verified")).toBeInTheDocument();
    expect(await screen.findByText("review rate")).toBeInTheDocument();
    expect((await screen.findAllByText("94%")).length).toBeGreaterThan(0);
    expect(await screen.findByText(/stale artifacts 1/)).toBeInTheDocument();
    expect(
      await screen.findByText(
        /Top recipe: Stabilize browser session replay: navigate/,
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/1 recipe\(s\) need rerun evidence/),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", {
        name: "Rerun blocked browser and desktop repair evidence",
      }),
    ).toBeEnabled();
    expect(
      await screen.findByText(
        "IDE and product experience gap 1 vs effective target",
      ),
    ).toBeInTheDocument();
    expect((await screen.findAllByText("Evidence")).length).toBeGreaterThan(0);
    expect(await screen.findByText("OpenClaw")).toBeInTheDocument();
    expect(await screen.findByText("Hermes")).toBeInTheDocument();
    const ecosystemGapButton = await screen.findByRole("button", {
      name: "IDE and product experience 1",
    });
    expect(ecosystemGapButton).toHaveAttribute(
      "aria-controls",
      "scorecard-gap-drilldown",
    );
    expect(ecosystemGapButton).toHaveAttribute("aria-pressed", "true");
    expect(
      await screen.findByRole("region", {
        name: "Scorecard gap drill-down for IDE and product experience",
      }),
    ).toBeInTheDocument();
    expect(await screen.findByText("real 97")).toBeInTheDocument();
    expect(await screen.findByText("evidence 97")).toBeInTheDocument();
    expect(await screen.findByText("effective gap 1")).toBeInTheDocument();
    expect(await screen.findByText("surpass gap 0")).toBeInTheDocument();
    expect(await screen.findByText("best Codex 90")).toBeInTheDocument();
    expect(await screen.findByText("queued P0")).toBeInTheDocument();
    expect(
      await screen.findByText("rq-scorecard-product · pending · x2"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("target scorecard_gap_backlog · audit 2"),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Apply gap" }),
    ).toBeDisabled();
    expect(
      await screen.findAllByText(
        "Eliminate auth, workspace, and mode-switching regressions from the frontend release gate.",
      ),
    ).toHaveLength(2);
    api.queueAgentScorecardGaps.mockResolvedValueOnce({
      ok: true,
      schema: "echo.agent_scorecard_gap_queue.v1",
      created: 1,
      updated: 0,
      total: 1,
      items: [],
    });
    fireEvent.click(
      await screen.findByRole("button", { name: /Refresh queue item/ }),
    );
    await waitFor(() => {
      expect(api.queueAgentScorecardGaps).toHaveBeenCalledWith({
        targetScore: 98,
        limit: 1,
        dimensionId: "product_experience",
        reason: "operator scorecard drill-down remediation",
      });
    });
    expect(await screen.findByText("#1 Echo 97")).toBeInTheDocument();
    expect(await screen.findByText("Promotion audit")).toBeInTheDocument();
    expect(await screen.findByText("Memory quality")).toBeInTheDocument();
    expect(await screen.findByText("82% reliable")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Refresh stale memories with replay-backed evidence.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Operator policy blocked team topology attempts"),
    ).toBeInTheDocument();
    expect(await screen.findByText("topo")).toBeInTheDocument();
    expect(await screen.findByText("Subagent risk")).toBeInTheDocument();
    expect(
      await screen.findByText("virtual-research-competitor-analyst"),
    ).toBeInTheDocument();
    expect(await screen.findByText("3 route evidence")).toBeInTheDocument();
    expect(await screen.findByText("3 deep research")).toBeInTheDocument();
    expect(await screen.findByText("Team promotion")).toBeInTheDocument();
    expect(
      await screen.findByText("subagent researcher is strong"),
    ).toBeInTheDocument();
    expect(await screen.findByText("lift +1/-0")).toBeInTheDocument();
    expect(await screen.findByText("sub")).toBeInTheDocument();
    expect(await screen.findByText("up")).toBeInTheDocument();
    expect(await screen.findByText("Auto verifier")).toBeInTheDocument();
    expect(
      await screen.findByText(/python -m ruff check src\/foo\.py/),
    ).toBeInTheDocument();
    expect(await screen.findByText("ruff drift 33%")).toBeInTheDocument();
    expect(await screen.findByText("75% history")).toBeInTheDocument();
    expect(await screen.findByText("routes 62%")).toBeInTheDocument();
    expect(
      await screen.findAllByText((_content, element) =>
        Boolean(
          element?.textContent?.includes(
            "1 repair-route promotion candidate(s)",
          ),
        ),
      ),
    ).not.toHaveLength(0);
    expect(
      await screen.findByText(/top test_driven_repair/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/blocked by failed verifications/),
    ).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole("button", { name: "Queue routes" }),
    );
    await waitFor(() => {
      expect(api.queueRepairRoutePromotionCandidates).toHaveBeenCalled();
    });
    expect(
      await screen.findByText(
        "Queued 1 repair-route promotion review item(s).",
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText("Plugin health")).toBeInTheDocument();
    expect(await screen.findByText("Lifecycle history")).toBeInTheDocument();
    expect(
      await screen.findByText("upgrade research · committed"),
    ).toBeInTheDocument();
    expect(await screen.findByText("1 tx")).toBeInTheDocument();
    expect(await screen.findByText("1/2 ok")).toBeInTheDocument();
    expect(await screen.findByText("compat fail")).toBeInTheDocument();
    expect(
      await screen.findByText("Fix plugins with failed local smoke checks."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Empty")).toBeInTheDocument();
    expect(await screen.findByText("Tool safety")).toBeInTheDocument();
    expect(await screen.findByText("2 denied")).toBeInTheDocument();
    expect(
      (await screen.findAllByText("no destructive shell")).length,
    ).toBeGreaterThan(0);
    expect(await screen.findByText("Policy review rules")).toBeInTheDocument();
    expect(await screen.findByText("1/1 signed")).toBeInTheDocument();
    expect(await screen.findByText("deny exec_shell")).toBeInTheDocument();
    expect(await screen.findByText("Topology policy")).toBeInTheDocument();
    expect(await screen.findByText("research_swarm_v1")).toBeInTheDocument();
    expect(
      await screen.findByText("researcher:virtual-research-competitor-analyst"),
    ).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText("Promoted")).toBeInTheDocument();
  }, 15000);

  it("takes over an expired task from the recovery queue", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    const takeoverButton = await screen.findByRole("button", {
      name: /take over/i,
    });
    fireEvent.click(takeoverButton);

    await waitFor(() =>
      expect(api.takeoverTaskRun).toHaveBeenCalledWith("task-expired-loop"),
    );
    expect(
      await screen.findByText("Took over task task-expired-loop."),
    ).toBeInTheDocument();
    expect(api.fetchTaskRecoveryQueue).toHaveBeenCalledTimes(2);
  });

  it("promotes a pending review item", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    const promote = await screen.findByRole("button", { name: "Promote" });
    fireEvent.click(promote);

    await waitFor(() => {
      expect(api.decideAgentTraceReviewQueueItem).toHaveBeenCalledWith("rq-1", {
        action: "promoted",
        promotedTo: "experience",
        reason: "Accepted from operator panel.",
      });
    });
  });

  it("queues the selected task run review", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    const button = await screen.findByRole("button", { name: /Queue review/ });
    fireEvent.click(button);

    await waitFor(() => {
      expect(api.queueAgentTraceTaskRunReview).toHaveBeenCalledWith("turn-1");
    });
  });

  it("queues browser and desktop replay evidence from the operator panel", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Queue browser/ }),
    );
    await waitFor(() => {
      expect(api.queueLatestBrowserSessionReplayCase).toHaveBeenCalled();
    });
    expect(
      await screen.findByText("Queued 1 browser replay review item(s)."),
    ).toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", { name: /Queue desktop/ }),
    );
    await waitFor(() => {
      expect(api.queueComputerActivityReplayCase).toHaveBeenCalled();
    });
    expect(
      await screen.findByText("Queued 1 desktop replay review item(s)."),
    ).toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", { name: /Queue recipes/ }),
    );
    await waitFor(() => {
      expect(api.queueBrowserDesktopRepairRecipes).toHaveBeenCalled();
    });
    expect(
      await screen.findByText(
        "Queued 1 browser/desktop repair recipe item(s).",
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Rerun blocked browser and desktop repair evidence",
      }),
    );
    await waitFor(() => {
      expect(
        api.rerunBrowserDesktopRepairRecipeEvidenceBatch,
      ).toHaveBeenCalledWith({
        promoteSourceCases: false,
        actor: "operator_panel",
      });
    });
    expect(
      await screen.findByText(
        "Reran 1 browser/desktop repair recipe(s): 1 passed, 0 failed. Source cases remain operator-gated.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /Clear stale/ }));
    await waitFor(() => {
      expect(api.rejectStaleBrowserDesktopReplayArtifacts).toHaveBeenCalled();
    });
    expect(
      await screen.findByText(
        "Rejected 1 stale replay item(s); archived 2 repair recipe item(s).",
      ),
    ).toBeInTheDocument();
  });

  it("shows replay evidence drill-downs from operator error states", async () => {
    api.queueComputerActivityReplayCase.mockRejectedValueOnce(
      new api.AgentTraceRequestError(404, {
        error: "preview token not found or expired",
        replay_evidence: {
          schema: "echo.computer_replay_evidence_hint.v1",
          case_id: "computer-activity:abc123",
          fingerprint: "abc123",
          replay_ready: true,
          replay_case_url: "/api/computer/activity/replay-case",
          queue_url: "/api/computer/activity/replay-case/queue",
          queue_body: { limit: 100 },
        },
      }),
    );
    renderWithProviders(<AgentOperatorPanel />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Queue desktop/ }),
    );

    expect(
      await screen.findByText("preview token not found or expired"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Replay evidence available"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("computer-activity:abc123"),
    ).toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", { name: /Queue evidence/ }),
    );

    await waitFor(() => {
      expect(api.queueReplayEvidenceHint).toHaveBeenCalledWith({
        schema: "echo.computer_replay_evidence_hint.v1",
        case_id: "computer-activity:abc123",
        fingerprint: "abc123",
        replay_ready: true,
        replay_case_url: "/api/computer/activity/replay-case",
        queue_url: "/api/computer/activity/replay-case/queue",
        queue_body: { limit: 100 },
      });
    });
    expect(
      await screen.findByText("Queued 1 replay evidence item(s)."),
    ).toBeInTheDocument();
  });

  it("queues real scorecard gaps from the operator panel", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    expect(
      await screen.findByText("Product experience quality"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("/api/evolution/product-experience-quality"),
    ).toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", { name: /Queue real gaps/ }),
    );

    await waitFor(() => {
      expect(api.queueAgentScorecardGaps).toHaveBeenCalledWith({
        targetScore: 98,
        limit: 10,
      });
    });
    expect(
      await screen.findByText("Queued 1 real scorecard gap review item(s)."),
    ).toBeInTheDocument();
  });

  it("queues repeated tool denials for policy review", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    const button = await screen.findByRole("button", {
      name: /Queue policy review/,
    });
    fireEvent.click(button);

    await waitFor(() => {
      expect(api.fetchAgentTraceTrustDenialSummary).toHaveBeenCalledWith(1000, {
        queueRepeated: true,
        minOccurrences: 2,
      });
    });
  });

  it("installs a signed policy-review rule draft", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    const button = await screen.findByRole("button", {
      name: /Install signed rule/,
    });
    fireEvent.click(button);

    await waitFor(() => {
      expect(api.installAgentTracePolicyReviewRuleDraft).toHaveBeenCalledWith(
        "prd-1",
      );
    });
    expect(
      await screen.findByText(
        "Installed deny rule for exec_shell · 3 policy rules",
      ),
    ).toBeInTheDocument();
  });

  it("shows automation radar and installs a signed automation deny rule", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    expect(await screen.findByText("Automation radar")).toBeInTheDocument();
    expect(await screen.findByText("policy drafts 7/7")).toBeInTheDocument();
    expect(
      await screen.findByText("computer_execute_token"),
    ).toBeInTheDocument();

    const button = await screen.findByRole("button", {
      name: /Install deny rule/,
    });
    fireEvent.click(button);

    await waitFor(() => {
      expect(api.installAutomationPolicyRuleDraft).toHaveBeenCalledWith(
        "auto-prd-1",
      );
    });
    expect(
      await screen.findByText(
        "Installed deny automation rule for computer_execute_token · 4 policy rules",
      ),
    ).toBeInTheDocument();
  });

  it("applies promoted review queue items", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    const button = await screen.findByRole("button", {
      name: /Apply promoted/,
    });
    fireEvent.click(button);

    await waitFor(() => {
      expect(api.applyAgentTraceReviewQueuePromotions).toHaveBeenCalledWith({
        limit: 50,
      });
    });
    expect(
      await screen.findByText("Applied 1, skipped 0, failed 0 · gate passed"),
    ).toBeInTheDocument();
  });

  it("opens an override confirmation when replay gate blocks apply", async () => {
    api.applyAgentTraceReviewQueuePromotions
      .mockRejectedValueOnce(
        new api.AgentTraceRequestError(409, {
          message: "replay gate did not pass",
          replay_gate: {
            schema: "echo.replay_gate.v1",
            passed: false,
            reason: "insufficient_cases:1<2",
            thresholds: { min_cases: 2, min_score: 1 },
            summary: {
              total: 1,
              passed: 1,
              failed: 0,
              below_min_score: 0,
            },
            failing_cases: [],
          },
        }),
      )
      .mockResolvedValueOnce({
        schema: "echo.promotion_applier.v1",
        dry_run: false,
        applied: 1,
        failed: 0,
        skipped: 0,
        results: [],
        replay_gate: {
          schema: "echo.replay_gate.v1",
          passed: false,
          reason: "insufficient_cases:1<2",
          thresholds: { min_cases: 2, min_score: 1 },
          summary: {
            total: 1,
            passed: 1,
            failed: 0,
            below_min_score: 0,
          },
          failing_cases: [],
        },
        override_replay_gate: true,
      });

    renderWithProviders(<AgentOperatorPanel />);

    const apply = await screen.findByRole("button", {
      name: /Apply promoted/,
    });
    fireEvent.click(apply);

    expect(
      await screen.findByText("Replay gate blocked apply"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("insufficient_cases:1<2"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Override gate" }),
    ).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Override reason"), {
      target: { value: "Reviewed blocked replay gate and accepting risk." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Override gate" }));

    await waitFor(() => {
      expect(api.applyAgentTraceReviewQueuePromotions).toHaveBeenLastCalledWith(
        {
          limit: 50,
          overrideReplayGate: true,
          overrideReason: "Reviewed blocked replay gate and accepting risk.",
        },
      );
    });
    expect(
      await screen.findByText(
        "Applied 1, skipped 0, failed 0 · gate blocked · override",
      ),
    ).toBeInTheDocument();
  });

  it("shows a generic error instead of override dialog for non-409 apply failures", async () => {
    api.applyAgentTraceReviewQueuePromotions.mockRejectedValueOnce(
      new api.AgentTraceRequestError(500, { message: "internal failure" }),
    );

    renderWithProviders(<AgentOperatorPanel />);

    const apply = await screen.findByRole("button", {
      name: /Apply promoted/,
    });
    fireEvent.click(apply);

    expect(
      await screen.findByText("Agent trace request failed: 500"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Replay gate blocked apply"),
    ).not.toBeInTheDocument();
  });

  it("keeps the operator queue usable when the competitor scorecard fails", async () => {
    api.fetchAgentCompetitorScorecard.mockRejectedValueOnce(
      new Error("scorecard offline"),
    );

    renderWithProviders(<AgentOperatorPanel />);

    // The loading placeholder reuses the same heading text, so wait for the
    // ready surface before querying it or we grab the node that is about to
    // be unmounted.
    await waitFor(() =>
      expect(
        document.querySelector('[data-operator-state="ready"]'),
      ).not.toBeNull(),
    );
    expect(
      await screen.findByText("Agent evolution queue"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Useful workflow pattern"),
    ).toBeInTheDocument();
    expect(await screen.findByText("Competitor scorecard")).toBeInTheDocument();
    expect(await screen.findByText("degraded")).toBeInTheDocument();
    expect(await screen.findByText("scorecard offline")).toBeInTheDocument();
  });

  it("retires a risky subagent from the operator panel", async () => {
    renderWithProviders(<AgentOperatorPanel />);

    const retire = await screen.findByRole("button", { name: "Retire" });
    fireEvent.click(retire);

    await waitFor(() => {
      expect(api.decideSubagentPolicy).toHaveBeenCalledWith(
        "virtual-research-competitor-analyst",
        {
          action: "retire",
          evidenceItemIds: ["route-research-1"],
          reason:
            "Retired from operator panel using subagent fitness route evidence.",
        },
      );
    });
  });

  it("revokes a publisher key from the audited operator control", async () => {
    pluginApi.revokePluginPublisherKey.mockResolvedValueOnce({
      status: "revoked",
      trust: {
        schema: "echo.plugin_publisher_trust_report.v1",
        path: "/tmp/plugin-publishers.json",
        exists: true,
        publisher_count: 1,
        key_count: 1,
        active_key_count: 0,
        revoked_key_count: 1,
        rotation_due_count: 0,
        ready: false,
        publishers: [],
        next_actions: ["Register an active key for acme."],
      },
    });
    renderWithProviders(<AgentOperatorPanel />);

    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "key compromise drill" },
    });
    const revokeButtons = screen.getAllByRole("button", { name: "Revoke" });
    fireEvent.click(revokeButtons[revokeButtons.length - 1]);

    await waitFor(() => {
      expect(pluginApi.revokePluginPublisherKey).toHaveBeenCalledWith({
        publisher_id: "acme",
        key_id: "release-2026",
        reason: "key compromise drill",
      });
    });
  });
});
