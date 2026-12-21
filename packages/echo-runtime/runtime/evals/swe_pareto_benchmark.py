"""15-repo real-git SWE suite & Pass@1 vs Cache-Weighted Token Pareto benchmark."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from echo_runtime.code_sdk import (
    CodeRunOptions,
    EchoCodeClient,
    compute_cache_weighted_tokens,
)
from runtime.core.cerebrum._repo_map import build_repo_map
from runtime.evals._swe_code_eval_fixtures import (
    FIXTURE_1_INITIAL,
    FIXTURE_1_TARGET_TEST,
    FIXTURE_2_INITIAL,
    FIXTURE_3_INITIAL,
    write_tree,
)
from runtime.evals._swe_extended_fixtures import EXTENDED_SWE_FIXTURES, ExtendedSweFixture
from runtime.execution.suckers._write_skills_patch import _apply_patch


@dataclass(frozen=True, slots=True)
class SweTaskSummary:
    name: str
    passed: bool
    detail: str
    duration_ms: float
    pytest_ok: bool
    extra: dict[str, Any]


@dataclass(frozen=True, slots=True)
class ParetoPoint:
    engine_id: str
    pass_rate: float
    avg_cache_weighted_tokens: float
    avg_duration_ms: float
    tasks_passed: int
    tasks_total: int
    metadata: dict[str, Any]


@dataclass(frozen=True, slots=True)
class ParetoBenchmarkReport:
    mode: str
    tasks_total: int
    tasks_passed: int
    all_tasks_passed: bool
    points: tuple[ParetoPoint, ...]
    pareto_frontier: tuple[str, ...]
    optimized_dominates_baseline: bool | None
    cache_weighted_savings_ratio: float | None
    task_results: tuple[SweTaskSummary, ...]
    token_estimate: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _core_git_fixtures() -> tuple[ExtendedSweFixture, ...]:
    patch1 = "\n".join(
        [
            "*** Begin Patch",
            "*** Update File: core/pricing.py",
            "@@",
            "-def calculate_total(items: list[float], tax_rate: float = 0.0) -> float:",
            "-    subtotal = sum(items)",
            "-    return round(subtotal * (1.0 + tax_rate), 2)",
            "+def calculate_total(items: list[float], tax_rate: float = 0.0, discount_pct: float = 0.0) -> float:",
            "+    pct = min(100.0, max(0.0, float(discount_pct)))",
            "+    subtotal = sum(items) * (1.0 - pct / 100.0)",
            "+    return round(subtotal * (1.0 + tax_rate), 2)",
            "*** Update File: api/checkout.py",
            "@@",
            "-def checkout_order(items: list[float], tax_rate: float = 0.1) -> dict[str, float]:",
            "-    total = calculate_total(items, tax_rate=tax_rate)",
            "+def checkout_order(items: list[float], tax_rate: float = 0.1, discount_pct: float = 0.0) -> dict[str, float]:",
            "+    total = calculate_total(items, tax_rate=tax_rate, discount_pct=discount_pct)",
            "     return {'total': total}",
            "*** Update File: cli/invoice.py",
            "@@",
            "-def render_invoice(items: list[float], tax_rate: float = 0.1) -> str:",
            "-    amount = calculate_total(items, tax_rate=tax_rate)",
            "+def render_invoice(items: list[float], tax_rate: float = 0.1, discount_pct: float = 0.0) -> str:",
            "+    amount = calculate_total(items, tax_rate=tax_rate, discount_pct=discount_pct)",
            "     return f'TOTAL:{amount:.2f}'",
            "*** Delete File: tests/test_pricing.py",
            "*** Add File: tests/test_pricing.py",
            *[f"+{ln}" for ln in FIXTURE_1_TARGET_TEST.rstrip("\n").splitlines()],
            "*** End Patch",
        ]
    )
    patch2 = "\n".join(
        [
            "--- a/limiter/bucket.py",
            "+++ b/limiter/bucket.py",
            "@@ -10,11 +10,11 @@",
            "     def _refill(self) -> None:",
            "         elapsed = self.clock.now - self.last_ts",
            "         if elapsed > 0:",
            "-            # BUG: missing capacity cap + integer truncation discards partial tokens",
            "-            self.tokens += int(elapsed * self.rate_per_sec)",
            "+            self.tokens = min(float(self.capacity), self.tokens + elapsed * self.rate_per_sec)",
            "             self.last_ts = self.clock.now",
            " ",
            "     def allow(self, cost: int = 1) -> bool:",
            "         self._refill()",
            "-        if self.tokens > cost:",
            "+        if self.tokens >= cost:",
            "             self.tokens -= cost",
            "             return True",
        ]
    )
    patch3 = "\n".join(
        [
            "*** Begin Patch",
            "*** Update File: config/loader.py",
            "@@",
            "-    ttl = int(env.get('APP_TTL') or DEFAULT_TTL)",
            "-    retries = int(env.get('APP_RETRIES') or DEFAULT_RETRIES)",
            "-    # BUG: env string '0' is truthy so int, wait empty vs missing OK, but retries ignored",
            "-    if 'APP_TTL' in env and env['APP_TTL'] == '0':",
            "-        ttl = DEFAULT_TTL  # BUG: overrides explicit zero",
            "+    ttl = int(env['APP_TTL']) if env.get('APP_TTL') not in (None, '') else DEFAULT_TTL",
            "+    retries = int(env['APP_RETRIES']) if env.get('APP_RETRIES') not in (None, '') else DEFAULT_RETRIES",
            "*** Update File: services/cache.py",
            "@@",
            "-        self.ttl = max(0, ttl - 1) if ttl > 0 else 0  # BUG: off-by-one TTL",
            "+        self.ttl = max(0, int(ttl))",
            "*** End Patch",
        ]
    )
    return (
        ExtendedSweFixture(
            name="cross_file_signature_refactor",
            category="refactor",
            prompt="Add discount_pct across pricing/checkout/invoice + tests.",
            initial_files=FIXTURE_1_INITIAL,
            solution_patch=patch1,
            baseline_passes=True,
        ),
        ExtendedSweFixture(
            name="multi_file_bug_fix",
            category="bugfix",
            prompt="Fix TokenBucket capacity cap, fractional refill, and exact token drain.",
            initial_files=FIXTURE_2_INITIAL,
            solution_patch=patch2,
            baseline_passes=False,
        ),
        ExtendedSweFixture(
            name="repo_map_config_fix",
            category="bugfix",
            prompt="Fix explicit zero TTL override and CachePolicy off-by-one TTL bug.",
            initial_files=FIXTURE_3_INITIAL,
            solution_patch=patch3,
            baseline_passes=False,
        ),
    )


ALL_SWE_FIXTURES: tuple[ExtendedSweFixture, ...] = (*_core_git_fixtures(), *EXTENDED_SWE_FIXTURES)


def _git_init_commit(repo_dir: Path) -> bool:
    for cmd in (
        ["git", "init", "-q"],
        ["git", "config", "user.email", "swe-eval@echo.local"],
        ["git", "config", "user.name", "Echo SWE Eval"],
        ["git", "add", "."],
        ["git", "commit", "-q", "-m", "initial"],
    ):
        proc = subprocess.run(cmd, cwd=str(repo_dir), capture_output=True, text=True, check=False)
        if proc.returncode != 0:
            return False
    return True


def _run_pytest(repo_dir: Path, tests: str = "tests") -> tuple[bool, str]:
    env = dict(os.environ)
    pp = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = f"{repo_dir}{os.pathsep}{pp}" if pp else str(repo_dir)
    env["PYTEST_DISABLE_PLUGIN_AUTOLOAD"] = "1"
    proc = subprocess.run(
        [sys.executable, "-m", "pytest", tests, "-q"],
        cwd=str(repo_dir),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    return proc.returncode == 0, ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()


def run_extended_swe_suite(*, task_filter: str = "") -> list[SweTaskSummary]:
    """Run all 15 git-backed multi-file SWE fixtures offline with real git + pytest."""
    selected = {t.strip() for t in task_filter.split(",") if t.strip()} if task_filter else set()
    fixtures = [f for f in ALL_SWE_FIXTURES if not selected or f.name in selected]
    results: list[SweTaskSummary] = []

    for fixture in fixtures:
        t0 = time.perf_counter()
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            write_tree(repo, fixture.initial_files)
            git_ok = _git_init_commit(repo)
            rmap = build_repo_map(repo)
            pre_ok, _ = _run_pytest(repo)
            pre_expected_ok = (pre_ok is True) if fixture.baseline_passes else (pre_ok is False)
            patch_res = _apply_patch(patch=fixture.solution_patch, sandbox_dir=str(repo))
            post_ok, post_out = _run_pytest(repo)
            diff_proc = subprocess.run(
                ["git", "diff", "--name-only", "HEAD"],
                cwd=str(repo),
                capture_output=True,
                text=True,
                check=False,
            )
            files_changed = [
                ln.strip() for ln in (diff_proc.stdout or "").splitlines() if ln.strip()
            ]
            ok = bool(
                git_ok
                and "<repo-map>" in rmap
                and pre_expected_ok
                and patch_res.get("ok")
                and post_ok
                and len(files_changed) >= 1
            )
            results.append(
                SweTaskSummary(
                    name=fixture.name,
                    passed=ok,
                    detail=(
                        f"{fixture.category} | git+pytest PASS ({len(files_changed)} files)"
                        if ok
                        else (
                            f"git={git_ok} pre_ok={pre_ok} expected={fixture.baseline_passes} "
                            f"patch={patch_res.get('ok')} post_ok={post_ok} files={files_changed} "
                            f"out={post_out[:180]}"
                        )
                    ),
                    duration_ms=round((time.perf_counter() - t0) * 1000, 1),
                    pytest_ok=post_ok,
                    extra={
                        "category": fixture.category,
                        "files_changed": files_changed,
                        "repo_map_chars": len(rmap),
                        "baseline_passes": fixture.baseline_passes,
                    },
                )
            )
    return results


def compute_pareto_frontier(points: Sequence[ParetoPoint]) -> list[str]:
    """Return engine IDs on the Pareto frontier (max pass_rate, min weighted tokens)."""
    frontier: list[str] = []
    for candidate in points:
        dominated = False
        for other in points:
            if other.engine_id == candidate.engine_id:
                continue
            no_worse = (
                other.pass_rate >= candidate.pass_rate
                and other.avg_cache_weighted_tokens <= candidate.avg_cache_weighted_tokens
            )
            strictly_better = (
                other.pass_rate > candidate.pass_rate
                or other.avg_cache_weighted_tokens < candidate.avg_cache_weighted_tokens
            )
            if no_worse and strictly_better:
                dominated = True
                break
        if not dominated:
            frontier.append(candidate.engine_id)
    return frontier


def _measure_deterministic_token_profiles() -> tuple[float, float, dict[str, Any]]:
    from runtime.execution.suckers.registry import Skill, SkillRegistry
    from runtime.execution.suckers.write_skills import (
        register_code_quality_skills,
        register_exec_skill,
        register_git_skills,
        register_write_skills,
    )
    from runtime.execution.tool_engine._broker_catalog import partition_tiered_specs
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs
    from runtime.platform.context.token_juicer import juice_observation
    from runtime.platform.models.llm import Message
    from runtime.sensing.gateway._tool_bridge_loop_prompt import _render_compact_code_capabilities
    from runtime.sensing.model_router.anthropic_router import _split_system_partitioned

    reg = SkillRegistry()
    register_write_skills(reg)
    register_git_skills(reg)
    register_exec_skill(reg)
    register_code_quality_skills(reg)
    for name in ("remember", "call_agent", "update_soul", "learn_skill_from_text"):
        reg.register(
            Skill(
                name=name,
                description=f"Capability skill {name}",
                trusted_source=f"skill://builtin/{name}",
                handler=lambda **_kw: "ok",
            ),
            verify_tests=False,
        )
    for idx in range(40):
        reg.register(
            Skill(
                name=f"mcp_srv{idx % 4}_action_{idx}",
                description=(
                    f"External MCP action {idx} for repository analytics and issue triage "
                    + ("extra context metadata " * 5)
                ),
                trusted_source=f"mcp://srv{idx % 4}/action_{idx}",
                handler=lambda **_kw: "ok",
            ),
            verify_tests=False,
        )
    full_specs = build_anthropic_tool_specs(
        reg,
        goal="Inspect codebase, apply targeted patch, and verify pytest",
        user_context={"mode": "code", "workspace_path": "."},
        max_skills=256,
    )
    full_dicts = [s.model_dump() for s in full_specs]
    active_dicts, deferred_map = partition_tiered_specs(
        full_dicts, threshold=24, max_description_chars=80_000
    )
    full_schema_tok = sum(len(json.dumps(d, ensure_ascii=False)) for d in full_dicts) // 4
    tiered_schema_tok = sum(len(json.dumps(d, ensure_ascii=False)) for d in active_dicts) // 4

    static_sys = "Static coding system instructions.\n" + ("Rule line.\n" * 60)
    volatile_note = "Volatile dynamic turn status." * 12
    full_cap = _render_compact_code_capabilities(reg)
    long_log = "\n".join(
        [f"test_case_{i} ... ok" for i in range(60)] + ["FAILED tests/test_mod.py::test_edge"]
    )
    juiced_log, _stats = juice_observation(long_log)

    rounds = 6
    baseline_weighted = 0.0
    optimized_weighted = 0.0

    # Optimized prefix partitioning splits volatile notes so static prefix stays cacheable
    sys_msgs = [
        Message(role="system", content=static_sys),
        Message(role="system", content=volatile_note, cache_volatile=True),
    ]
    static_text, volatile_text, _ = _split_system_partitioned(sys_msgs)
    static_tok = (len(static_text) + len(full_cap)) // 4
    volatile_tok = len(volatile_text) // 4
    raw_log_tok = len(long_log) // 4
    juiced_tok = len(juiced_log) // 4

    for rnd in range(rounds):
        turn_history_raw = (rnd + 1) * raw_log_tok
        turn_history_opt = (rnd + 1) * juiced_tok
        base_in = static_tok + volatile_tok + full_schema_tok + turn_history_raw + 350
        baseline_weighted += compute_cache_weighted_tokens(
            base_in, output_tokens=180, cache_read_tokens=0, cache_creation_tokens=0
        )
        opt_prefix = static_tok + tiered_schema_tok + (turn_history_opt if rnd > 0 else 0)
        opt_in = static_tok + volatile_tok + tiered_schema_tok + turn_history_opt + 350
        cache_read = int(opt_prefix * 0.92) if rnd > 0 else 0
        cache_create = int(opt_prefix) if rnd == 0 else 0
        optimized_weighted += compute_cache_weighted_tokens(
            opt_in,
            output_tokens=180,
            cache_read_tokens=cache_read,
            cache_creation_tokens=cache_create,
        )

    return (
        round(baseline_weighted / rounds, 2),
        round(optimized_weighted / rounds, 2),
        {
            "rounds": rounds,
            "characters_per_token": 4,
            "extra_input_tokens_per_round": 350,
            "output_tokens_per_round": 180,
            "optimized_prefix_read_fraction_after_first_round": 0.92,
            "full_schema_tokens": full_schema_tok,
            "tiered_schema_tokens": tiered_schema_tok,
            "deferred_tools": len(deferred_map),
            "raw_log_tokens": raw_log_tok,
            "juiced_log_tokens": juiced_tok,
        },
    )


def run_deterministic_pareto_eval(*, task_filter: str = "") -> ParetoBenchmarkReport:
    """Check supplied reference patches and estimate tokens without claiming engine results."""
    results = run_extended_swe_suite(task_filter=task_filter)
    passed = sum(task.passed for task in results)
    base, opt, meta = _measure_deterministic_token_profiles()
    return ParetoBenchmarkReport(
        mode="offline-fixtures",
        tasks_total=len(results),
        tasks_passed=passed,
        all_tasks_passed=bool(results) and passed == len(results),
        points=(),
        pareto_frontier=(),
        optimized_dominates_baseline=None,
        cache_weighted_savings_ratio=round(1.0 - opt / base, 4) if base else None,
        task_results=tuple(results),
        token_estimate={"baseline": base, "optimized": opt, **meta},
    )


def _verify_live_solution(repo: Path, fixture: ExtendedSweFixture) -> bool:
    """Score against fresh test inputs outside the candidate's working tree."""
    checks = {k: v for k, v in fixture.initial_files.items() if k.startswith("tests/")}
    if fixture.name == "cross_file_signature_refactor":
        checks["tests/test_discount.py"] = FIXTURE_1_TARGET_TEST
    with tempfile.TemporaryDirectory(prefix="echo-swe-check-") as directory:
        write_tree(Path(directory), checks)
        return _run_pytest(repo, str(Path(directory) / "tests"))[0]


def run_live_ab_pareto(
    *,
    engines: Sequence[str],
    model: str,
    task_filter: str = "",
    timeout_s: float = 120.0,
    inter_task_delay_s: float = 0.0,
) -> ParetoBenchmarkReport:
    """Run identical fixtures across multiple CLI engines (same model) and score Pareto frontier."""
    from runtime.platform.process.paths import app_paths

    selected = {t.strip() for t in task_filter.split(",") if t.strip()} if task_filter else set()
    fixtures = [f for f in ALL_SWE_FIXTURES if not selected or f.name in selected]
    if not task_filter:
        fixtures = fixtures[:3]

    client = EchoCodeClient(timeout=timeout_s)
    points: list[ParetoPoint] = []
    summaries: list[SweTaskSummary] = []
    child_env: dict[str, str] = {}
    if not os.environ.get("ECHO_DATA_DIR"):
        child_env["ECHO_DATA_DIR"] = str(app_paths().data_dir)
    if not fixtures or not engines or len(engines) != len(set(engines)):
        raise ValueError("Select at least one fixture and distinct engines")
    with tempfile.TemporaryDirectory(prefix="echo-swe-live-") as live_root:
        run_idx = 0
        for engine_label in engines:
            is_echo_native = engine_label == "echo-native"
            cli_engine = "echo" if is_echo_native else engine_label
            passed_count = 0
            weighted_totals: list[float] = []
            durations: list[float] = []
            for fixture in fixtures:
                if run_idx > 0 and inter_task_delay_s > 0:
                    import time as _time

                    _time.sleep(inter_task_delay_s)
                run_idx += 1
                with tempfile.TemporaryDirectory(dir=str(live_root)) as tmp:
                    repo = Path(tmp)
                    write_tree(repo, fixture.initial_files)
                    if not _git_init_commit(repo):
                        raise RuntimeError(f"Git fixture initialization failed for {fixture.name}")
                    res = client.run_cli(
                        fixture.prompt
                        + " Inspect files, fix failing tests, and run run_tests or pytest to confirm green.",
                        options=CodeRunOptions(
                            engine=cli_engine,
                            model=model,
                            cwd=str(repo),
                            permission_mode="bypassPermissions",
                            max_iterations=18,
                            native_loop=is_echo_native,
                        ),
                        env=child_env or None,
                    )
                    pytest_ok = _verify_live_solution(repo, fixture)
                    task_ok = bool(res.success and pytest_ok)
                    if task_ok:
                        passed_count += 1
                    weighted_totals.append(res.usage.cache_weighted_tokens)
                    durations.append(res.duration_ms)
                    summaries.append(
                        SweTaskSummary(
                            name=f"{engine_label}:{fixture.name}",
                            passed=task_ok,
                            detail=f"engine={engine_label} pytest={pytest_ok}",
                            duration_ms=res.duration_ms,
                            pytest_ok=pytest_ok,
                            extra={
                                "engine": engine_label,
                                "usage": res.usage.model_dump(),
                                "cache_read_tokens": res.usage.cache_read_tokens,
                                "cache_hit_rate": res.usage.cache_hit_rate,
                                "model_calls": res.usage.model_calls,
                                "tools_called": res.tools_called,
                                "files_changed": res.files_changed,
                            },
                        )
                    )
            n = len(fixtures) or 1
            points.append(
                ParetoPoint(
                    engine_id=engine_label,
                    pass_rate=round(passed_count / n, 4),
                    avg_cache_weighted_tokens=round(sum(weighted_totals) / n, 2),
                    avg_duration_ms=round(sum(durations) / n, 1),
                    tasks_passed=passed_count,
                    tasks_total=len(fixtures),
                    metadata={"model": model},
                )
            )

    frontier = tuple(compute_pareto_frontier(points))
    total_runs = len(summaries)
    total_passed = sum(1 for s in summaries if s.passed)
    return ParetoBenchmarkReport(
        mode="live-ab",
        tasks_total=total_runs,
        tasks_passed=total_passed,
        all_tasks_passed=(total_passed == total_runs and total_runs > 0),
        points=tuple(points),
        pareto_frontier=frontier,
        optimized_dominates_baseline=None,
        cache_weighted_savings_ratio=None,
        task_results=tuple(summaries),
    )


def render_pareto_markdown(report: ParetoBenchmarkReport) -> str:
    if report.token_estimate is not None:
        estimate = report.token_estimate
        ratio = report.cache_weighted_savings_ratio
        savings = f"{ratio:.1%}" if ratio is not None else "unavailable"
        return "\n".join(
            [
                "## Echo SWE offline fixture verification",
                f"Reference patches passed {report.tasks_passed}/{report.tasks_total} fixtures.",
                "No model ran. Only fixture checks were timed.",
                f"Estimated weighted tokens per round: {estimate['baseline']} baseline, "
                f"{estimate['optimized']} optimized ({savings} estimated savings).",
                "Use --mode live-ab with distinct engines for measured engine results.",
            ]
        )
    lines = [
        f"## Echo SWE Pareto Benchmark ({report.mode})",
        f"- Tasks Passed: {report.tasks_passed}/{report.tasks_total}",
        f"- Pareto Frontier: {', '.join(report.pareto_frontier)}",
        "",
        "| Engine | Pass Rate | Avg Cache-Weighted Tokens | Avg Duration ms | On Frontier |",
        "|---|---|---|---|---|",
    ]
    for pt in report.points:
        on_frontier = "YES" if pt.engine_id in report.pareto_frontier else "no"
        lines.append(
            f"| {pt.engine_id} | {pt.pass_rate:.1%} | {pt.avg_cache_weighted_tokens:.1f} | "
            f"{pt.avg_duration_ms:.1f} | {on_frontier} |"
        )
    return "\n".join(lines)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="15-repo git SWE & Pareto benchmark")
    parser.add_argument("--mode", choices=("extended", "pareto", "live-ab"), default="pareto")
    parser.add_argument("--engines", default="echo")
    parser.add_argument("--model", default="auto")
    parser.add_argument("--task", default="")
    parser.add_argument("--json-out", default="")
    args = parser.parse_args(argv)

    if args.mode == "extended":
        results = run_extended_swe_suite(task_filter=args.task)
        for r in results:
            print(f"{r.name}: {'PASS' if r.passed else 'FAIL'} ({r.detail})")
        ok = bool(results) and all(r.passed for r in results)
        payload: Any = [asdict(r) for r in results]
    elif args.mode == "live-ab":
        engines = [e.strip() for e in args.engines.split(",") if e.strip()] or ["echo"]
        report = run_live_ab_pareto(engines=engines, model=args.model, task_filter=args.task)
        print(render_pareto_markdown(report))
        ok = report.all_tasks_passed
        payload = report.to_dict()
    else:
        report = run_deterministic_pareto_eval(task_filter=args.task)
        print(render_pareto_markdown(report))
        ok = report.all_tasks_passed and (report.cache_weighted_savings_ratio or 0) > 0
        payload = report.to_dict()

    if args.json_out:
        out_path = Path(args.json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
