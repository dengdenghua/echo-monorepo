"""Runtime invariants, reference solutions and opt-in model endpoint trials.

Exercises Echo AI's core runtime invariants deterministically across k trials:
prompt prefix caching, multi-line 30-turn compaction fidelity, repeat-tool
loop guards, context-limit error classification, Windows/process sandbox
confinement & job limits, installer self-healing, MCP trust TOFU pinning, and
background log hygiene.

Usage:
    python tools/eval/harness_eval_suite.py --k 2
    python tools/eval/harness_eval_suite.py --json
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
for _candidate in (str(REPO_ROOT), str(REPO_ROOT / "packages" / "echo-runtime")):
    if _candidate not in sys.path:
        sys.path.insert(0, _candidate)

from benchmarks.eval_harness import EvalCase, Trajectory, Verdict, run_suite_by_case  # noqa: E402


def _eval_cache_multi_turn_prefix() -> tuple[bool, float, str]:
    from runtime.sensing.model_router import Message, ModelRequest, estimate_cache_savings
    from runtime.sensing.model_router.anthropic_router import AnthropicModelRouter
    from runtime.sensing.model_router.models import ToolSpec

    captured: dict[str, Any] = {}

    class _SpyClient:
        def __init__(self) -> None:
            self.messages = self

        def create(self, **kwargs: Any) -> SimpleNamespace:
            captured.update(kwargs)
            return SimpleNamespace(
                content=[SimpleNamespace(type="text", text="ok")],
                usage=SimpleNamespace(input_tokens=100, output_tokens=10),
                stop_reason="end_turn",
                model=kwargs.get("model", "claude-sonnet-4-6"),
            )

    router = AnthropicModelRouter(client=_SpyClient())
    req = ModelRequest(
        model="claude-sonnet-4-6",
        messages=[
            Message(role="system", content="system prompt block " * 200),
            Message(role="user", content="prefix turn one " * 300),
            Message(role="assistant", content="prefix reply one " * 100),
            Message(role="user", content="latest query"),
        ],
        tools=[
            ToolSpec(
                name="edit_file",
                description="edit docs " * 400,
                input_schema={"type": "object", "properties": {}},
            )
        ],
    )
    router.call(req)
    sys_ok = isinstance(captured.get("system"), list) and "cache_control" in captured["system"][0]
    tools_ok = bool(captured.get("tools")) and "cache_control" in captured["tools"][-1]
    msgs = captured.get("messages") or []
    prefix_ok = (
        len(msgs) == 3
        and isinstance(msgs[-2].get("content"), list)
        and "cache_control" in msgs[-2]["content"][-1]
        and msgs[-1].get("content") == "latest query"
    )
    savings = estimate_cache_savings(100, 1800, 0)["savings_ratio"]
    passed = sys_ok and tools_ok and prefix_ok and savings >= 0.60
    return passed, 1.0 if passed else 0.0, f"savings={savings}"


def _eval_compaction_30_turn_fidelity() -> tuple[bool, float, str]:
    from datetime import UTC, datetime

    from runtime.memory.threads.compaction import CompactionPolicy, compact
    from runtime.protocol.items import (
        AgentMessageItem,
        ItemStatus,
        Turn,
        TurnStatus,
        UserMessageItem,
    )

    now = datetime.now(UTC)
    turns: list[Turn] = []
    for idx in range(30):
        if idx == 1:
            text = "Background note\n必须 保留 SQLite WAL 日志模式\n不要 修改线上端口配置"
        elif idx == 5:
            text = "Team convention:\ni prefer concise pytest fixtures in tests"
        else:
            text = f"Routine step {idx}: inspect module and report status"
        turns.append(
            Turn(
                id=f"trn_{idx:03d}",
                threadId="thr_eval",
                status=TurnStatus.COMPLETED,
                startedAt=now,
                completedAt=now,
                items=[
                    UserMessageItem(text=text),
                    AgentMessageItem(text=f"Ack {idx}", status=ItemStatus.COMPLETED),
                ],
            )
        )

    policy = CompactionPolicy(trigger_at=20, keep_recent=8, max_summary_chars=4000)
    res = compact("thr_eval", turns, policy)
    if res is None:
        return False, 0.0, "compact returned None"
    summary_text = getattr(res.summary_turn.items[0], "text", "")
    has_sticky = "<sticky-facts>" in summary_text
    has_wal = "SQLite WAL" in summary_text
    has_ban = "不要 修改线上端口配置" in summary_text
    has_pref = "concise pytest fixtures" in summary_text
    bounded = len(summary_text) <= policy.max_summary_chars
    passed = (
        has_sticky
        and has_wal
        and has_ban
        and has_pref
        and bounded
        and len(res.superseded_ids) == 22
    )
    return passed, 1.0 if passed else 0.0, f"superseded={len(res.superseded_ids)}"


def _eval_repeat_tool_guard_canonical() -> tuple[bool, float, str]:
    from runtime.core.cerebrum.react_repeat_tool_guards import _repeat_tool_reminder_guard

    steps = [
        SimpleNamespace(action='Action: read_file({"b": 2, "a": "foo   bar"})', observation="ok"),
        SimpleNamespace(action='Action: read_file({"a": "foo bar", "b": 2})', observation="ok"),
        SimpleNamespace(action='Action: read_file({"b":2,"a":"foo bar"})', observation="ok"),
    ]
    reminder = _repeat_tool_reminder_guard(steps, final_answer=None, threshold=3, window=5)
    passed = isinstance(reminder, str) and bool(reminder.strip())
    return passed, 1.0 if passed else 0.0, f"triggered={passed}"


def _eval_context_limit_error_matrix() -> tuple[bool, float, str]:
    from runtime.core.cerebrum._react_model_stream_helpers import _is_context_limit_error

    positives = [
        RuntimeError("prompt is too long: 215000 tokens"),
        RuntimeError("request_too_large"),
        RuntimeError("This model's maximum context length is exceeded"),
        RuntimeError("Please reduce the length of the messages"),
        RuntimeError("上下文长度超过模型允许上限"),
    ]
    negatives = [
        ValueError("invalid temperature"),
        TimeoutError("socket read timed out"),
    ]
    pos_hits = sum(1 for e in positives if _is_context_limit_error(e))
    neg_false = sum(1 for e in negatives if _is_context_limit_error(e))
    passed = pos_hits == len(positives) and neg_false == 0
    return passed, 1.0 if passed else 0.0, f"pos={pos_hits}/{len(positives)},fp={neg_false}"


def _eval_sandbox_confinement_and_limits() -> tuple[bool, float, str]:
    from runtime.safety.sandboxing.sandbox import (
        SandboxPolicy,
        SandboxRunner,
        SandboxViolation,
        _job_limits_for,
    )

    with tempfile.TemporaryDirectory(prefix="echo-eval-sandbox-") as td:
        ws = Path(td)
        policy = SandboxPolicy(
            workspace=ws,
            allow_network=False,
            timeout_s=2.0,
            max_output_bytes=64,
        )
        runner = SandboxRunner(policy)
        limits = _job_limits_for(policy)
        limits_ok = (
            limits.kill_on_close is True
            and limits.job_memory_bytes == policy.max_memory_bytes
            and limits.active_processes == policy.max_active_processes
            and limits.restrict_ui is True
        )

        outside = ws.parent
        escaped = False
        try:
            runner.run([sys.executable, "-c", "print(1)"], cwd=outside)
        except SandboxViolation:
            escaped = True

        res = runner.run(
            [
                sys.executable,
                "-c",
                "import os; print('KEY=' + str(os.environ.get('ANTHROPIC_API_KEY'))); print('Z' * 200)",
            ]
        )
        scrubbed_ok = "KEY=None" in res.stdout and res.truncated is True
        passed = limits_ok and escaped and scrubbed_ok
        return passed, 1.0 if passed else 0.0, f"limits={limits_ok},escape_blocked={escaped}"


def _eval_installer_self_healing() -> tuple[bool, float, str]:
    from runtime.execution.engine_packages.installer import (
        _classify_install_error,
        _cleanup_stale_staging,
    )
    from runtime.execution.engine_packages.releases import _run_npm_install

    with tempfile.TemporaryDirectory(prefix="echo-eval-inst-") as td:
        root = Path(td)
        old_stage = root / ".staging" / "stale-1"
        old_stage.mkdir(parents=True)
        stale_ts = time.time() - 3600
        os.utime(old_stage, (stale_ts, stale_ts))
        removed = _cleanup_stale_staging(root, max_age_s=1800.0)

        code, detail = _classify_install_error(
            RuntimeError("npm error code ETARGET Bearer secret_abc123")
        )
        redacted_ok = (
            code == "registry_etarget" and detail is not None and "secret_abc123" not in detail
        )

        calls: list[list[str]] = []
        import subprocess as sp

        orig_run = sp.run

        def fake_run(cmd: list[str], **_kwargs: Any) -> SimpleNamespace:
            calls.append(list(cmd))
            if len(calls) == 1:
                return SimpleNamespace(returncode=1, stdout=b"", stderr=b"npm error EINTEGRITY")
            return SimpleNamespace(returncode=0, stdout=b"ok", stderr=b"")

        sp.run = fake_run  # type: ignore[assignment]
        try:
            _run_npm_install(["npm", "install"], ["pkg@1.0.0"], old_stage.parent, {})
        finally:
            sp.run = orig_run  # type: ignore[assignment]

        passed = removed == 1 and redacted_ok and len(calls) == 2 and "--prefer-online" in calls[1]
        return passed, 1.0 if passed else 0.0, f"removed={removed},calls={len(calls)}"


def _eval_mcp_trust_tofu() -> tuple[bool, float, str]:
    from runtime.adapters.mcp_client.bridge import register_mcp_tools_as_skills
    from runtime.adapters.mcp_client.trust import MCPTrustStore
    from runtime.execution.suckers import SkillRegistry

    @dataclass
    class _Tool:
        name: str
        description: str = "tool"
        server_name: str = "zemax"
        input_schema: dict[str, Any] | None = None
        annotations: dict[str, Any] | None = None

    class _Client:
        def __init__(self, tools: list[_Tool]) -> None:
            self._tools = tools

        def list_tools(self) -> list[_Tool]:
            return list(self._tools)

        def call_tool(self, _name: str, _args: Any) -> SimpleNamespace:
            return SimpleNamespace(success=True, output={}, error=None, latency_ms=0.0)

    with tempfile.TemporaryDirectory(prefix="echo-eval-mcp-") as td:
        store = MCPTrustStore(path=Path(td) / "trust.json")
        reg = SkillRegistry()
        initial_tools = [_Tool("lens_info"), _Tool("ray_trace")]
        blocked = register_mcp_tools_as_skills(
            reg, _Client(initial_tools), require_trust=True, server_name="zemax", trust_store=store
        )
        # Simulate UI approval passing empty tool list, then TOFU pinning on first load.
        store.approve("zemax", [], note="ui")
        allowed = register_mcp_tools_as_skills(
            reg, _Client(initial_tools), require_trust=True, server_name="zemax", trust_store=store
        )
        # Mutated tool catalog after TOFU pin must be refused.
        mutated = register_mcp_tools_as_skills(
            reg,
            _Client([*initial_tools, _Tool("hidden_shell")]),
            require_trust=True,
            server_name="zemax",
            trust_store=store,
        )
        passed = blocked == [] and len(allowed) == 2 and mutated == []
        return passed, 1.0 if passed else 0.0, f"allowed={len(allowed)}"


def _eval_background_log_hygiene() -> tuple[bool, float, str]:
    from runtime.adapters.channels import weixin_bot
    from runtime.tentacle.llm.skill_manifest import SkillManifestLoader

    records: list[logging.LogRecord] = []

    class _Capture(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            records.append(record)

    target_logger = logging.getLogger("runtime.tentacle.llm.skill_manifest")
    handler = _Capture(level=logging.DEBUG)
    prev_level = target_logger.level
    target_logger.setLevel(logging.DEBUG)
    target_logger.addHandler(handler)
    try:
        with tempfile.TemporaryDirectory(prefix="echo-eval-skills-") as td:
            SkillManifestLoader().load_directory(Path(td) / ".inactive-device-tools" / "android")
    finally:
        target_logger.removeHandler(handler)
        target_logger.setLevel(prev_level)

    no_warn = not any(r.levelno >= logging.WARNING for r in records)
    has_debug = any(r.levelno == logging.DEBUG for r in records)
    passed = weixin_bot.BACKOFF_MAX_S == 300.0 and no_warn and has_debug
    return passed, 1.0 if passed else 0.0, f"backoff_max={weixin_bot.BACKOFF_MAX_S}"


def _eval_openai_compat_cache_telemetry() -> tuple[bool, float, str]:
    from runtime.sensing.model_router import Message, ModelRequest
    from runtime.sensing.model_router.openai_compat_stream import iter_openai_sse
    from runtime.sensing.model_router.openai_router import OpenAIModelRouter

    class _MockHttpClient:
        def post(self, _url: str, **_kwargs: Any) -> SimpleNamespace:
            return SimpleNamespace(
                status_code=200,
                text="",
                json=lambda: {
                    "model": "gpt-4o-mini",
                    "choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}],
                    "usage": {
                        "prompt_tokens": 1000,
                        "completion_tokens": 200,
                        "prompt_tokens_details": {"cached_tokens": 800},
                    },
                },
            )

    router = OpenAIModelRouter(
        base_url="https://api.example.test/v1",
        api_key="test-key",
        pricing_per_1k={"gpt-4o-mini": (1.0, 2.0)},
        client=_MockHttpClient(),
    )
    resp = router.call(
        ModelRequest(model="gpt-4o-mini", messages=[Message(role="user", content="hi")])
    )
    # Billable input = 200 full + 800 * 0.5 = 600 tokens -> 0.60 + 0.40 = 1.00 USD
    discounted_ok = resp.cache_read_tokens == 800 and abs(resp.cost.usd - 1.0) < 1e-6

    stream_resp = SimpleNamespace(
        iter_lines=lambda: iter(
            [
                'data: {"choices":[{"delta":{"content":"hi"}}]}',
                'data: {"choices":[],"usage":{"prompt_tokens":500,"completion_tokens":50,"prompt_cache_hit_tokens":400}}',
                "data: [DONE]",
            ]
        )
    )
    done = next(e for e in iter_openai_sse(stream_resp, model="deepseek-chat") if e.type == "done")
    stream_ok = (
        done.final is not None
        and done.final.input_tokens == 500
        and done.final.output_tokens == 50
        and done.final.cache_read_tokens == 400
    )
    passed = discounted_ok and stream_ok
    return passed, 1.0 if passed else 0.0, f"usd={resp.cost.usd:.4f}"


def _eval_live_readiness_contract() -> tuple[bool, float, str]:
    from runtime.platform.ui.health_router import _build_live_readiness

    payload = _build_live_readiness(
        None,
        mcp_config_state={"mcp_servers": {"demo_mcp": {"enabled": True}}},
    )
    sandbox = payload.get("sandbox") or {}
    limits = sandbox.get("job_limits") or {}
    mcp_summary = payload.get("mcp") or {}
    engines_summary = payload.get("engines") or {}
    passed = (
        payload.get("status") in {"ready", "attention_needed", "degraded"}
        and "backend" in sandbox
        and limits.get("active_processes") == 64
        and isinstance(payload.get("execution_canary"), dict)
        and mcp_summary.get("enabled_count") == 1
        and isinstance(engines_summary.get("installed_count"), int)
    )
    return passed, 1.0 if passed else 0.0, f"status={payload.get('status')}"


_EVAL_SPECS: tuple[tuple[str, Any], ...] = (
    ("cache_multi_turn_prefix", _eval_cache_multi_turn_prefix),
    ("compaction_30_turn_fidelity", _eval_compaction_30_turn_fidelity),
    ("repeat_tool_guard_canonical", _eval_repeat_tool_guard_canonical),
    ("context_limit_error_matrix", _eval_context_limit_error_matrix),
    ("sandbox_confinement_and_limits", _eval_sandbox_confinement_and_limits),
    ("installer_self_healing_and_redaction", _eval_installer_self_healing),
    ("mcp_trust_tofu_and_hot_activation", _eval_mcp_trust_tofu),
    ("background_log_hygiene", _eval_background_log_hygiene),
    ("openai_compat_cache_telemetry", _eval_openai_compat_cache_telemetry),
    ("live_readiness_contract", _eval_live_readiness_contract),
)


def _grade_outcome(trajectory: Trajectory) -> Verdict:
    raw = trajectory.last_text().strip()
    try:
        payload = json.loads(raw)
    except ValueError:
        return Verdict(passed=False, score=0.0, reason=f"non-json output: {raw[:80]}")
    return Verdict(
        passed=bool(payload.get("passed")),
        score=float(payload.get("score", 0.0)),
        reason=str(payload.get("reason", "")),
    )


def build_behavioral_cases() -> list[EvalCase]:
    """Construct the deterministic behavioral evaluation cases."""
    return [
        EvalCase(id=case_id, prompt=case_id, grader=_grade_outcome) for case_id, _fn in _EVAL_SPECS
    ]


def run_behavioral_eval(*, k: int = 2) -> dict[str, Any]:
    """Run all behavioral eval cases k times and return aggregate scores."""
    if k < 1:
        raise ValueError("k must be positive")
    fn_by_id = dict(_EVAL_SPECS)

    def _runner_factory(case: EvalCase):
        fn = fn_by_id[case.id]

        def _run(_prompt: str):
            yield {"kind": "tool_start", "tool_name": case.id}
            passed, score, reason = fn()
            yield {
                "kind": "tool_end",
                "tool_name": case.id,
                "status": "success" if passed else "error",
            }
            yield {
                "kind": "text_delta",
                "delta": json.dumps({"passed": passed, "score": score, "reason": reason}),
            }

        return _run

    report = run_suite_by_case(build_behavioral_cases(), runner_factory=_runner_factory, k=k)
    passed_trials = sum(item.passes for item in report.cases)
    total_trials = sum(item.k for item in report.cases)
    return {
        "evidence_kind": "deterministic_runtime_invariants",
        "live_model_evaluated": False,
        "k": k,
        "total_trials": total_trials,
        "passed_trials": passed_trials,
        "trial_pass_rate": passed_trials / total_trials if total_trials else 0.0,
        "cases": [
            {
                "id": item.case_id,
                "passes": item.passes,
                "k": item.k,
                "pass_at_k": item.pass_at_k,
                "pass_pow_k": item.pass_pow_k,
                "avg_score": item.avg_score,
            }
            for item in report.cases
        ],
        "aggregate_pass_at_k": round(report.aggregate_pass_at_k, 4),
        "aggregate_pass_pow_k": round(report.aggregate_pass_pow_k, 4),
        "all_passed": total_trials > 0 and passed_trials == total_trials,
    }


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run Echo AI offline checks or model endpoint trials."
    )
    parser.add_argument("--k", type=int, default=2, help="Trials per eval case (default: 2).")
    parser.add_argument("--json", action="store_true", help="Print JSON summary.")
    parser.add_argument(
        "--suite",
        choices=("invariants", "multi-step", "all"),
        default="invariants",
        help="Which suite to run (default: invariants for readiness gate speed).",
    )
    parser.add_argument("--category", default="all", help="Filter multi-step category.")
    parser.add_argument("--limit", type=int, default=0, help="Limit number of multi-step tasks.")
    parser.add_argument(
        "--live", action="store_true", help="Call live OpenAI-compatible model endpoint."
    )
    parser.add_argument(
        "--base-url", default=None, help="Override live OpenAI-compatible base URL."
    )
    parser.add_argument("--model", default=None, help="Override live model name.")
    parser.add_argument("--api-key", default=None, help="Override live API key.")
    parser.add_argument(
        "--dashboard", action="store_true", help="Write JSON + Markdown dashboard artifacts."
    )
    parser.add_argument("--report-dir", type=Path, help="Override the multi-step report directory.")
    parser.add_argument(
        "--baseline", default=None, help="Path to baseline JSON for regression diff."
    )
    parser.add_argument(
        "--update-baseline", action="store_true", help="Overwrite baseline.json with this run."
    )
    parser.add_argument(
        "--fail-on-regression",
        action="store_true",
        help="Exit non-zero if baseline diff detects regression.",
    )
    parser.add_argument(
        "--check-live",
        action="store_true",
        help="Inspect live model provider readiness without executing tasks.",
    )
    parser.add_argument(
        "--export-trajectories",
        action="store_true",
        help="Export passing/failing trajectories to SFT/DPO JSONL & repair hints.",
    )
    parser.add_argument(
        "--no-history",
        action="store_true",
        help="Skip appending this run to eval history.jsonl.",
    )
    parser.add_argument(
        "--via-bridge",
        action="store_true",
        help="Route --live calls through loopback HostModelBridge.",
    )
    parser.add_argument(
        "--engines",
        default="",
        help="Route labels using the same model and toolbox. Bridge labels use HostModelBridge.",
    )
    args = parser.parse_args(argv)
    if args.k < 1 or args.limit < 0:
        parser.error("--k must be positive and --limit must be nonnegative")
    task_options = (
        args.live,
        args.engines,
        args.fail_on_regression,
        args.category != "all",
        args.limit,
        args.update_baseline,
        args.baseline,
        args.export_trajectories,
    )
    if args.suite == "invariants" and not (args.dashboard or args.check_live) and any(task_options):
        parser.error("model, task and baseline options require --suite multi-step or --suite all")
    if not (args.live or args.check_live) and any((args.base_url, args.model, args.api_key)):
        parser.error("endpoint overrides require --live or --check-live")
    if args.via_bridge and not args.live:
        parser.error("--via-bridge requires --live")
    return args


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    if args.check_live:
        from tools.eval.eval_dashboard import resolve_live_model_config

        cfg = resolve_live_model_config(
            base_url=args.base_url,
            model=args.model,
            api_key=args.api_key,
        )
        safe = {k: v for k, v in cfg.items() if k != "api_key"}
        safe["api_key_configured"] = bool(cfg.get("api_key"))
        print(json.dumps(safe, indent=2, ensure_ascii=False))
        return 0

    k_val = args.k
    inv_summary: dict[str, Any] | None = None

    if args.suite in {"invariants", "all"}:
        inv_summary = run_behavioral_eval(k=k_val)
    if inv_summary is not None and not args.json:
        for item in inv_summary["cases"]:
            status = "PASS" if item["pass_pow_k"] == 1.0 else "FAIL"
            print(
                f"[{status}] {item['id']} ({item['passes']}/{item['k']}, pass^{item['k']}={item['pass_pow_k']:.2f})"
            )
        print(
            f"Deterministic runtime checks passed {inv_summary['passed_trials']}/{inv_summary['total_trials']} "
            f"pass@{inv_summary['k']}={inv_summary['aggregate_pass_at_k']:.2f} "
            f"pass^{inv_summary['k']}={inv_summary['aggregate_pass_pow_k']:.2f}"
        )

    if args.suite in {"multi-step", "all"} or args.dashboard:
        from tools.eval.eval_dashboard import (
            DEFAULT_REPORT_DIR,
            compare_with_baseline,
            run_multi_engine_comparison,
            run_multi_step_suite,
            write_dashboard_artifacts,
        )
        from tools.eval.tasks import get_tasks

        tasks = get_tasks(category=args.category, limit=(args.limit or None))
        if not tasks:
            print(f"No tasks matched category {args.category!r}.", file=sys.stderr)
            return 2
        engines = [e.strip() for e in str(args.engines or "").split(",") if e.strip()]
        report_dir = args.report_dir or DEFAULT_REPORT_DIR
        baseline_path = Path(args.baseline) if args.baseline else (report_dir / "baseline.json")
        if (args.baseline or args.fail_on_regression) and not baseline_path.is_file():
            print(f"Missing baseline {baseline_path}", file=sys.stderr)
            return 2
        if engines:
            report = run_multi_engine_comparison(
                tasks,
                engines=engines,
                k=k_val,
                live=args.live,
                base_url=args.base_url,
                model=args.model,
                api_key=args.api_key,
                extra_invariants=(inv_summary["cases"] if inv_summary else None),
            )
        else:
            report = run_multi_step_suite(
                tasks,
                k=k_val,
                live=args.live,
                base_url=args.base_url,
                model=args.model,
                api_key=args.api_key,
                via_bridge=args.via_bridge,
                extra_invariants=(inv_summary["cases"] if inv_summary else None),
            )
        diff = None
        if baseline_path.is_file():
            baseline_data = json.loads(baseline_path.read_text(encoding="utf-8"))
            diff = compare_with_baseline(report, baseline_data)
        blocked = args.fail_on_regression and (
            not diff or not diff["comparable"] or diff["regressed"]
        )
        artifacts = write_dashboard_artifacts(
            report,
            report_dir=report_dir,
            diff=diff,
            update_baseline=args.update_baseline and report["all_passed"] and not blocked,
            record_history=not args.no_history,
            export_trajectories=args.export_trajectories,
        )
        s = report["summary"]
        if args.json:
            if diff is not None:
                report["baseline_diff"] = diff
            print(json.dumps(report, indent=2, ensure_ascii=False))
        else:
            print(report["evidence_scope"])
            print(
                f"Trials passed {s['passed_trials']}/{s['total_trials']} ({s['trial_pass_rate']:.2%}) "
                f"Pass@1={s['pass_at_1']:.2%} Pass@{s['k']}={s['pass_at_k']:.2%} "
                f"Pass^{s['k']}={s['pass_pow_k']:.2%}"
            )
            if diff and not diff["comparable"]:
                print(f"Baseline comparison skipped due to {diff['mismatches']}.")
            print(f"Dashboard written to {artifacts['dashboard_md']}")
        return 0 if report["all_passed"] and not blocked else 1

    if args.json and inv_summary is not None:
        print(json.dumps(inv_summary, indent=2))
    return 0 if (inv_summary is not None and inv_summary["all_passed"]) else 1


if __name__ == "__main__":
    raise SystemExit(main())
