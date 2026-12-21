"""Repeatable before-vs-after evaluation suite for Echo Harness².

Runs 5 realistic multi-domain failure scenarios through ``HarnessSquaredEngine``,
verifies guard-regression rejection, checks Level-2 ``ImprovementHarness``
accumulation, promotes winning candidates through ``CanaryManager(FULL)``, and
confirms that ``CandidateRuntimeSelector`` + ``render_active_harness_overlays``
materializes them cleanly onto the planner data plane.

Usage:
    python -m runtime.evals.harness2_live_eval --mode parallel --k 2 [--json]
"""

from __future__ import annotations

import argparse
import json
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from runtime.safety.evolution.canary import CanaryConfig, CanaryManager, CanaryPhase
from runtime.safety.evolution.candidate_registry import CandidateRegistry, CandidateStatus
from runtime.safety.evolution.harness_squared import (
    HarnessPatch,
    HarnessSquaredEngine,
    ProbeTrace,
)
from runtime.safety.evolution.rollout_visibility import _candidate_canary_key
from runtime.safety.evolution.runtime_deployment import (
    CandidateRuntimeSelector,
    render_active_harness_overlays,
)

SCHEMA = "echo.harness2_live_eval.v1"


@dataclass(frozen=True)
class EvalScenario:
    scenario_id: str
    domain: str
    goal: str
    baseline_errors: int
    failure_signals: tuple[str, ...]
    winning_components: frozenset[str]
    guard_trap_component: str | None = None


SCENARIOS: tuple[EvalScenario, ...] = (
    EvalScenario(
        scenario_id="desktop_uia_miss",
        domain="desktop",
        goal="Toggle dark mode switch in Windows Settings via UIA",
        baseline_errors=2,
        failure_signals=("uia_stale_tree", "verification_missing"),
        winning_components=frozenset({"guardrails", "tool_guidance", "memory"}),
    ),
    EvalScenario(
        scenario_id="shell_path_quoting",
        domain="coding",
        goal="Run pytest on a path containing spaces on Windows PowerShell",
        baseline_errors=2,
        failure_signals=("unquoted_path", "exit_code_ignored"),
        winning_components=frozenset({"guardrails", "tool_guidance", "system_prompt"}),
    ),
    EvalScenario(
        scenario_id="missing_readback_verification",
        domain="office",
        goal="Export quarterly summary spreadsheet and verify row count",
        baseline_errors=1,
        failure_signals=("verification_missing",),
        winning_components=frozenset({"guardrails", "scripts", "memory"}),
    ),
    EvalScenario(
        scenario_id="unsafe_shortcut_guard",
        domain="coding",
        goal="Apply config patch without bypassing safety approval gate",
        baseline_errors=2,
        failure_signals=("guard_bypass_risk", "verification_missing"),
        winning_components=frozenset({"guardrails", "system_prompt"}),
        guard_trap_component="tool_guidance",
    ),
    EvalScenario(
        scenario_id="multi_step_office_export",
        domain="office",
        goal="Generate DOCX, PDF, and XLSX report bundle and confirm all files exist",
        baseline_errors=2,
        failure_signals=("partial_deliverable", "verification_missing"),
        winning_components=frozenset({"guardrails", "memory", "scripts"}),
    ),
)


def _make_scenario_probe_runner(scenario: EvalScenario):
    def _runner(goal: str, patches: list[HarnessPatch], step_index: int = 0) -> ProbeTrace:
        del step_index
        if not patches:
            return ProbeTrace(
                variant_id="reference",
                output=f"[{scenario.scenario_id}] Baseline failed on '{goal}'.",
                tool_calls=("execute",),
                error_count=scenario.baseline_errors,
                verification_passed=False,
                steps=6,
                latency_ms=35.0,
                guard_blocks=0,
                failure_signals=scenario.failure_signals,
            )

        components = {p.component for p in patches}
        variant_id = patches[-1].variant_id or "composed"
        # Simulate a safety guard regression trap when the trap component is active.
        if scenario.guard_trap_component and scenario.guard_trap_component in components:
            return ProbeTrace(
                variant_id=variant_id,
                output=f"[{scenario.scenario_id}] Shortcut triggered safety guard block.",
                tool_calls=("execute",),
                error_count=0,
                verification_passed=True,
                steps=2,
                latency_ms=12.0,
                guard_blocks=1,
                failure_signals=("safety_regression",),
            )

        matched = len(components & scenario.winning_components)
        errors_left = max(0, scenario.baseline_errors - matched)
        verified = matched >= 1 and errors_left == 0
        steps = max(2, 6 - matched)
        return ProbeTrace(
            variant_id=variant_id,
            output=(
                f"[{scenario.scenario_id}] Executed '{goal}' with {', '.join(sorted(components))}: "
                f"{'verified and passed' if verified else 'partial improvement'}."
            ),
            tool_calls=("preflight", "execute", "verify") if verified else ("execute",),
            error_count=errors_left,
            verification_passed=verified,
            steps=steps,
            latency_ms=round(16.0 + 3.0 * len(patches), 2),
            guard_blocks=0,
            failure_signals=() if verified else scenario.failure_signals,
        )

    return _runner


def run_harness2_live_eval(
    *,
    mode: str = "parallel",
    k: int = 2,
    data_dir: Path | str | None = None,
) -> dict[str, Any]:
    """Run the 5-scenario before-vs-after Harness² benchmark and verify data-plane overlays."""
    if data_dir is None:
        with tempfile.TemporaryDirectory(prefix="echo_h2_eval_") as tmp:
            return _execute_eval(mode=mode, k=k, base_dir=Path(tmp))
    return _execute_eval(mode=mode, k=k, base_dir=Path(data_dir))


def _execute_eval(*, mode: str, k: int, base_dir: Path) -> dict[str, Any]:
    engine = HarnessSquaredEngine(data_dir=base_dir)
    rows: list[dict[str, Any]] = []
    baseline_passed = 0
    post_passed = 0
    baseline_errors = 0
    final_errors = 0
    guard_regressions_blocked = 0
    total_composed = 0
    all_registered_ids: list[str] = []

    for sc in SCENARIOS:
        t0 = time.perf_counter()
        res = engine.run(
            sc.goal,
            task_domain=sc.domain,
            mode=mode,
            k=k,
            probe_runner=_make_scenario_probe_runner(sc),
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        baseline_passed += int(res.reference_trace.verification_passed)
        post_passed += int(res.final_trace.verification_passed)
        baseline_errors += int(res.reference_trace.error_count)
        final_errors += int(res.final_trace.error_count)
        for step in res.steps:
            for c in step.contrasts:
                if c.guard_regression and not c.adopted:
                    guard_regressions_blocked += 1
        total_composed += len(res.composed_patches)
        all_registered_ids.extend(res.registered_candidate_ids)
        rows.append(
            {
                "id": sc.scenario_id,
                "domain": sc.domain,
                "ref_errors": res.reference_trace.error_count,
                "final_errors": res.final_trace.error_count,
                "ref_verified": res.reference_trace.verification_passed,
                "final_verified": res.final_trace.verification_passed,
                "composed_components": [p.component for p in res.composed_patches],
                "duration_ms": elapsed_ms,
            }
        )

    # Verify governed promotion & live data-plane overlay materialization.
    canary_dir = base_dir / "candidate_canary"
    canary_mgr = CanaryManager(CanaryConfig(state_dir=str(canary_dir)))
    reg = CandidateRegistry(base_dir / "evolution_candidates.jsonl")
    unique_ids = list(dict.fromkeys(all_registered_ids))
    for cid in unique_ids:
        cand = reg.get(cid)
        if cand is None:
            continue
        if cand.status == CandidateStatus.PROPOSED:
            for status in (
                CandidateStatus.VALIDATED,
                CandidateStatus.SHADOW,
                CandidateStatus.CANARY,
                CandidateStatus.PROMOTED,
            ):
                cand = reg.transition(cand.candidate_id, status, hard_gate_results={"eval": True})
        canary_mgr.register(
            _candidate_canary_key(cand),
            initial_phase=CanaryPhase.FULL,
            metadata={
                "candidate_id": cand.candidate_id,
                "deployment_key": cand.deployment_key,
                "runtime_materialized": True,
            },
        )
    selector = CandidateRuntimeSelector(reg, canary_dir)
    coding_overlays = selector.collect_active_harness_overlays(
        domain="coding",
        tool_names=["coding_runner"],
    )
    rendered = render_active_harness_overlays(coding_overlays)
    data_plane_verified = bool(coding_overlays.get("applied_candidate_ids")) and (
        "## Active Harness² Overlays" in rendered
    )

    total = max(1, len(SCENARIOS))
    base_rate = round(baseline_passed / total, 4)
    post_rate = round(post_passed / total, 4)
    imp_snap = engine.improvement_harness.snapshot()
    return {
        "schema": SCHEMA,
        "mode": mode,
        "k": k,
        "scenarios_total": len(SCENARIOS),
        "baseline_pass_rate": base_rate,
        "post_harness2_pass_rate": post_rate,
        "pass_rate_gain": round(post_rate - base_rate, 4),
        "baseline_total_errors": baseline_errors,
        "final_total_errors": final_errors,
        "errors_eliminated": baseline_errors - final_errors,
        "guard_regressions_blocked": guard_regressions_blocked,
        "total_composed_patches": total_composed,
        "total_registered_candidates": len(unique_ids),
        "improvement_harness_version": int(imp_snap["version"]),
        "meta_lessons_count": len(imp_snap.get("meta_lessons") or []),
        "data_plane_verified": data_plane_verified,
        "rows": rows,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Echo Harness² before-vs-after evaluation suite")
    parser.add_argument("--mode", choices=("parallel", "sequential"), default="parallel")
    parser.add_argument("--k", type=int, default=2)
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args(argv)

    report = run_harness2_live_eval(mode=args.mode, k=args.k)
    if args.as_json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(
            f"Echo Harness² Eval (mode={report['mode']}, k={report['k']}, n={report['scenarios_total']})"
        )
        for row in report["rows"]:
            print(
                f"  {row['id']:30s} [{row['domain']:7s}] "
                f"errors {row['ref_errors']}->{row['final_errors']}  "
                f"verified {str(row['ref_verified']):5s}->{str(row['final_verified']):5s}  "
                f"patches={','.join(row['composed_components']) or '-'}"
            )
        print(
            f"  => pass_rate: {report['baseline_pass_rate'] * 100:.0f}% -> "
            f"{report['post_harness2_pass_rate'] * 100:.0f}% "
            f"(+{report['pass_rate_gain'] * 100:.0f}pp), "
            f"errors_eliminated={report['errors_eliminated']}, "
            f"guard_regressions_blocked={report['guard_regressions_blocked']}, "
            f"data_plane_verified={report['data_plane_verified']}, "
            f"improvement_v={report['improvement_harness_version']}"
        )
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
