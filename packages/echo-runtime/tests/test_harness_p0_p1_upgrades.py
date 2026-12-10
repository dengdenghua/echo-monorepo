"""Regression tests for P0 + P1 + P2 Echo Native Engine harness upgrades."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

from runtime.core.cerebrum._react_prompt_assembly_sections import (
    _COMPACT_CODE_SKILL_SELECTION_CONTRACT,
)
from runtime.core.cerebrum.react_auto_verify import (
    _is_safe_reverify_command,
    _try_auto_verification_salvage,
)
from runtime.core.cerebrum.react_loop import stream_react_loop
from runtime.core.cerebrum.react_native import model_supports_tool_use
from runtime.core.cerebrum.react_types import ReActStep
from runtime.evals.swe_code_eval import run_deterministic_suite
from runtime.execution.suckers import Skill, SkillRegistry
from runtime.execution.suckers._write_skills_file import _edit_file
from runtime.execution.tool_engine import ToolExecutor
from runtime.platform.models import ParsedIntent
from runtime.platform.models.rescue_policy import (
    _recent_stall_expiry,
    is_model_stalled,
    is_transient_rate_limit_error,
    is_zero_quota_error,
    note_model_zero_quota,
    parse_retry_after_seconds,
)
from runtime.safety.auth import TrustEngine
from runtime.sensing.model_router.gemini_router import (
    GeminiModelRouter,
    _sanitize_gemini_schema,
)
from runtime.sensing.model_router.models import (
    CostEntry,
    Message,
    ModelRequest,
    ModelResponse,
    ModelStreamEvent,
    ToolCall,
    ToolSpec,
)
from runtime.sensing.model_router.pooled_router import PooledModelRouter
from runtime.sensing.model_router.provider import ProviderCapabilities


def _drain(gen: Any) -> tuple[list[dict[str, Any]], Any]:
    events: list[dict[str, Any]] = []
    try:
        while True:
            events.append(next(gen))
    except StopIteration as stop:
        return events, stop.value


def test_model_supports_tool_use_unwraps_custom_wrapper_and_pooled_router(monkeypatch) -> None:
    monkeypatch.setattr(
        "runtime.platform.models.custom_model_flags.model_supports_tool_use",
        lambda model, base_url=None: model != "blocked-custom-model",
    )

    class _ProviderRouter:
        capabilities = ProviderCapabilities(supports_tool_use=True)

    class _UpstreamModelRewriteLike:
        def __init__(self, inner: Any) -> None:
            self._inner = inner

        def _resolve(self, request: Any) -> str:
            # Mirrors config_router._UpstreamModelRewrite._resolve taking ModelRequest
            return str(request.model)

        @property
        def capabilities(self):
            return self._inner.capabilities

    class _DispatchLike:
        def _resolve(self, model: str) -> Any:
            return _UpstreamModelRewriteLike(_ProviderRouter())

    assert model_supports_tool_use(_DispatchLike(), "echo-custom-model:v1:abc") is True
    assert model_supports_tool_use(_DispatchLike(), "blocked-custom-model") is False

    # PooledModelRouter propagates inner router capabilities when initialized.
    from runtime.sensing.model_router.credential_pool import CredentialPool

    pool = CredentialPool(keys=["k1"])
    pooled = PooledModelRouter(pool=pool, router_factory=lambda _k: _ProviderRouter())
    assert pooled.capabilities is None
    pooled._get_router("k1")
    assert pooled.capabilities is not None
    assert pooled.capabilities.supports_tool_use is True
    assert model_supports_tool_use(pooled, "any-model") is True


def test_gemini_schema_sanitizer_strips_unsupported_fields_and_keeps_valid_decls() -> None:
    cleaned = _sanitize_gemini_schema(
        {
            "type": "object",
            "title": "MyTool",
            "additionalProperties": False,
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "properties": {
                "paths": {
                    "type": "array",
                    "default": [],
                    "description": "Target files",
                },
                "extra": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": True,
                    "description": "Freeform bag",
                },
                "count": {"type": ["integer", "null"], "default": 1},
            },
            "required": ["paths", "deleted_key"],
        }
    )
    assert cleaned == {
        "type": "object",
        "properties": {
            "paths": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Target files",
            },
            "extra": {
                "type": "string",
                "description": "Freeform bag",
            },
            "count": {"type": "integer", "nullable": True},
        },
        "required": ["paths"],
    }
    assert _sanitize_gemini_schema({"type": "object", "properties": {}}) is None

    captured: list[dict[str, Any]] = []

    class _FakeHttp:
        def post(self, url, json=None, params=None, headers=None):
            captured.append(json)
            return SimpleNamespace(
                status_code=200,
                text="",
                json=lambda: {
                    "candidates": [
                        {"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}
                    ],
                    "usageMetadata": {"promptTokenCount": 5, "candidatesTokenCount": 2},
                },
            )

    router = GeminiModelRouter(api_key="test", client=_FakeHttp())
    router.call(
        ModelRequest(
            model="gemini-3.5-flash-lite",
            messages=[Message(role="user", content="hi")],
            tools=[
                ToolSpec(
                    name="list_cwd",
                    description="List cwd",
                    input_schema={
                        "type": "object",
                        "properties": {},
                        "additionalProperties": False,
                    },
                ),
                ToolSpec(
                    name="read_file",
                    description="Read file",
                    input_schema={
                        "type": "object",
                        "properties": {"path": {"type": "string", "default": ""}},
                        "required": ["path"],
                        "additionalProperties": False,
                    },
                ),
            ],
        )
    )
    decls = captured[0]["tools"][0]["functionDeclarations"]
    assert "parameters" not in decls[0]
    assert decls[1]["parameters"] == {
        "type": "object",
        "properties": {"path": {"type": "string"}},
        "required": ["path"],
    }


def test_red_verification_auto_salvage_only_triggers_safely_after_edit(tmp_path: Path) -> None:
    assert _is_safe_reverify_command("pytest tests/test_limiter.py -q") is True
    assert _is_safe_reverify_command("uv run pytest -q") is True
    assert _is_safe_reverify_command("python -m ruff check .") is True
    assert _is_safe_reverify_command("pytest && whoami") is False
    assert _is_safe_reverify_command("rm -rf .") is False

    # Red verify BEFORE edit -> salvages cleanly.
    steps = [
        ReActStep(
            iteration=1,
            thought="check tests",
            action='exec_shell({"command": "pytest -q"})',
            observation="1 failed",
            action_results=[{"ok": False, "tool": "exec_shell"}],
        ),
        ReActStep(
            iteration=2,
            thought="fix bug",
            action='edit_file({"path": "a.py", "old_string": "x", "new_string": "y"})',
            observation="ok",
            action_results=[{"ok": True, "tool": "edit_file"}],
        ),
    ]
    step = _try_auto_verification_salvage(
        "red-verification guard",
        steps,
        iteration=3,
        cwd=str(tmp_path),
    )
    assert step is not None
    assert "run_tests" in step.action
    assert "pytest -q" in step.action

    # Red verify AFTER edit (no subsequent edit) -> does not mask real failure by auto-rerunning.
    no_post_edit = [steps[1], steps[0]]
    assert (
        _try_auto_verification_salvage(
            "red-verification guard",
            no_post_edit,
            iteration=3,
            cwd=str(tmp_path),
        )
        is None
    )


def test_429_transient_backoff_before_failover_and_zero_quota_blacklist(monkeypatch) -> None:
    zero = RuntimeError("http_429: limit: 0, model: gemini-4-carbon")
    transient = RuntimeError("http_429: RESOURCE_EXHAUSTED, please retry in 5s")
    assert is_zero_quota_error(zero) is True
    assert is_transient_rate_limit_error(zero) is False
    assert is_zero_quota_error(transient) is False
    assert is_transient_rate_limit_error(transient) is True
    assert parse_retry_after_seconds(transient) == 5.0

    saved = dict(_recent_stall_expiry)
    try:
        note_model_zero_quota("gemini-4-carbon")
        assert is_model_stalled("gemini-4-carbon") is True
    finally:
        _recent_stall_expiry.clear()
        _recent_stall_expiry.update(saved)

    waits: list[float] = []
    monkeypatch.setattr(
        "runtime.core.cerebrum.react_model_stream._wait_rate_limit_backoff",
        lambda sec, _c=None: waits.append(sec) or True,
    )

    class _FlakyTransientRouter:
        capabilities = ProviderCapabilities(supports_tool_use=True)

        def __init__(self) -> None:
            self.calls = 0

        def call_stream(self, req: Any):  # noqa: ARG002
            self.calls += 1
            if self.calls == 1:
                raise RuntimeError("http_429: RESOURCE_EXHAUSTED please retry in 3s")
            yield ModelStreamEvent(type="text_delta", delta="Final Answer: recovered")
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(text="Final Answer: recovered", model="m1", cost=CostEntry()),
            )

    registry = SkillRegistry()
    stack = SimpleNamespace(
        planner=SimpleNamespace(router=_FlakyTransientRouter(), planner_model="m1"),
        executor=ToolExecutor(registry, TrustEngine(trusted_sources=["*"], unknown_policy="allow")),
    )
    intent = ParsedIntent(
        raw="hello", intent_type="task", normalized_goal="hello", user_context={"mode": "chat"}
    )
    events, result = _drain(stream_react_loop(stack, intent, agent=None, max_iterations=4))
    assert waits == [3.0]
    assert result is not None and result.final_answer == "recovered"
    assert any(e["type"] == "react_retry" and e.get("kind") == "rate_limit_backoff" for e in events)


def test_edit_file_mismatch_returns_closest_line_snippet(tmp_path: Path) -> None:
    target = tmp_path / "sample.py"
    target.write_text(
        "def alpha():\n    return 1\n\ndef beta(x, y):\n    total = x + y\n    return total\n",
        encoding="utf-8",
    )
    res = _edit_file(
        path="sample.py",
        old_string="def beta(x, y):\n    total = x - y\n    return total",
        new_string="def beta(x, y):\n    return x * y",
        sandbox_dir=str(tmp_path),
    )
    assert res["error"] == "old_string_not_found"
    assert res["closest_match_line"] == 4
    assert "4: def beta(x, y):" in res["closest_snippet"]


def test_code_mode_native_prompt_trims_skill_selection_and_buffers_ungrounded_initial_prose(
    tmp_path: Path,
) -> None:
    class _Router:
        capabilities = ProviderCapabilities(supports_tool_use=True)

        def __init__(self) -> None:
            self.requests: list[Any] = []
            self.calls = 0

        def call_stream(self, req: Any):
            self.requests.append(req)
            self.calls += 1
            if self.calls == 1:
                # Model tries to emit a 40-char zero-anchor guess on iter 0 before reading AGENTS.md
                guess = "正在检查 AGENTS.md 并先给出初步猜测结论。"
                yield ModelStreamEvent(type="text_delta", delta=guess)
                tc = ToolCall(id="c1", name="echo", input={"text": "AGENTS.md"})
                yield ModelStreamEvent(type="tool_use", tool_call=tc)
                yield ModelStreamEvent(
                    type="done",
                    final=ModelResponse(text=guess, model="m1", tool_calls=[tc], cost=CostEntry()),
                )
                return
            ans = "Final Answer: verified content"
            yield ModelStreamEvent(type="text_delta", delta=ans)
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(text=ans, model="m1", cost=CostEntry()),
            )

    (tmp_path / "a.py").write_text("x = 1\n", encoding="utf-8")
    (tmp_path / "b.py").write_text("y = 2\n", encoding="utf-8")
    router = _Router()
    registry = SkillRegistry()
    registry.register(
        Skill(
            name="echo",
            description="echo tool",
            handler=lambda text="": {"ok": True, "text": text},
            trusted_source="builtin://echo",
        )
    )
    stack = SimpleNamespace(
        planner=SimpleNamespace(router=router, planner_model="m1"),
        executor=ToolExecutor(registry, TrustEngine(trusted_sources=["*"], unknown_policy="allow")),
    )
    intent = ParsedIntent(
        raw="读 AGENTS.md 然后总结",
        intent_type="task",
        normalized_goal="读 AGENTS.md 然后总结",
        user_context={"mode": "code", "workspace_path": str(tmp_path)},
    )
    events, result = _drain(stream_react_loop(stack, intent, agent=None, max_iterations=4))
    sys_prompt = str(router.requests[0].messages[0].content or "")
    assert _COMPACT_CODE_SKILL_SELECTION_CONTRACT.strip() in sys_prompt
    assert "apply_patch" in sys_prompt
    assert "propose_patch" not in sys_prompt
    # Iteration 1 buffered zero-anchor text until tool_calls finished — nothing leaked to text_delta!
    iter1_deltas = [e for e in events if e["type"] == "text_delta" and e.get("iteration") == 1]
    assert iter1_deltas == []
    assert result is not None and result.final_answer == "verified content"


def test_deterministic_swe_suite_all_10_pass() -> None:
    results = run_deterministic_suite()
    assert len(results) == 10
    assert all(r.passed for r in results), results


def test_gemini_allowlist_strips_const_discriminator_ref_anyof_and_minimum() -> None:
    from runtime.sensing.model_router.gemini_router import _GEMINI_ALLOWED_SCHEMA_KEYS

    schema = {
        "type": "object",
        "properties": {
            "kind": {"const": "chart", "description": "fixed kind"},
            "items": {
                "type": "array",
                "items": {
                    "oneOf": [
                        {"type": "null"},
                        {
                            "type": "object",
                            "discriminator": {"propertyName": "mode"},
                            "properties": {
                                "ref_node": {"$ref": "#/$defs/Node"},
                                "count": {"type": "integer", "minimum": 1, "enum": [1, 2]},
                            },
                            "required": ["ref_node", "ghost"],
                        },
                    ]
                },
            },
        },
        "required": ["kind", "items"],
    }
    sanitized = _sanitize_gemini_schema(schema)
    assert isinstance(sanitized, dict)

    def _walk(node: Any) -> None:
        if isinstance(node, dict):
            assert set(node) <= _GEMINI_ALLOWED_SCHEMA_KEYS
            for k, v in node.items():
                if k == "properties" and isinstance(v, dict):
                    for child in v.values():
                        _walk(child)
                elif k == "items":
                    _walk(v)

    _walk(sanitized)
    assert sanitized["properties"]["kind"] == {
        "type": "string",
        "enum": ["chart"],
        "description": "fixed kind",
    }
    inner_obj = sanitized["properties"]["items"]["items"]
    assert inner_obj["nullable"] is True
    assert inner_obj["properties"]["ref_node"] == {"type": "string"}
    assert inner_obj["properties"]["count"] == {"type": "integer"}
    assert inner_obj["required"] == ["ref_node"]


def test_slim_code_catalog_stays_compact_on_cross_module_refactor() -> None:
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs

    reg = SkillRegistry()
    names = [
        "read_file",
        "edit_file",
        "multi_edit_file",
        "apply_patch",
        "exec_shell",
        "glob_files",
        "grep_text",
        "call_agent_parallel",
        "show_visual",
        "docx",
        "deep-research-swarm",
    ] + [f"extra_tool_{idx}" for idx in range(50)]
    for name in names:
        reg.register(
            Skill(
                name=name,
                description=f"tool {name}",
                handler=lambda **_kw: {"ok": True},
                trusted_source="builtin://test",
            ),
            verify_tests=False,
        )
    specs = build_anthropic_tool_specs(
        reg,
        goal="跨模块重构整个项目的计价与鉴权接口",
        user_context={"mode": "code", "workspace_path": "/tmp/ws"},
    )
    spec_names = {s.name for s in specs}
    assert len(specs) <= 30
    assert "call_agent_parallel" in spec_names
    assert "apply_patch" in spec_names
    assert "show_visual" not in spec_names
    assert "docx" not in spec_names
    assert "deep-research-swarm" not in spec_names
