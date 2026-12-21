"""End-to-end verification tests for Dimension 5 (Hooks/SDK/Cleanliness) & Dimension 6 (SWE/CLI/ACP/Pareto)."""

from __future__ import annotations

import ast
import json
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import httpx

from echo_runtime.code_sdk import (
    CodeRunOptions,
    EchoCodeClient,
    compute_cache_weighted_tokens,
)
from runtime.cli import main as cli_main
from runtime.evals.swe_pareto_benchmark import (
    ALL_SWE_FIXTURES,
    ParetoPoint,
    _verify_live_solution,
    compute_pareto_frontier,
    render_pareto_markdown,
    run_deterministic_pareto_eval,
)
from runtime.execution.acp_custom_registry import CustomAcpEngine, custom_acp_presets
from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import (
    Message,
    ModelRequest,
    ModelResponse,
    ModelStreamEvent,
    ToolSpec,
)
from runtime.platform.plugins.plugin_base import ModuleContext
from runtime.safety.hooks import (
    AfterModelEvent,
    BeforeCompactEvent,
    BeforeModelEvent,
    HookDecision,
    HookRegistry,
)
from runtime.sdk import scoped_loop_hooks
from runtime.sensing.gateway._tool_bridge_context_budget import fit_native_request
from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback


def test_code_sdk_zero_runtime_coupling() -> None:
    sdk_path = Path(__file__).resolve().parents[1] / "echo_runtime" / "code_sdk.py"
    tree = ast.parse(sdk_path.read_text(encoding="utf-8"))
    imported_modules: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported_modules.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported_modules.append(node.module)
    assert not any(mod == "runtime" or mod.startswith("runtime.") for mod in imported_modules), (
        f"echo_runtime/code_sdk.py must not import runtime.*: {imported_modules}"
    )


def test_compute_cache_weighted_tokens_and_http_client() -> None:
    # total_in=10_000, cache_read=8_000, cache_create=1_000 => uncached=1_000
    # 1000 + 0.1*8000 (800) + 1.25*1000 (1250) + 5.0*200 (1000) = 4050.0
    wtok = compute_cache_weighted_tokens(
        10_000, 200, cache_read_tokens=8_000, cache_creation_tokens=1_000
    )
    assert wtok == 4050.0

    def _handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/chat/completions"
        return httpx.Response(
            200,
            json={
                "model": "echo-coder",
                "choices": [{"message": {"content": "patched"}}],
                "usage": {
                    "prompt_tokens": 10_000,
                    "completion_tokens": 200,
                    "prompt_tokens_details": {"cached_tokens": 8_000},
                    "cache_creation_input_tokens": 1_000,
                },
            },
        )

    client = EchoCodeClient(
        base_url="https://api.echo.local",
        api_key="test-key",
        transport=httpx.MockTransport(_handler),
    )
    res = client.complete("fix bug", system_prompt="be concise")
    assert res.success is True
    assert res.final_answer == "patched"
    assert res.usage.cache_read_tokens == 8_000
    assert res.usage.cache_weighted_tokens == 4050.0


def test_plugin_module_context_register_loop_hook_and_dispose() -> None:
    registry = HookRegistry()
    ctx = ModuleContext(
        plugin_name="test-loop-ext",
        plugin_dir=".",
        manifest=SimpleNamespace(name="test-loop-ext", version="0.1.0"),
        hook_registry=registry,
    )
    seen: list[str] = []
    ctx.register_loop_hook("before_model", lambda ev: seen.append(ev.event_name) or None)
    ctx.register_loop_hook("after_model", lambda ev: seen.append(ev.event_name) or None)
    ctx.register_loop_hook("before_compact", lambda ev: seen.append(ev.event_name) or None)
    assert len(registry.handlers_for(BeforeModelEvent)) == 1
    assert len(registry.handlers_for(AfterModelEvent)) == 1
    assert len(registry.handlers_for(BeforeCompactEvent)) == 1
    ctx.cleanup_registrations()
    assert registry.handlers_for(BeforeModelEvent) == []
    assert registry.handlers_for(AfterModelEvent) == []
    assert registry.handlers_for(BeforeCompactEvent) == []


def test_native_loop_before_after_model_and_before_compact_hooks() -> None:
    observed_models: list[str] = []
    after_tokens: list[tuple[int, int, int]] = []

    class _FakeRouter:
        def call_stream(self, req: ModelRequest):
            observed_models.append(f"{req.messages[-1].content}")
            yield ModelStreamEvent(type="text_delta", delta="done")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="done",
                    input_tokens=1200,
                    output_tokens=45,
                    cache_read_tokens=900,
                    model="fake-model",
                    provider="fake",
                ),
            )

    class _FakeExecutor:
        def __init__(self) -> None:
            self.registry = SimpleNamespace(
                skills={"read_file": object()},
                filter_by_agent=lambda *_a, **_kw: [],
                all_skills=lambda: [],
            )

    stack = SimpleNamespace(
        planner=SimpleNamespace(router=_FakeRouter()),
        executor=_FakeExecutor(),
        journal=None,
    )
    agent = SimpleNamespace(
        agent_id="tester", model="fake-model", capabilities={}, extra_skills=("*",)
    )
    intent = ParsedIntent(
        raw="say ok",
        intent_type="chitchat",
        normalized_goal="say ok",
        user_context={"mode": "chat"},
    )

    # First ensure BeforeModel can rewrite messages and AfterModel receives token metrics
    def _on_before(ev: BeforeModelEvent) -> HookDecision:
        return HookDecision.modify_messages(
            [*ev.messages, Message(role="user", content="injected-hook")]
        )

    def _on_after(ev: AfterModelEvent) -> HookDecision:
        after_tokens.append((ev.input_tokens, ev.output_tokens, ev.cache_read_tokens))
        return HookDecision.pass_through()

    from unittest.mock import patch

    dummy_specs = [
        ToolSpec(name="read_file", description="Read a file", input_schema={"type": "object"})
    ]
    with (
        patch(
            "runtime.sensing.gateway._tool_bridge_loop._resolve_native_tool_specs",
            return_value=("fake-model", dummy_specs, dummy_specs, 4),
        ),
        scoped_loop_hooks({"before_model": _on_before, "after_model": _on_after}),
    ):
        list(stream_agentic_fallback(stack, intent, agent, model="fake-model"))

    assert observed_models and observed_models[-1] == "injected-hook"
    assert after_tokens == [(1200, 45, 900)]

    # Verify BeforeCompact intercepts compaction in fit_native_request
    oversized_msgs = [
        Message(role="system", content="sys"),
        *[Message(role="user", content="X" * 20_000) for _ in range(12)],
    ]
    req = ModelRequest(model="fake-model", messages=oversized_msgs, max_tokens=1000)
    compact_seen = []

    def _on_compact(ev: BeforeCompactEvent) -> HookDecision:
        compact_seen.append(ev.estimated_tokens)
        return HookDecision.modify_messages(
            [
                Message(role="system", content="sys"),
                Message(role="user", content="custom-compacted"),
            ]
        )

    with (
        patch(
            "runtime.sensing.gateway._tool_bridge_context_budget.context_budget_tokens_for_model",
            return_value=6000,
        ),
        scoped_loop_hooks({"before_compact": _on_compact}),
    ):
        compacted_req = fit_native_request(req)
    assert compact_seen and compact_seen[0] > 6000
    assert compacted_req.messages[-1].content == "custom-compacted"


def test_headless_cli_diff_out_json_report_and_hooks_config(
    monkeypatch, tmp_path: Path, capsys
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path / "home"))
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / "app.py").write_text("x = 1\n", encoding="utf-8")
    for cmd in (
        ["git", "init", "-q"],
        ["git", "config", "user.email", "t@echo.local"],
        ["git", "config", "user.name", "Test"],
        ["git", "add", "."],
        ["git", "commit", "-q", "-m", "init"],
    ):
        subprocess.run(cmd, cwd=str(repo), check=True)
    # Dirty working tree change to be captured by --diff-out
    (repo / "app.py").write_text("x = 2\n", encoding="utf-8")

    hooks_file = tmp_path / "hooks.json"
    hooks_file.write_text(
        json.dumps(
            {
                "hooks": [
                    {
                        "event": "preToolUse",
                        "match": {"tool": "exec_shell"},
                        "command": [sys.executable, "-c", "import sys; sys.exit(0)"],
                    }
                ]
            }
        ),
        encoding="utf-8",
    )
    diff_out = tmp_path / "artifacts" / "out.diff"
    report_out = tmp_path / "artifacts" / "report.json"
    rc = cli_main(
        [
            "--no-color",
            "code",
            "say ok",
            "--cwd",
            str(repo),
            "--mock-response",
            "Final Answer: ok",
            "--output-format",
            "json",
            "--diff-out",
            str(diff_out),
            "--json-report",
            str(report_out),
            "--hooks-config",
            str(hooks_file),
        ]
    )
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["files_changed"] == ["M app.py"] or "app.py" in str(payload["files_changed"])
    assert "usage" in payload and "cache_weighted_tokens" in payload["usage"]
    assert "duration_ms" in payload
    assert diff_out.is_file() and "x = 2" in diff_out.read_text(encoding="utf-8")
    assert report_out.is_file()


def test_code_sdk_cli_wrappers_roundtrip(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path / "home"))
    client = EchoCodeClient(timeout=30.0)
    opts = CodeRunOptions(engine="echo", cwd=str(tmp_path), mock_response="Final Answer: sdk-ok")
    res = client.run_cli("say hi", options=opts)
    assert res.success is True
    assert res.final_answer == "sdk-ok"
    events = list(client.stream_cli("say hi", options=opts))
    assert any(ev.type == "result" and ev.data.get("final_answer") == "sdk-ok" for ev in events)


def test_minimax_code_acp_preset_present_and_valid() -> None:
    presets = {item["preset"]: item for item in custom_acp_presets()}
    assert "minimax-code" in presets
    entry = CustomAcpEngine.from_dict(presets["minimax-code"])
    assert entry.command == "mcode"
    assert entry.args == ("acp",)


def test_extended_15_repo_swe_suite_and_pareto_benchmark() -> None:
    frontier = compute_pareto_frontier(
        [
            ParetoPoint("base", 0.80, 5000.0, 100.0, 8, 10, {}),
            ParetoPoint("opt", 0.80, 2200.0, 80.0, 8, 10, {}),
            ParetoPoint("sota", 0.90, 3100.0, 90.0, 9, 10, {}),
        ]
    )
    assert set(frontier) == {"opt", "sota"}

    report = run_deterministic_pareto_eval()
    ext_results = report.task_results
    assert len(ext_results) == 15
    assert all(r.passed for r in ext_results), [r for r in ext_results if not r.passed]

    assert report.tasks_total == 15
    assert report.all_tasks_passed is True
    assert report.optimized_dominates_baseline is None
    assert not report.points and not report.pareto_frontier
    assert report.mode == "offline-fixtures"
    assert report.token_estimate["optimized"] < report.token_estimate["baseline"]
    assert report.cache_weighted_savings_ratio >= 0.35
    assert "No model ran" in render_pareto_markdown(report)


def test_live_swe_rejects_unchanged_code_even_when_repo_tests_pass(tmp_path: Path) -> None:
    from runtime.evals._swe_code_eval_fixtures import write_tree

    fixture = ALL_SWE_FIXTURES[0]
    assert fixture.baseline_passes
    write_tree(tmp_path, fixture.initial_files)
    assert not _verify_live_solution(tmp_path, fixture)
    (tmp_path / "tests/test_pricing.py").write_text("def test_ok(): pass", encoding="utf-8")
    assert not _verify_live_solution(tmp_path, fixture)
    from runtime.execution.suckers._write_skills_patch import _apply_patch

    write_tree(tmp_path, fixture.initial_files)
    assert _apply_patch(patch=fixture.solution_patch, sandbox_dir=str(tmp_path))["ok"]
    assert _verify_live_solution(tmp_path, fixture)


def test_gemini_volatile_system_isolation_and_thought_signature_roundtrip() -> None:
    from runtime.sensing.model_router.gemini_router import (
        GeminiModelRouter,
        _split_system_and_contents,
    )

    router = GeminiModelRouter(api_key="test-key")
    req = ModelRequest(
        model="gemini-3.5-flash-lite",
        messages=[
            Message(role="system", content="Static policy"),
            Message(role="system", content="Volatile note", cache_volatile=True),
            Message(role="user", content="inspect repo"),
        ],
        tools=[
            ToolSpec(
                name="grep_text",
                description="grep",
                input_schema={
                    "type": "object",
                    "properties": {"zeta": {"type": "string"}, "alpha": {"type": "string"}},
                },
            )
        ],
    )
    payload = router._build_payload(req)
    sys_parts = payload["systemInstruction"]["parts"]
    assert len(sys_parts) == 1 and sys_parts[0]["text"] == "Static policy"
    assert any(p.get("text") == "Volatile note" for p in payload["contents"][-1]["parts"])
    decl_props = list(
        payload["tools"][0]["functionDeclarations"][0]["parameters"]["properties"].keys()
    )
    assert decl_props == ["alpha", "zeta"]

    # thoughtSignature round-trip preservation
    raw_resp = {
        "candidates": [
            {
                "content": {
                    "parts": [
                        {
                            "functionCall": {"name": "read_file", "args": {"path": "app.py"}},
                            "thoughtSignature": "sig-abc-123",
                        }
                    ]
                }
            }
        ]
    }
    calls = router._extract_tool_calls(raw_resp)
    assert len(calls) == 1
    _sys, contents = _split_system_and_contents(
        [
            Message(role="user", content="read"),
            Message(
                role="assistant",
                content=[
                    {
                        "type": "tool_use",
                        "id": calls[0].id,
                        "name": "read_file",
                        "input": {"path": "app.py"},
                    }
                ],
            ),
        ]
    )
    assert contents[-1]["parts"][0]["thoughtSignature"] == "sig-abc-123"


def test_custom_models_exact_model_resolution_and_cli_router(monkeypatch, tmp_path: Path) -> None:
    from runtime.cli_core import _make_router
    from runtime.sensing.model_router.gemini_router import GeminiModelRouter
    from runtime.sensing.model_router.openai_router import build_fallback_router_from_custom_models

    cm_file = tmp_path / "custom_models.json"
    cm_file.write_text(
        json.dumps(
            {
                "gem": {
                    "provider": "gemini",
                    "base_url": "https://generativelanguage.googleapis.com/v1beta",
                    "api_key": "dummy-gem-key",
                    "models": ["gemini-4-carbon", "gemini-3.5-flash-lite"],
                }
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("OPENAI_BASE_URL", raising=False)

    picked = build_fallback_router_from_custom_models(prefer="gemini-3.5-flash-lite")
    assert isinstance(picked, GeminiModelRouter)
    assert picked.default_model == "gemini-3.5-flash-lite"

    cli_router = _make_router("gemini-3.5-flash-lite", None, None)
    assert isinstance(cli_router, GeminiModelRouter)
    assert cli_router.default_model == "gemini-3.5-flash-lite"


def test_cli_usage_tap_and_native_loop_flag(monkeypatch, tmp_path: Path, capsys) -> None:
    from runtime.cli_code import _UsageTapRouter
    from runtime.platform.models import CostEntry

    monkeypatch.setenv("ECHO_HOME", str(tmp_path / "home"))

    class _InnerRouter:
        capabilities = SimpleNamespace(supports_tool_use=True)

        def call(self, _req: ModelRequest) -> ModelResponse:
            return ModelResponse(
                text="ok",
                input_tokens=100,
                output_tokens=20,
                cache_read_tokens=80,
                cost=CostEntry(tokens_in=100, tokens_out=20, usd=0.001),
            )

        def call_stream(self, _req: ModelRequest):
            yield ModelStreamEvent(type="text_delta", delta="native-hi")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="native-hi",
                    input_tokens=1000,
                    output_tokens=50,
                    cache_read_tokens=700,
                    cost=CostEntry(tokens_in=1000, tokens_out=50, usd=0.002),
                ),
            )

    tap = _UsageTapRouter(_InnerRouter())
    tap.call(ModelRequest(model="m", messages=[Message(role="user", content="hi")]))
    list(tap.call_stream(ModelRequest(model="m", messages=[Message(role="user", content="hi")])))
    summary = tap.as_usage_dict()
    assert summary["model_calls"] == 2
    assert summary["input_tokens"] == 1100
    assert summary["cache_read_tokens"] == 780

    from unittest.mock import patch

    with patch("runtime.cli_core._make_router", return_value=_InnerRouter()):
        rc = cli_main(
            [
                "--no-color",
                "code",
                "say hi",
                "--engine",
                "echo",
                "--model",
                "fake-native",
                "--cwd",
                str(tmp_path),
                "--native-loop",
                "--permission-mode",
                "bypassPermissions",
                "--output-format",
                "json",
            ]
        )
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["success"] is True
    assert payload["final_answer"] == "native-hi"
    calls = payload["usage"]["model_calls"]
    assert calls >= 1
    assert payload["usage"]["input_tokens"] == 1000 * calls
    assert payload["usage"]["cache_read_tokens"] == 700 * calls
    assert payload["usage"]["cache_hit_rate"] == 0.7


def test_run_tests_autodetects_python_tests_without_pyproject(tmp_path: Path) -> None:
    from runtime.execution.suckers._write_skills_quality import _run_tests

    tests_dir = tmp_path / "tests"
    tests_dir.mkdir()
    (tests_dir / "test_ok.py").write_text(
        "def test_one():\n    assert 1 + 1 == 2\n", encoding="utf-8"
    )
    res = _run_tests(cwd=str(tmp_path), sandbox_dir=str(tmp_path))
    assert res.get("error") != "cannot auto-detect test runner; pass command explicitly"


def test_native_loop_code_mode_budget_floor() -> None:
    from runtime.sensing.gateway._tool_bridge_loop_context import _NativeLoopContext
    from runtime.sensing.gateway._tool_bridge_loop_setup import _initialize_tracking

    def _ctx(mode: str, extra: dict | None = None) -> _NativeLoopContext:
        c = _NativeLoopContext(
            stack=SimpleNamespace(),
            intent=ParsedIntent(raw="x", intent_type="task", normalized_goal="x"),
            agent=None,
            model="m",
            sub_event_queue=None,
            steering_drain=None,
            _register_native_finalizer=None,
        )
        c.effective_model = "m"
        c._intent_user_context = {"mode": mode, **(extra or {})}
        c._code_change_task = mode == "code"
        c._ordered_read_handoffs = []
        return c

    code_ctx = _ctx("code")
    _initialize_tracking(code_ctx)
    assert code_ctx._native_trajectory_budget.limits.tokens == 500_000

    chat_ctx = _ctx("chat")
    _initialize_tracking(chat_ctx)
    assert chat_ctx._native_trajectory_budget.limits.tokens == 100_000

    custom_ctx = _ctx("code", {"max_tokens_budget": 750_000})
    _initialize_tracking(custom_ctx)
    assert custom_ctx._native_trajectory_budget.limits.tokens == 750_000
