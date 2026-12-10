import type { Mock } from "vitest";

export type OperatorMockRecord = Record<string, Mock>;

export function resetCoreOperatorMocks(api: OperatorMockRecord) {
    api.fetchAgentTraceTaskRuns.mockResolvedValue([
      {
        task_id: "turn-1",
        title: "Build report",
        status: "completed",
        tool_calls_started: 2,
        tool_errors: 0,
      },
    ]);
    api.fetchAgentTraceReviewQueue.mockImplementation(
      (
        _limit: number,
        _offset: number,
        filters?: { targetBucket?: string },
      ) => {
        if (filters?.targetBucket === "browser_desktop_replay") {
          return Promise.resolve([
            {
              id: "rq-browser-replay",
              source: "browser_session_replay",
              source_kind: "browser_desktop_replay",
              candidate_kind: "browser_session_replay_case",
              priority: "P1",
              target_bucket: "browser_desktop_replay",
              title: "Review browser replay case: workspace",
              text: "Browser session `workspace` replay case captured for operator review.",
              status: "pending",
              occurrences: 1,
              metadata: {
                schema: "echo.browser_session_replay_case.v1",
                action_count: 2,
              },
            },
          ]);
        }
        if (filters?.targetBucket === "scorecard_gap_backlog") {
          return Promise.resolve([
            {
              id: "rq-scorecard-product",
              source: "agent_scorecard_gap",
              source_kind: "scorecard_gap",
              candidate_kind: "scorecard_gap:product_experience",
              priority: "P0",
              target_bucket: "scorecard_gap_backlog",
              title: "Raise IDE and product experience",
              text: "Close product experience gap.",
              status: "pending",
              occurrences: 2,
              tags: ["scorecard_gap", "real_baseline", "product_experience"],
              metadata: {
                schema: "echo.agent_scorecard_gap.v1",
                dimension_id: "product_experience",
                remediation: {
                  schema: "echo.scorecard_gap_remediation.v1",
                  dimension_id: "product_experience",
                  status: "queued",
                  primary_action:
                    "Eliminate auth, workspace, and mode-switching regressions from the frontend release gate.",
                },
              },
            },
          ]);
        }
        return Promise.resolve([
          {
            id: "rq-1",
            source: "task_run_review",
            source_kind: "learning_candidate",
            candidate_kind: "success_pattern",
            priority: "P1",
            target_bucket: "experience",
            title: "Useful workflow pattern",
            text: "Keep this workflow for future tasks.",
            status: "pending",
            occurrences: 2,
            source_task_ids: ["turn-1"],
          },
        ]);
      },
    );
    api.fetchAgentTraceReviewQueueSummary.mockResolvedValue({
      schema: "echo.review_queue.v1",
      total: 4,
      pending_count: 2,
      by_status: { pending: 2, promoted: 1, rejected: 1 },
      by_priority: { P1: 1 },
      by_target_bucket: {
        experience: 1,
        browser_desktop_replay: 1,
        scorecard_gap_backlog: 1,
      },
      next_actions: [],
    });
    api.fetchTaskRecoveryQueue.mockResolvedValue({
      schema: "echo.task_recovery_queue.v1",
      total: 2,
      count: 2,
      limit: 8,
      generated_at: "2026-06-26T00:00:00Z",
      filters: { include_monitor: false },
      items: [
        {
          task_id: "task-expired-loop",
          status: "running",
          kind: "loop",
          title: "Expired loop task",
          owner_id: "alice",
          thread_id: "thread-recovery-1",
          workspace_path: null,
          recommended_action: "takeover_and_resume",
          priority: 108,
          can_takeover: true,
          can_resume: true,
          has_checkpoint: true,
          latest_checkpoint_id: "checkpoint-expired-loop",
          resume_checkpoint_id: null,
          checkpoint_id: "checkpoint-expired-loop",
          operation: "takeover_then_resume",
          steps: ["takeover_task", "resume_from_checkpoint"],
          recovery_plan: {
            checkpoint_id: "checkpoint-expired-loop",
            operation: "takeover_then_resume",
            steps: ["takeover_task", "resume_from_checkpoint"],
          },
          lease_health: {
            state: "expired",
            holder_id: "worker-a",
            recommended_action: "takeover_and_resume",
            can_takeover: true,
            can_resume: true,
            recovery: {
              checkpoint_id: "checkpoint-expired-loop",
              operation: "takeover_then_resume",
              steps: ["takeover_task", "resume_from_checkpoint"],
            },
          },
          updated_at: "2026-06-26T00:00:00Z",
          created_at: "2026-06-25T00:00:00Z",
        },
        {
          task_id: "task-failed-loop",
          status: "failed",
          kind: "loop",
          title: "Failed loop task",
          owner_id: "alice",
          thread_id: null,
          workspace_path: null,
          recommended_action: "resume_from_checkpoint",
          priority: 90,
          can_takeover: false,
          can_resume: true,
          has_checkpoint: true,
          latest_checkpoint_id: "checkpoint-failed-loop",
          resume_checkpoint_id: "resume-failed-loop",
          checkpoint_id: "resume-failed-loop",
          operation: "resume_from_checkpoint",
          steps: ["resume_from_checkpoint"],
          recovery_plan: {
            checkpoint_id: "resume-failed-loop",
            operation: "resume_from_checkpoint",
            steps: ["resume_from_checkpoint"],
          },
          lease_health: {
            state: "terminal",
            recommended_action: "resume_from_checkpoint",
            can_takeover: false,
            can_resume: true,
            recovery: {
              checkpoint_id: "resume-failed-loop",
              operation: "resume_from_checkpoint",
              steps: ["resume_from_checkpoint"],
            },
          },
          updated_at: "2026-06-26T00:00:00Z",
          created_at: "2026-06-25T00:00:00Z",
        },
      ],
    });
    api.fetchAgentTraceReplayGate.mockResolvedValue({
      schema: "echo.replay_gate.v1",
      passed: true,
      reason: "all_replay_evaluations_passed",
      thresholds: { min_cases: 1, min_score: 1 },
      summary: {
        total: 1,
        passed: 1,
        failed: 0,
        below_min_score: 0,
      },
      failing_cases: [],
    });
    api.fetchAgentTracePromotionAuditSummary.mockResolvedValue({
      schema: "echo.promotion_audit_summary.v1",
      total: 2,
      by_status: { applied: 2 },
      by_target: { experience: 2 },
      by_event_type: { promotion_apply: 1, topology_policy_block: 2 },
      override_count: 1,
      gate_failed_count: 1,
      gate_blocked_override_count: 1,
      topology_policy_block_count: 2,
      latest: [],
    });
    api.fetchAgentTraceExperienceQualitySummary.mockResolvedValue({
      schema: "echo.experience_memory_quality_summary.v1",
      total: 3,
      active_count: 2,
      contradicted_count: 1,
      stale_count: 1,
      low_reliability_count: 1,
      avg_reliability: 0.82,
      by_bucket: { experience: 2, experiment_backlog: 1 },
      top_risks: [],
      next_actions: ["Refresh stale memories with replay-backed evidence."],
    });
    api.fetchSubagentFitness.mockResolvedValue({
      schema: "echo.subagent_fitness.v1",
      role: null,
      roles: [
        {
          role: "virtual-research-competitor-analyst",
          score: 0.12,
          confidence: 0.6,
          sample_count: 3,
          by_status: { rejected: 3 },
          promoted_count: 0,
          rejected_count: 3,
          pending_count: 0,
          routing_evidence_count: 3,
          by_evidence_source: { deep_research_route_decision: 3 },
          verdict: "retire_candidate",
          recommendation:
            "Review or retire the virtual-research-competitor-analyst subagent before assigning more critical work.",
          evidence_item_ids: ["route-research-1"],
        },
      ],
      role_count: 1,
      top_risks: [
        {
          role: "virtual-research-competitor-analyst",
          score: 0.12,
          confidence: 0.6,
          sample_count: 3,
          by_status: { rejected: 3 },
          promoted_count: 0,
          rejected_count: 3,
          pending_count: 0,
          routing_evidence_count: 3,
          by_evidence_source: { deep_research_route_decision: 3 },
          verdict: "retire_candidate",
          recommendation:
            "Review or retire the virtual-research-competitor-analyst subagent before assigning more critical work.",
          evidence_item_ids: ["route-research-1"],
        },
      ],
      next_actions: [
        {
          role: "virtual-research-competitor-analyst",
          verdict: "retire_candidate",
          action:
            "Review or retire the virtual-research-competitor-analyst subagent before assigning more critical work.",
        },
      ],
    });
    api.fetchOrganizationTopologies.mockResolvedValue([
      {
        name: "research_swarm_v1",
        protocol: "sequential",
        task_bucket: "research-report",
        fingerprint: "topo-1",
        agents: {
          researcher: { agent_id: "virtual-research-competitor-analyst" },
        },
        subagent_policy: {
          status: "blocked",
          blocked: true,
          retired: [
            {
              role: "researcher",
              agent_id: "virtual-research-competitor-analyst",
              status: "retired",
              reason: "operator retired",
              actor: "operator-test",
              updated_at: "2026-06-19T00:00:00Z",
              evidence_item_ids: ["route-research-1"],
            },
          ],
          watch: [],
          retired_count: 1,
          watch_count: 0,
          policy_count: 1,
          lastUpdated: "2026-06-19T00:00:00Z",
        },
      },
    ]);
    api.fetchOrganizationTopologyProposals.mockResolvedValue({
      schema: "echo.topology_proposals.merged.v1",
      count: 1,
      persisted_count: 0,
      subagent_promotion_count: 1,
      proposals: [
        {
          kind: "swap_agent",
          base_topology: "topo-1",
          bucket: "research-report",
          detail: {
            role: "researcher",
            new_agent: "researcher",
            source: "subagent_fitness",
            historical_lift: {
              matched_promotions: 1,
              improved_count: 1,
              regressed_count: 0,
              avg_success_rate_delta: 0.3,
              avg_quality_score_delta: 0.2,
              rank_adjustment: 0.12,
            },
          },
          confidence: 0.82,
          rank_score: 0.94,
          rationale: "subagent researcher is strong",
        },
      ],
    });
    api.fetchOrganizationTopologyLift.mockResolvedValue({
      schema: "echo.topology_promotion_lift.v1",
      count: 1,
      reports: [
        {
          topology: "research_swarm_v1+swap",
          fingerprint: "topo-2",
          base_fingerprint: "topo-1",
          bucket: "research-report",
          mutation: "swap_agent",
          promotion_source: "subagent_fitness",
          before: { success_rate: 0.5 },
          after: { success_rate: 0.8 },
          lift: { success_rate_delta: 0.3 },
          verdict: "improved",
        },
      ],
    });
    api.fetchAutoVerifierMetrics.mockResolvedValue({
      schema: "echo.auto_verifier_metrics.v1",
      total: 2,
      pass_count: 1,
      fail_count: 1,
      pass_rate: 0.5,
      avg_duration_ms: 120,
      families: [
        {
          family: "ruff",
          total: 2,
          pass_count: 1,
          fail_count: 1,
          pass_rate: 0.5,
          avg_duration_ms: 120,
          latest_ts: "2026-06-19T00:00:00Z",
          commands: [
            {
              command: "python -m ruff check src/foo.py",
              count: 2,
            },
          ],
        },
      ],
      alerts: [
        {
          family: "ruff",
          severity: "critical",
          total: 3,
          fail_count: 2,
          pass_rate: 0.333,
          latest_ts: "2026-06-19T00:00:00Z",
          top_command: "python -m ruff check src/foo.py",
          message: "ruff verifier family is drifting: 2/3 recent runs failed",
        },
      ],
      top_failures: [],
      recent_decisions: [
        {
          schema: "echo.auto_verifier_decision.v1",
          ts: "2026-06-19T00:00:00Z",
          selected_command: "python -m ruff check src/foo.py",
          candidates: [
            {
              rank: 1,
              command: "python -m ruff check src/foo.py",
              kind: "lint",
              priority: 1,
              family: "ruff",
              history_count: 2,
              pass_rate: 0.75,
              avg_duration_ms: 120,
              reason:
                "priority=1; ruff history count=2, smoothed pass_rate=0.750, avg_duration_ms=120.0",
              original_index: 0,
            },
          ],
        },
      ],
    });
    api.fetchBrowserDesktopQuality.mockResolvedValue({
      schema: "echo.browser_desktop_quality.v1",
      score: 1,
      passed: 5,
      total: 5,
      ready: true,
      checks: [],
      replay_trends: {
        schema: "echo.browser_desktop_replay_trends.v1",
        total: 36,
        pending_count: 2,
        reviewed_count: 34,
        promoted_count: 2,
        rejected_count: 32,
        review_rate: 0.944,
        stale_source_artifact_count: 1,
        by_status: { pending: 2, promoted: 2, rejected: 32 },
        by_candidate_kind: {
          browser_pixel_replay_gate_case: 32,
          browser_session_replay_case: 2,
          computer_activity_replay_case: 2,
        },
        latest: [],
        next_actions: [
          "Regenerate or reject 1 stale browser/desktop replay artifact(s).",
        ],
      },
      next_actions: [],
    });
    api.fetchAutomationRadar.mockResolvedValue({
      schema: "echo.automation_radar.v1",
      target_score: 95,
      scope: "browser_desktop_visual_automation",
      competitors: ["codex", "claude_code", "cursor", "echo"],
      overall: {
        codex: 93,
        claude_code: 85,
        cursor: 80,
        echo: 95,
      },
      ranking: [
        { competitor: "echo", score: 95 },
        { competitor: "codex", score: 93 },
      ],
      verdict: "leading",
      dimensions: [],
      echo_gaps: [
        {
          id: "operator_visibility",
          title: "Operator visibility",
          weight: 10,
          why: "Expose automation health.",
          scores: { codex: 93, claude_code: 86, cursor: 83, echo: 93 },
          leader: "codex",
          echo_gap_to_target: 2,
          echo_gap_to_codex: 0,
          evidence_ready: true,
          evidence_checks: [],
          missing_check_ids: [],
          next_actions: [
            "Make every browser and desktop replay case reachable from the operator scorecard.",
          ],
        },
      ],
      echo_strengths: [],
      browser_desktop_quality: {
        schema: "echo.browser_desktop_quality.v1",
        score: 1,
        passed: 5,
        total: 5,
        ready: true,
      },
      parity_certification: {
        schema: "echo.parity_certification.v1",
        passed: 17,
        total: 17,
        ready: true,
      },
      policy_rule_drafts: {
        schema: "echo.automation_policy_rule_drafts.v1",
        total: 7,
        verified: 7,
        ready: true,
      },
      next_focus: [],
    });
    api.fetchAutomationPolicyRuleDrafts.mockResolvedValue({
      schema: "echo.automation_policy_rule_drafts.v1",
      total: 7,
      verified: 7,
      drafts: [
        {
          schema: "echo.policy_review_rule_draft.v1",
          draft_id: "auto-prd-1",
          signed_payload: {
            schema: "echo.automation_policy_review_rule_draft.v1",
            proposal_id: "automation:desktop_execute",
            proposal_kind: "automation_policy_review",
            review_queue_item_id: null,
            automation: {
              id: "desktop_execute",
              surface: "desktop",
              tool: "computer_execute_token",
            },
            rule: {
              effect: "deny",
              tool: "computer_execute_token",
              args_contains: "",
              reason:
                "Desktop execute tokens can move the mouse and type on the host.",
            },
            evidence: {},
            review_required: true,
          },
          signature: {
            schema: "echo.policy_review_rule_signature.v1",
            algorithm: "sha256:canonical-json",
            digest: "auto1234567890",
          },
        },
      ],
    });
    api.fetchBrowserDesktopRepairRecipes.mockResolvedValue({
      schema: "echo.browser_desktop_repair_recipes.v1",
      total_pending_cases: 1,
      recipe_count: 1,
      ready: false,
      next_actions: [
        "Queue 1 deterministic browser/desktop repair recipe(s) for operator review.",
      ],
      recipes: [
        {
          schema: "echo.browser_desktop_repair_recipe.v1",
          recipe_id: "browser-desktop-recipe:abc",
          cluster_key: "browser_session|failed|navigate|page_crashed",
          candidate_kind: "browser_session_replay_case",
          title: "Stabilize browser session replay: navigate",
          priority: "P0",
          occurrences: 2,
          source_item_ids: ["rq-browser-replay"],
          case_ids: ["browser-session:workspace"],
          fingerprints: ["abcdef0123456789"],
          evidence_summary: {},
          recommended_steps: [
            "Re-run the browser session replay through `navigate`.",
          ],
          verification_plan: {},
          promotion_gate: {},
        },
      ],
    });
    api.fetchBrowserDesktopRepairRecipeVerifications.mockResolvedValue({
      schema: "echo.browser_desktop_repair_recipe_verifications.v1",
      total: 1,
      verified_count: 0,
      blocked_count: 1,
      ready: false,
      verifications: [
        {
          schema: "echo.browser_desktop_repair_recipe_verification.v1",
          item_id: "rq-recipe",
          recipe_id: "browser-desktop-recipe:abc",
          title: "Stabilize browser session replay: navigate",
          priority: "P0",
          status: "needs_rerun_evidence",
          blockers: ["missing_verification_evidence"],
          source_status_counts: { pending: 1 },
          missing_evidence: ["browser_session_replay_case"],
          verification_evidence: {},
        },
      ],
      next_actions: [
        "Attach rerun evidence for 1 browser/desktop repair recipe(s).",
      ],
    });
    api.fetchRepairRouteQuality.mockResolvedValue({
      schema: "echo.repair_route_quality.v1",
      score: 0.62,
      ready: false,
      quality_gate: {
        schema: "echo.repair_route_quality_gate.v1",
        score: 0.62,
        ready: false,
        blockers: ["failed_verifications", "p0_promotion_candidates"],
        signals: {
          total_failures: 2,
          failed_verification_rate: 1,
          promotion_candidate_count: 1,
        },
      },
      total_failures: 2,
      route_count: 1,
      routes: [],
      promotion_candidates: [
        {
          schema: "echo.repair_route_promotion_candidate.v1",
          route: "test_driven_repair",
          priority: "P0",
          status: "needs_operator_review",
          evidence: {
            count: 2,
            share: 1,
            failed_verification_count: 2,
            unverified_code_changes: 0,
            recommended_commands: [
              {
                command: "python -m pytest tests/test_checkout.py -q",
                count: 2,
              },
            ],
            example_proposal_ids: ["proposal-1", "proposal-2"],
          },
          promotion_gate: {
            schema: "echo.repair_route_promotion_gate.v1",
            requires_operator_review: true,
            requires_passing_rerun: true,
            blocks_auto_promotion: true,
          },
        },
      ],
      summary: {},
      recommendations: ["Prioritize repair-route `test_driven_repair`."],
    });
}
