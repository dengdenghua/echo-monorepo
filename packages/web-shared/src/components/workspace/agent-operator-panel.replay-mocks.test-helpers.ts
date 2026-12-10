import type { OperatorMockRecord } from "./agent-operator-panel.test-helpers";

export function resetExtendedOperatorMocks(
  api: OperatorMockRecord,
  pluginApi: OperatorMockRecord,
) {
    api.fetchAgentTraceTrustDenialSummary.mockResolvedValue({
      schema: "echo.trust_denial_summary.v1",
      total: 2,
      by_tool: { exec_shell: 2 },
      by_action: { deny: 2 },
      recent: [
        {
          id: 1,
          ts: "2026-06-19T00:00:00Z",
          thread_id: "thread-1",
          turn_id: "turn-deny",
          task_id: "task-1",
          agent_id: "agent-a",
          tool_name: "exec_shell",
          decision: "rejected",
          action: "deny",
          reason: "no destructive shell",
          risk_level: "critical",
        },
      ],
    });
    api.fetchAgentTracePolicyReviewRuleDrafts.mockResolvedValue({
      schema: "echo.policy_review_rule_drafts.v1",
      total: 1,
      verified: 1,
      drafts: [
        {
          schema: "echo.policy_review_rule_draft.v1",
          draft_id: "prd-1",
          signed_payload: {
            schema: "echo.policy_review_rule_draft.v1",
            proposal_id: "proposal-1",
            proposal_kind: "review_queue_policy_review",
            review_queue_item_id: "rq-policy",
            rule: {
              effect: "deny",
              tool: "exec_shell",
              args_contains: "",
              reason: "no destructive shell",
            },
            evidence: { replay_gate: { passed: true } },
            review_required: true,
          },
          signature: {
            schema: "echo.policy_review_rule_signature.v1",
            algorithm: "sha256:canonical-json",
            digest: "abc1234567890",
          },
        },
      ],
    });
    api.fetchAgentCompetitorScorecard.mockResolvedValue({
      schema: "echo.agent_competitor_scorecard.v1",
      target_score: 98,
      surpass_margin: 1,
      competitors: ["codex", "claude_code", "openclaw", "hermes", "echo"],
      external_competitors: ["codex", "claude_code", "openclaw", "hermes"],
      overall: {
        codex: 97,
        claude_code: 87,
        openclaw: 84,
        hermes: 85,
        echo: 97,
      },
      ranking: [
        { competitor: "echo", score: 97 },
        { competitor: "codex", score: 97 },
        { competitor: "claude_code", score: 87 },
        { competitor: "hermes", score: 85 },
        { competitor: "openclaw", score: 84 },
      ],
      verdict: "competitive",
      evidence_adjusted_overall: {
        codex: 97,
        claude_code: 87,
        openclaw: 84,
        hermes: 85,
        echo: 97,
      },
      evidence_adjusted_ranking: [
        { competitor: "echo", score: 97 },
        { competitor: "codex", score: 97 },
        { competitor: "claude_code", score: 87 },
        { competitor: "hermes", score: 85 },
        { competitor: "openclaw", score: 84 },
      ],
      evidence_adjusted_verdict: "competitive",
      evidence_layers: {
        schema: "echo.agent_score_evidence_layers.v1",
        architecture: {
          status: "estimated",
          echo_score: 97,
          codex_score: 97,
          source: "current_combined_architecture_baseline",
        },
        static_certification: {
          status: "certified",
          ready: true,
          passed: 17,
          total: 17,
        },
        behavioral_head_to_head: {
          status: "certified",
          ready: true,
          verdict: "surpassed",
          echo_pass_pow_k: 1,
          codex_pass_pow_k: 0.96,
        },
      },
      scorecard_policy: {
        schema: "echo.agent_scorecard_policy.v1",
        overall: "external_calibrated_baseline",
        evidence_adjusted_overall: "internal_certification_floor",
        certification_floors_do_not_change_overall: true,
        per_dimension_target:
          "max(user_target_score, best_external_score + surpass_margin)",
        explicit_objective: "surpass_best_external_on_every_dimension",
      },
      dimensions: [],
      echo_below_target: [
        {
          id: "product_experience",
          title: "IDE and product experience",
          weight: 6,
          why: "Make the working loop feel fast, obvious, and low-friction for operators.",
          scores: {
            codex: 90,
            claude_code: 89,
            openclaw: 82,
            hermes: 82,
            echo: 97,
          },
          evidence_adjusted_scores: {
            codex: 90,
            claude_code: 89,
            openclaw: 82,
            hermes: 82,
            echo: 97,
          },
          leader: "codex",
          target_score: 98,
          best_external_competitor: "codex",
          best_external_score: 90,
          surpass_target_score: 91,
          effective_target_score: 98,
          echo_surpasses_best_external: true,
          echo_gap_to_surpass: 0,
          echo_gap_to_target: 1,
          echo_gap_to_effective_target: 1,
          echo_baseline_score: 97,
          echo_evidence_adjusted_score: 97,
          echo_certified_score_floor: 97,
          echo_evidence_readiness: 1,
          echo_evidence: [],
          echo_evidence_checklist: [
            {
              id: "operator_scorecard_drilldown_ui",
              title: "Operator scorecard drill-down UI",
              score: 1,
              status: "strong",
              implementation: {
                present: 2,
                total: 2,
                missing_count: 0,
                missing: [],
                coverage: 1,
              },
              tests: {
                present: 1,
                total: 1,
                missing_count: 0,
                missing: [],
                coverage: 1,
              },
              next_actions: [
                "Eliminate auth, workspace, and mode-switching regressions from the frontend release gate.",
              ],
            },
          ],
          operator_drilldown: {
            schema: "echo.scorecard_operator_drilldown.v1",
            dimension_id: "product_experience",
            certified_floor: 97,
            links: [
              {
                id: "product_experience_quality",
                label: "Product experience quality",
                method: "GET",
                href: "/api/evolution/product-experience-quality",
              },
              {
                id: "team_task_timeline",
                label: "Team task timeline",
                method: "GET",
                href: "/api/team-tasks/{task_id}/process-timeline",
              },
            ],
            source_refs: [
              {
                kind: "review_queue",
                target_bucket: "scorecard_gap_backlog",
              },
            ],
          },
          echo_next_actions: [
            "Eliminate auth, workspace, and mode-switching regressions from the frontend release gate.",
          ],
        },
      ],
      echo_external_gap_dimensions: [],
      echo_focus_gaps: [
        {
          id: "product_experience",
          title: "IDE and product experience",
          weight: 6,
          why: "Make the working loop feel fast, obvious, and low-friction for operators.",
          scores: {
            codex: 90,
            claude_code: 89,
            openclaw: 82,
            hermes: 82,
            echo: 97,
          },
          leader: "codex",
          best_external_competitor: "codex",
          best_external_score: 90,
          surpass_target_score: 91,
          effective_target_score: 98,
          echo_surpasses_best_external: true,
          echo_gap_to_surpass: 0,
          echo_gap_to_target: 1,
          echo_gap_to_effective_target: 1,
          echo_baseline_score: 97,
          echo_evidence_adjusted_score: 97,
          echo_evidence_readiness: 1,
          echo_evidence: [],
          echo_next_actions: [
            "Eliminate auth, workspace, and mode-switching regressions from the frontend release gate.",
          ],
        },
      ],
      echo_strengths: [
        {
          id: "governance_operator",
          title: "Governance operator loop",
          weight: 5,
          why: "Governance loop",
          scores: {
            codex: 92,
            claude_code: 88,
            openclaw: 82,
            hermes: 83,
            echo: 95,
          },
          leader: "echo",
          best_external_competitor: "codex",
          best_external_score: 92,
          surpass_target_score: 93,
          effective_target_score: 93,
          echo_surpasses_best_external: true,
          echo_gap_to_surpass: 0,
          echo_gap_to_target: 0,
          echo_evidence_readiness: 1,
          echo_evidence: [],
          echo_next_actions: [],
        },
      ],
      surpass_summary: {
        schema: "echo.agent_surpass_summary.v1",
        total_dimensions: 14,
        surpassed_dimensions: 14,
        gap_dimensions: 0,
        target_gap_dimensions: 1,
        focus_gap_dimensions: 1,
        all_dimensions_surpassed: true,
        largest_gap: 0,
        largest_effective_gap: 1,
      },
      next_focus: [],
      ecosystem_readiness: {
        schema: "echo.ecosystem_readiness.v1",
        score: 1,
        passed: 4,
        total: 4,
        missing_count: 0,
        topics: [],
        next_actions: [],
      },
      parity_certification: {
        schema: "echo.parity_certification.v1",
        passed: 17,
        total: 17,
        ready: true,
        by_kind: {
          parity: { passed: 6, total: 6 },
          operational_excellence: { passed: 4, total: 4 },
          advantage: { passed: 7, total: 7 },
        },
        requirements: [],
        dimension_score_floors: {
          product_experience: 97,
          browser_desktop: 97,
          ecosystem_maturity: 94,
          differentiated_agent_os: 97,
        },
        dimension_evidence: {},
        next_actions: [],
      },
      codex_gap: {
        schema: "echo.codex_gap_report.v1",
        combined_score: 1,
        verdict: "differentiated",
        next_focus: [],
      },
    });
    api.fetchE2ESurpassCertification.mockResolvedValue({
      schema: "echo.e2e_surpass_certification.v1",
      target_score: 95,
      ready: true,
      verdict: "surpassed",
      summary: {
        scorecard_echo: 97,
        scorecard_best_external: 97,
        scorecard_evidence_adjusted_echo: 97,
        automation_echo: 95,
        automation_codex: 93,
        quality_ready: 6,
        quality_total: 6,
        all_dimensions_surpassed: true,
        scorecard_gap_dimensions: 0,
        automation_gap_dimensions: 0,
        behavioral_ready: true,
        behavioral_echo_pass_pow_k: 1,
        behavioral_codex_pass_pow_k: 0.96,
      },
      checks: [
        {
          id: "scorecard_overall",
          title: "Agent scorecard overall clears target",
          passed: true,
          score: 97,
          target: 95,
        },
        {
          id: "automation_overall",
          title: "Automation radar clears target",
          passed: true,
          score: 95,
          target: 95,
        },
        {
          id: "quality_ready",
          title: "Quality reports are ready",
          passed: true,
          score: 6,
          target: 6,
        },
      ],
      scorecard: {
        schema: "echo.agent_competitor_scorecard.v1",
        overall: { codex: 97, echo: 97 },
        evidence_adjusted_overall: { codex: 97, echo: 97 },
        verdict: "competitive",
        evidence_adjusted_verdict: "competitive",
        surpass_summary: { all_dimensions_surpassed: true },
        next_focus: [],
      },
      automation: {
        schema: "echo.automation_radar.v1",
        overall: { codex: 93, echo: 95 },
        verdict: "leading",
        next_focus: [],
        gap_count: 0,
      },
      quality: [],
      behavioral: {
        schema: "echo.behavioral_surpass_evidence.v1",
        ready: true,
        verdict: "surpassed",
        systems: {
          echo: {
            aggregate_pass_pow_k: 1,
            total_cases: 14,
            valid_cases: 14,
          },
          codex: {
            aggregate_pass_pow_k: 0.96,
            total_cases: 14,
            valid_cases: 14,
          },
        },
        next_actions: [],
      },
      next_actions: [],
    });
    pluginApi.fetchPluginSmokeSummary.mockResolvedValue({
      schema: "echo.codex_plugin_smoke_summary.v1",
      total: 2,
      ok_count: 1,
      failed_count: 1,
      review_required_count: 1,
      warning_count: 1,
      failed: [
        {
          plugin_id: "empty",
          plugin_name: "Empty",
          issues: ["plugin exposes no capabilities"],
        },
      ],
      review_required: [
        {
          plugin_id: "research",
          plugin_name: "Research",
          reason: "local plugin manifest smoke check",
        },
      ],
      warnings: [
        {
          plugin_id: "research",
          plugin_name: "Research",
          warnings: [
            "MCP-capable plugin has no explicit permissions declaration",
          ],
        },
      ],
      compatibility: {
        schema: "echo.codex_plugin_compatibility.v1",
        verdict: "fail",
        passed: 3,
        total: 4,
        surface_totals: {
          capabilities: 1,
          skills: 1,
          apps: 0,
          mcp: 1,
          commands: 0,
        },
        requirements: [
          {
            id: "no_smoke_failures",
            passed: false,
            detail: "1 plugin smoke failure(s)",
          },
        ],
        next_actions: ["Fix plugins with failed local smoke checks."],
      },
    });
    pluginApi.fetchPluginLifecycleHistory.mockResolvedValue({
      schema: "echo.plugin_lifecycle_history.v1",
      total: 1,
      items: [
        {
          schema: "echo.plugin_lifecycle_transaction.v1",
          ts: "2026-07-18T00:00:00Z",
          transaction_id: "tx-1",
          plugin_id: "research",
          operation: "upgrade",
          status: "committed",
          previous_version: "1.0.0",
          version: "1.1.0",
          rollback_available: true,
        },
      ],
    });
    pluginApi.fetchPluginPublisherTrust.mockResolvedValue({
      schema: "echo.plugin_publisher_trust_report.v1",
      path: "/tmp/plugin-publishers.json",
      exists: true,
      publisher_count: 1,
      key_count: 1,
      active_key_count: 1,
      revoked_key_count: 0,
      rotation_due_count: 0,
      ready: true,
      publishers: [
        {
          publisher_id: "acme",
          display_name: "Acme",
          active_key_count: 1,
          rotation_due_count: 0,
          keys: [
            {
              key_id: "release-2026",
              algorithm: "ed25519",
              status: "active",
              public_key_fingerprint: "sha256:0123456789abcdef",
              created_at: "2026-07-18T00:00:00Z",
              age_days: 0,
              rotation_due: false,
              replaces: "",
              replaced_by: "",
              retired_at: "",
              revoked_at: "",
              revocation_reason: "",
            },
          ],
        },
      ],
      next_actions: [],
    });
    api.fetchAgentTraceProcessTimeline.mockResolvedValue({
      schema: "echo.process_timeline.v1",
      task_id: "turn-1",
      overview: {
        status: "completed",
        score: 0.92,
        approval_count: 1,
        experience_record_count: 2,
      },
      timeline: [
        {
          lane: "execution",
          kind: "task_start",
          title: "Task started",
          text: "Build report",
        },
      ],
    });
    api.decideAgentTraceReviewQueueItem.mockResolvedValue({
      id: "rq-1",
      status: "promoted",
    });
    api.decideSubagentPolicy.mockResolvedValue({
      schema: "echo.subagent_policy.v1",
      role: "virtual-research-competitor-analyst",
      action: "retire",
      policy: { status: "retired" },
      summary: {
        schema: "echo.subagent_policy.v1",
        policies: {},
        policy_count: 1,
        retired_count: 1,
        watch_count: 0,
        lastUpdated: "2026-06-19T00:00:00Z",
      },
    });
    api.applyAgentTraceReviewQueuePromotions.mockResolvedValue({
      schema: "echo.promotion_applier.v1",
      dry_run: false,
      applied: 1,
      failed: 0,
      skipped: 0,
      results: [],
      replay_gate: {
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
      },
      override_replay_gate: false,
    });
    api.installAgentTracePolicyReviewRuleDraft.mockResolvedValue({
      schema: "echo.policy_review_rule_install.v1",
      installed: true,
      draft_id: "prd-1",
      rule: {
        effect: "deny",
        tool: "exec_shell",
        args_contains: "",
        reason: "no destructive shell",
      },
      policy_rule_count: 3,
    });
    api.installAutomationPolicyRuleDraft.mockResolvedValue({
      schema: "echo.policy_review_rule_install.v1",
      installed: true,
      draft_id: "auto-prd-1",
      source_kind: "automation_policy_review",
      rule: {
        effect: "deny",
        tool: "computer_execute_token",
        args_contains: "",
        reason:
          "Desktop execute tokens can move the mouse and type on the host.",
      },
      policy_rule_count: 4,
    });
    api.queueAgentTraceTaskRunReview.mockResolvedValue({
      created: 0,
      updated: 1,
      total: 3,
      items: [],
    });
    api.queueLatestBrowserSessionReplayCase.mockResolvedValue({
      ok: true,
      schema: "echo.browser_session_replay_case_queue.v1",
      queue: {
        created: 1,
        updated: 0,
        total: 4,
        items: [],
      },
    });
    api.queueRepairRoutePromotionCandidates.mockResolvedValue({
      schema: "echo.repair_route_promotion_queue.v1",
      created: 1,
      updated: 0,
      candidates: [],
      items: [],
    });
    api.queueBrowserDesktopRepairRecipes.mockResolvedValue({
      schema: "echo.browser_desktop_repair_recipe_queue.v1",
      created: 1,
      updated: 0,
      recipes: [],
      items: [],
    });
    api.rejectStaleBrowserDesktopReplayArtifacts.mockResolvedValue({
      schema: "echo.browser_desktop_stale_replay_artifact_rejection.v1",
      inspected: 3,
      rejected_count: 1,
      archived_recipe_count: 2,
      skipped_count: 0,
      rejected: [],
      archived_recipes: [],
    });
    api.rerunBrowserDesktopRepairRecipeEvidenceBatch.mockResolvedValue({
      schema: "echo.browser_desktop_repair_recipe_rerun_batch.v1",
      attempted: 1,
      passed: 1,
      failed: 0,
      results: [],
    });
    api.queueComputerActivityReplayCase.mockResolvedValue({
      ok: true,
      schema: "echo.computer_activity_replay_case_queue.v1",
      queue: {
        created: 0,
        updated: 1,
        total: 4,
        items: [],
      },
    });
    api.queueReplayEvidenceHint.mockResolvedValue({
      ok: true,
      schema: "echo.computer_activity_replay_case_queue.v1",
      queue: {
        created: 1,
        updated: 0,
        total: 5,
        items: [],
      },
    });
    api.queueAgentScorecardGaps.mockResolvedValue({
      ok: true,
      schema: "echo.agent_scorecard_gap_queue.v1",
      created: 1,
      updated: 0,
      total: 1,
      items: [],
      scorecard: {
        overall: { echo: 97 },
        verdict: "competitive",
        evidence_adjusted_overall: { echo: 97 },
        below_target_count: 1,
      },
    });
    api.takeoverTaskRun.mockResolvedValue({
      schema: "echo.task_run_takeover.v1",
      task_run: { task_id: "task-expired-loop", status: "running" },
      lease_health: { state: "ok", recommended_action: "monitor" },
    });
}
