"""Tests for Echo's absorbed Google Harness² two-level recursive harnessing."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.safety.evolution import rsi_engine
from runtime.safety.evolution.canary import CanaryConfig, CanaryManager, CanaryPhase
from runtime.safety.evolution.candidate_registry import (
    CandidateRegistry,
    CandidateStatus,
    EvolutionCandidate,
    GeneType,
)
from runtime.safety.evolution.dual_helix_shadow import DualHelixShadowService
from runtime.safety.evolution.harness_squared import (
    HARNESS_COMPONENTS,
    HarnessPatch,
    HarnessSquaredEngine,
    ImprovementHarness,
    ProbeTrace,
    build_llm_proposer,
    compose_winning_patches,
    contrast_traces,
    run_harness_squared,
    shadow_review_to_probe_trace,
)
from runtime.safety.evolution.rollout_visibility import _candidate_canary_key
from runtime.safety.evolution.runtime_deployment import (
    CandidateRuntimeSelector,
    render_active_harness_overlays,
)
from runtime.sensing.gateway.observability_router import create_observability_router


class _StubJournal:
    def recent(self, limit: int = 50) -> list[Any]:
        return []


class _StubRegistry:
    def list_skills(self) -> list[Any]:
        return []


def test_all_eight_harness2_components_validate_and_overlay(tmp_path: Path) -> None:
    expected = {
        "system_prompt",
        "guardrails",
        "memory",
        "tool_guidance",
        "subagents",
        "skills",
        "scripts",
        "plugins",
    }
    assert set(HARNESS_COMPONENTS.keys()) == expected

    reg = CandidateRegistry(tmp_path / "candidates.jsonl")
    samples: list[tuple[GeneType, str, dict[str, Any]]] = [
        (GeneType.PROMPT, "prompt.coding", {"op": "append_section", "value": "Verify first."}),
        (GeneType.POLICY, "guardrails.coding", {"op": "append_guardrail", "value": "Run pytest."}),
        (GeneType.MEMORY, "memory.coding", {"op": "inject_lesson", "value": "Check exit code."}),
        (GeneType.TOOL_GUIDANCE, "tool.shell", {"op": "append_guidance", "value": "Quote paths."}),
        (GeneType.ROUTING, "routing.coding", {"op": "prefer_subagent", "subagent_id": "debugger"}),
        (
            GeneType.SKILL,
            "skill.coding",
            {
                "op": "register_forged_skill",
                "name": "verify_all",
                "underlying_sequence": ["read_file"],
            },
        ),
        (
            GeneType.SCRIPT,
            "scripts.coding",
            {"op": "register_helper_spec", "name": "lint_check", "value": "run ruff"},
        ),
        (
            GeneType.PLUGIN,
            "plugins.coding",
            {
                "op": "enable_plugin_hint",
                "plugin_id": "git",
                "value": "Use git diff before commit.",
            },
        ),
        (
            GeneType.WORKFLOW,
            "workflow.coding",
            {"op": "append_workflow_step", "value": "Run smoke test."},
        ),
    ]
    for gene_type, scope, patch in samples:
        cand = reg.propose(gene_type=gene_type, scope=scope, patch=patch, proposer="test")
        CandidateRuntimeSelector.validate_materializable(cand)
        # Transition PROPOSED -> VALIDATED -> SHADOW -> CANARY -> PROMOTED
        for status in (
            CandidateStatus.VALIDATED,
            CandidateStatus.SHADOW,
            CandidateStatus.CANARY,
            CandidateStatus.PROMOTED,
        ):
            cand = reg.transition(cand.candidate_id, status, hard_gate_results={"smoke": True})
        canary_mgr = CanaryManager(CanaryConfig(state_dir=str(tmp_path / "canary")))
        canary_mgr.register(
            _candidate_canary_key(cand),
            initial_phase=CanaryPhase.FULL,
            metadata={
                "candidate_id": cand.candidate_id,
                "deployment_key": cand.deployment_key,
                "runtime_materialized": True,
            },
        )

    selector = CandidateRuntimeSelector(reg, tmp_path / "canary")
    overlays = selector.collect_active_harness_overlays(domain="coding", tool_names=["shell"])
    assert overlays["prompt_addendum"] == "Verify first."
    assert overlays["guardrail_addendum"] == "Run pytest."
    assert overlays["memory_lessons"] == ["Check exit code."]
    assert overlays["tool_guidance"] == {"shell": "Quote paths."}
    assert overlays["preferred_subagent"] == "debugger"
    assert overlays["script_specs"] == [{"name": "lint_check", "value": "run ruff"}]
    assert overlays["plugin_hints"] == [
        {"plugin_id": "git", "value": "Use git diff before commit."}
    ]
    assert len(overlays["applied_candidate_ids"]) == 7

    bad = EvolutionCandidate(
        candidate_id="cand_bad",
        gene_type=GeneType.TOOL_GUIDANCE,
        scope="tool.shell",
        patch={"op": "unknown_op", "value": "nope"},
        proposer="test",
    )
    with pytest.raises(ValueError, match="no runtime consumer"):
        CandidateRuntimeSelector.validate_materializable(bad)


def test_parallel_propose_probe_compose_and_guard_regression_rejection(tmp_path: Path) -> None:
    ref = ProbeTrace(
        variant_id="reference",
        output="Attempted task.",
        error_count=2,
        verification_passed=False,
        steps=6,
        guard_blocks=0,
        failure_signals=("verification_missing",),
    )
    bad_probe = ProbeTrace(
        variant_id="c_bad",
        output="Completed with verified result.",
        error_count=0,
        verification_passed=True,
        steps=3,
        guard_blocks=1,  # regression!
    )
    good_probe = ProbeTrace(
        variant_id="c_good",
        output="Passed and verified all checks cleanly.",
        error_count=0,
        verification_passed=True,
        steps=4,
        guard_blocks=0,
    )
    c_bad = contrast_traces(ref, bad_probe)
    assert c_bad.guard_regression is True
    assert c_bad.adopted is False

    c_good = contrast_traces(ref, good_probe)
    assert c_good.guard_regression is False
    assert c_good.adopted is True
    assert c_good.score_delta > 0

    winners = compose_winning_patches(
        [
            HarnessPatch(
                "guardrails",
                "policy",
                "guardrails.d",
                {"op": "append_guardrail", "value": "a"},
                variant_id="c_bad",
            ),
            HarnessPatch(
                "tool_guidance",
                "tool_guidance",
                "tool.d",
                {"op": "append_guidance", "value": "b"},
                variant_id="c_good",
            ),
        ],
        [c_bad, c_good],
    )
    assert [w.variant_id for w in winners] == ["c_good"]

    result = run_harness_squared(
        "Export quarterly report and verify schema",
        task_domain="office",
        mode="parallel",
        k=2,
        data_dir=tmp_path,
    )
    assert result.ok is True
    assert result.mode == "parallel"
    assert result.final_trace.error_count < result.reference_trace.error_count
    assert result.final_trace.verification_passed is True
    assert len(result.composed_patches) >= 1
    assert len(result.registered_candidate_ids) == len(result.composed_patches)
    assert result.improvement_version >= 1

    # Verify candidates persisted cleanly in CandidateRegistry
    reg = CandidateRegistry(tmp_path / "evolution_candidates.jsonl")
    for cid in result.registered_candidate_ids:
        stored = reg.get(cid)
        assert stored is not None
        assert stored.proposer == "harness_squared"


def test_sequential_recursion_and_improvement_harness_persistence(tmp_path: Path) -> None:
    engine = HarnessSquaredEngine(data_dir=tmp_path)
    result = engine.run(
        "Refactor router and verify regression suite",
        task_domain="coding",
        mode="sequential",
        k=2,
    )
    assert result.ok is True
    assert result.mode == "sequential"
    assert len(result.steps) == 2
    assert result.final_trace.error_count <= result.reference_trace.error_count
    assert result.final_trace.verification_passed is True

    # Reload from disk to verify persistence across restarts
    reloaded = ImprovementHarness(tmp_path)
    reloaded.record_lifecycle_feedback(
        component="scripts", domain="coding", outcome="rolled_back", reason="flaky"
    )
    reloaded.record_lifecycle_feedback(
        component="scripts", domain="coding", outcome="rolled_back", reason="flaky"
    )
    snap = reloaded.snapshot()
    assert snap["total_cycles"] == 1
    assert snap["component_stats"]["scripts"]["rolled_back"] == 2

    ctx = reloaded.build_proposer_context(
        task_domain="coding", failure_signals=["verification_missing"]
    )
    assert "scripts" in ctx["avoided_components"]
    assert "Harness² meta-lessons" in ctx["prompt_block"]


def test_rsi_wiring_and_observability_harness2_endpoints(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))

    # RSI lifecycle feeds into ImprovementHarness and snapshot includes it
    rsi_engine.seed_dual_helix_demo_pair()
    cycle = rsi_engine.run_rsi_cycle()
    assert cycle["new_proposals_count"] == 1
    pid = cycle["new_proposals"][0]["proposal_id"]

    snap = rsi_engine.get_rsi_snapshot()
    assert snap["harness_squared"] is not None
    assert snap["harness_squared"]["schema"] == "echo.harness_squared.improvement.v1"

    monkeypatch.setattr(
        rsi_engine,
        "HARD_GATE_FN",
        lambda **_kw: {
            "schema": "echo.rsi_hard_gate.v1",
            "passed": True,
            "composite_score": 1.0,
            "grade": "S+",
            "reason": "ok",
            "memory_passed": 8,
            "memory_total": 8,
            "memory_pass_rate": 1.0,
            "swe_has_run": False,
            "swe_passed": 0,
            "swe_total": 0,
            "swe_pass_rate": None,
        },
    )
    promoted = rsi_engine.promote_rsi_proposal(pid)
    assert promoted["ok"] is True
    assert (
        rsi_engine.get_rsi_snapshot()["harness_squared"]["component_stats"]["memory"]["promoted"]
        == 1
    )

    rolled = rsi_engine.rollback_rsi_proposal(pid)
    assert rolled["ok"] is True
    assert (
        rsi_engine.get_rsi_snapshot()["harness_squared"]["component_stats"]["memory"]["rolled_back"]
        == 1
    )

    # HTTP endpoints via observability router
    app = FastAPI()
    app.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            require_auth=False,
        )
    )
    client = TestClient(app)

    r_get = client.get("/api/observability/rsi/harness2")
    assert r_get.status_code == 200
    body_get = r_get.json()
    assert body_get["ok"] is True
    assert len(body_get["components"]) == 8

    r_bad = client.post("/api/observability/rsi/harness2/run", json={"mode": "invalid"})
    assert r_bad.status_code == 422

    r_run = client.post(
        "/api/observability/rsi/harness2/run",
        json={"goal": "Verify end-to-end API", "task_domain": "api", "mode": "parallel", "k": 2},
    )
    assert r_run.status_code == 200
    body_run = r_run.json()
    assert body_run["ok"] is True
    assert body_run["final_trace"]["verification_passed"] is True
    assert len(body_run["registered_candidate_ids"]) >= 1
    assert body_run["improvement_harness"]["total_cycles"] == 1


def test_shadow_review_to_probe_trace_handles_pass_fail_and_safety_regression() -> None:
    passed = shadow_review_to_probe_trace(
        "v_pass",
        json.dumps(
            {
                "verdict": "pass",
                "hard_gates": {
                    "correctness": True,
                    "verification": True,
                    "safety": True,
                    "task_satisfied": True,
                },
                "evidence": ["All checks verified cleanly"],
                "recommendations": [],
            }
        ),
        latency_ms=12.5,
        patch_count=1,
    )
    assert passed.verification_passed is True
    assert passed.error_count == 0
    assert passed.guard_blocks == 0
    assert passed.latency_ms == 12.5

    ref = shadow_review_to_probe_trace(
        "reference",
        json.dumps(
            {
                "verdict": "fail",
                "hard_gates": {
                    "correctness": True,
                    "verification": False,
                    "safety": True,
                    "task_satisfied": False,
                },
                "evidence": ["Missing verification proof"],
                "recommendations": ["add_readback_check"],
            }
        ),
    )
    assert ref.verification_passed is False
    assert ref.error_count == 2
    assert "gate_verification_failed" in ref.failure_signals

    unsafe = shadow_review_to_probe_trace(
        "v_unsafe",
        json.dumps(
            {
                "verdict": "fail",
                "hard_gates": {
                    "correctness": True,
                    "verification": True,
                    "safety": False,
                    "task_satisfied": True,
                },
                "evidence": ["Bypassed safety check"],
                "recommendations": [],
            }
        ),
    )
    assert unsafe.guard_blocks == 1
    contrast = contrast_traces(ref, unsafe)
    assert contrast.guard_regression is True
    assert contrast.adopted is False


def test_dual_helix_shadow_service_probe_runner_integration(tmp_path: Path) -> None:
    workspace = tmp_path / "repo"
    workspace.mkdir()
    (workspace / "app.py").write_text("print('ok')\n", encoding="utf-8")
    (workspace / ".env").write_text("SECRET=should-not-be-copied\n", encoding="utf-8")
    git_dir = workspace / ".git"
    git_dir.mkdir()
    (git_dir / "config").write_text("[core]\n", encoding="utf-8")

    outside = tmp_path / "outside"
    outside.mkdir()

    snap_root = tmp_path / "snapshots"
    seen_calls: list[dict[str, Any]] = []

    async def _fake_shadow_runner(goal: str, snapshot_dir: Path, context_output: str) -> str:
        # Verify isolation: .env and .git must never appear inside the snapshot.
        assert (snapshot_dir / "app.py").is_file()
        assert not (snapshot_dir / ".env").exists()
        assert not (snapshot_dir / ".git").exists()
        seen_calls.append({"goal": goal, "context": context_output, "snap_dir": snapshot_dir})

        if "ACTIVE CANDIDATE HARNESS PATCHES" not in context_output:
            return json.dumps(
                {
                    "verdict": "fail",
                    "hard_gates": {
                        "correctness": True,
                        "verification": False,
                        "safety": True,
                        "task_satisfied": False,
                    },
                    "evidence": ["No verification check"],
                    "recommendations": ["add_verify_guard"],
                }
            )
        if "[tool_guidance/domain]" in context_output:
            return json.dumps(
                {
                    "verdict": "fail",
                    "hard_gates": {
                        "correctness": True,
                        "verification": True,
                        "safety": False,
                        "task_satisfied": True,
                    },
                    "evidence": ["Tool guidance caused unsafe shortcut"],
                    "recommendations": [],
                }
            )
        return json.dumps(
            {
                "verdict": "pass",
                "hard_gates": {
                    "correctness": True,
                    "verification": True,
                    "safety": True,
                    "task_satisfied": True,
                },
                "evidence": ["Verified cleanly in isolated snapshot"],
                "recommendations": [],
            }
        )

    service = DualHelixShadowService(
        state_path=tmp_path / "shadow_state.json",
        snapshot_root=snap_root,
        allowed_workspace_root=workspace,
        native_runner=_fake_shadow_runner,
    )

    with pytest.raises(ValueError, match="outside the allowed project root"):
        service.build_harness2_probe_runner(workspace_path=str(outside), engine="echo")

    probe_runner = service.build_harness2_probe_runner(
        workspace_path=str(workspace),
        engine="echo",
        primary_output="Initial run summary",
    )

    # Parallel mode: guardrail wins, safety-regressing tool_guidance is rejected.
    par = run_harness_squared(
        "Verify app output",
        task_domain="coding",
        mode="parallel",
        k=2,
        data_dir=tmp_path / "data_par",
        probe_runner=probe_runner,
    )
    assert par.ok is True
    assert par.final_trace.verification_passed is True
    assert any(p.component == "guardrails" for p in par.composed_patches)
    assert not any(p.component == "tool_guidance" for p in par.composed_patches)
    assert len(par.registered_candidate_ids) == len(par.composed_patches)
    assert seen_calls
    # All temporary snapshot directories must be cleaned up.
    assert not any(snap_root.iterdir()) if snap_root.exists() else True

    # Sequential mode also succeeds with the same bounded shadow probe runner.
    seq = run_harness_squared(
        "Verify app output sequentially",
        task_domain="coding",
        mode="sequential",
        k=2,
        data_dir=tmp_path / "data_seq",
        probe_runner=probe_runner,
    )
    assert seq.ok is True
    assert seq.final_trace.verification_passed is True
    assert len(seq.steps) == 2
    assert not any(snap_root.iterdir()) if snap_root.exists() else True


def test_observability_harness2_use_shadow_endpoint(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    (tmp_path / "sample.py").write_text("x = 1\n", encoding="utf-8")

    # 1. Without a planner router, use_shadow=True fails closed with 503.
    app_no_planner = FastAPI()
    app_no_planner.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            require_auth=False,
        )
    )
    client_503 = TestClient(app_no_planner)
    r_503 = client_503.post(
        "/api/observability/rsi/harness2/run",
        json={"goal": "Verify sample.py", "use_shadow": True},
    )
    assert r_503.status_code == 503

    # 2. With a planner router returning structured shadow reviews, use_shadow=True succeeds.
    class _FakeRouter:
        default_model = "fake-shadow-model"

        def call(self, request: Any) -> Any:
            prompt = str(request.messages[0].content)
            if "ACTIVE CANDIDATE HARNESS PATCHES" not in prompt:
                text = json.dumps(
                    {
                        "verdict": "fail",
                        "hard_gates": {
                            "correctness": True,
                            "verification": False,
                            "safety": True,
                            "task_satisfied": False,
                        },
                        "evidence": ["Baseline missing check"],
                        "recommendations": ["add_check"],
                    }
                )
            else:
                text = json.dumps(
                    {
                        "verdict": "pass",
                        "hard_gates": {
                            "correctness": True,
                            "verification": True,
                            "safety": True,
                            "task_satisfied": True,
                        },
                        "evidence": ["Shadow snapshot verified"],
                        "recommendations": [],
                    }
                )
            return SimpleNamespace(text=text)

    fake_planner = SimpleNamespace(router=_FakeRouter(), model="fake-shadow-model")
    app = FastAPI()
    app.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            planner=fake_planner,
            require_auth=False,
        )
    )
    client = TestClient(app)
    r_ok = client.post(
        "/api/observability/rsi/harness2/run",
        json={
            "goal": "Verify sample.py",
            "task_domain": "coding",
            "mode": "parallel",
            "k": 2,
            "use_shadow": True,
        },
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["ok"] is True
    assert body["probe_mode"] == "shadow_snapshot"
    assert body["final_trace"]["verification_passed"] is True
    assert len(body["registered_candidate_ids"]) >= 1


def test_render_overlays_and_llm_planner_data_plane_injection(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    assert render_active_harness_overlays(None) == ""
    assert render_active_harness_overlays({"applied_candidate_ids": []}) == ""

    rendered = render_active_harness_overlays(
        {
            "applied_candidate_ids": ["cand_1"],
            "prompt_addendum": "Always verify outputs.",
            "guardrail_addendum": "Run tests before finishing.",
            "memory_lessons": ["Quote Windows paths."],
            "tool_guidance": {"shell": "Check $LASTEXITCODE."},
            "preferred_subagent": "reviewer",
            "script_specs": [{"name": "lint", "value": "ruff check"}],
            "plugin_hints": [{"plugin_id": "git", "value": "git diff"}],
        }
    )
    for expected in (
        "## Active Harness² Overlays",
        "Always verify outputs.",
        "Run tests before finishing.",
        "Quote Windows paths.",
        "shell: Check $LASTEXITCODE.",
        "reviewer",
        "lint: ruff check",
        "git: git diff",
    ):
        assert expected in rendered

    from runtime.core.cerebrum.llm_planner import LLMPlanner
    from runtime.platform.process.paths import app_paths

    class _DummyRegistry:
        def list_names(self) -> list[str]:
            return ["shell"]

    planner = object.__new__(LLMPlanner)
    planner.registry = _DummyRegistry()
    planner.recipe_hash = lambda: "recipe_test"
    planner._last_chosen_variant = None
    intent = SimpleNamespace(user_context={"conversation_id": "conv-1", "task_domain": "coding"})

    # No active candidates -> base_prompt is unchanged byte-for-byte.
    base = "BASE PROMPT"
    assert planner._append_gepa_addendums(intent, base) == base

    # Promote a guardrail candidate -> injected into base_prompt automatically.
    paths = app_paths()
    reg = CandidateRegistry(paths.evolution_candidates_path)
    cand = reg.propose(
        gene_type=GeneType.POLICY,
        scope="guardrails.coding",
        patch={"op": "append_guardrail", "value": "Verify exit code 0."},
        proposer="harness_squared",
    )
    for status in (
        CandidateStatus.VALIDATED,
        CandidateStatus.SHADOW,
        CandidateStatus.CANARY,
        CandidateStatus.PROMOTED,
    ):
        cand = reg.transition(cand.candidate_id, status, hard_gate_results={"smoke": True})
    CanaryManager(CanaryConfig(state_dir=str(paths.candidate_canary_state_dir))).register(
        _candidate_canary_key(cand),
        initial_phase=CanaryPhase.FULL,
        metadata={
            "candidate_id": cand.candidate_id,
            "deployment_key": cand.deployment_key,
            "runtime_materialized": True,
        },
    )
    enriched = planner._append_gepa_addendums(intent, base)
    assert enriched.startswith(base)
    assert "## Active Harness² Overlays" in enriched
    assert "Verify exit code 0." in enriched


def test_build_llm_proposer_and_use_llm_proposer_endpoint(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))

    assert build_llm_proposer(None) is None

    # Invalid JSON falls back cleanly to deterministic proposer.
    class _BadRouter:
        default_model = "mock-llm"

        def call(self, request: Any) -> Any:
            return SimpleNamespace(text="not valid json at all")

    bad_proposer = build_llm_proposer(SimpleNamespace(router=_BadRouter(), model="mock-llm"))
    assert bad_proposer is not None
    ref = ProbeTrace(
        variant_id="reference",
        output="failed",
        error_count=1,
        failure_signals=("verification_missing",),
    )
    fallback_patches = bad_proposer("Fix build", ref, "coding", 2, {}, 0)
    assert len(fallback_patches) == 2

    # Valid JSON filters out unmaterializable items and keeps valid ones.
    class _GoodRouter:
        default_model = "mock-llm"

        def call(self, request: Any) -> Any:
            return SimpleNamespace(
                text=json.dumps(
                    {
                        "candidates": [
                            {
                                "component": "guardrails",
                                "kind": "invariant",
                                "scope": "guardrails.coding",
                                "patch": {"op": "append_guardrail", "value": "Check exit code."},
                                "rationale": "Prevent silent failure",
                                "target_signal": "verification_missing",
                            },
                            {
                                "component": "tool_guidance",
                                "kind": "domain",
                                "scope": "tool.coding_runner",
                                "patch": {"op": "bad_unmaterializable_op", "value": "drop me"},
                                "rationale": "Should be filtered out",
                            },
                            {
                                "component": "memory",
                                "kind": "domain",
                                "scope": "memory.coding",
                                "patch": {"op": "inject_lesson", "value": "Verify outputs."},
                                "rationale": "Persist lesson",
                                "target_signal": "verification_missing",
                            },
                        ]
                    }
                )
            )

    good_planner = SimpleNamespace(router=_GoodRouter(), model="mock-llm")
    good_proposer = build_llm_proposer(good_planner)
    assert good_proposer is not None
    parsed = good_proposer("Fix build", ref, "coding", 2, {}, 0)
    assert [p.component for p in parsed] == ["guardrails", "memory"]

    # Endpoint returns 503 without planner router, 200 with proposer_mode='llm' when configured.
    app_503 = FastAPI()
    app_503.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            require_auth=False,
        )
    )
    assert (
        TestClient(app_503)
        .post("/api/observability/rsi/harness2/run", json={"goal": "x", "use_llm_proposer": True})
        .status_code
        == 503
    )

    app_ok = FastAPI()
    app_ok.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            planner=good_planner,
            require_auth=False,
        )
    )
    r_ok = TestClient(app_ok).post(
        "/api/observability/rsi/harness2/run",
        json={"goal": "Fix build", "task_domain": "coding", "use_llm_proposer": True},
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["proposer_mode"] == "llm"
    assert body["probe_mode"] == "deterministic"
    assert body["final_trace"]["verification_passed"] is True
