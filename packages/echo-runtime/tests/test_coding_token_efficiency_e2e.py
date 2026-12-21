"""End-to-end tests for pure-coding token efficiency optimizations (1-6)."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.evals.harness_ablation_eval import run_harness_ablation
from runtime.execution.subagents import bridge as subagent_bridge
from runtime.execution.subagents._bridge_identity import (
    _resolve_cheap_subagent_model,
    should_use_asymmetric_cheap_model,
)
from runtime.execution.suckers import Skill, SkillRegistry
from runtime.execution.tool_engine._broker_catalog import DEFERRED_DISCOVERY_TOOL_NAME
from runtime.execution.tool_engine.executor import ToolExecutor
from runtime.execution.workflow import (
    PTC_READ_ONLY_TOOLS,
    WorkflowEngine,
    WorkflowWorkerPool,
)
from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import Message, ModelRequest, ToolCall, ToolSpec
from runtime.platform.process.session import Session, session_scope
from runtime.safety.auth import TrustEngine
from runtime.sensing.gateway import _tool_bridge_context_budget as budget_mod
from runtime.sensing.gateway import _tool_bridge_exec as exec_mod
from runtime.sensing.gateway import _tool_bridge_loop_prompt as prompt_mod
from runtime.sensing.model_router.anthropic_router import (
    _apply_prompt_cache_hints,
    _split_system_partitioned,
)
from runtime.sensing.model_router.openai_router import OpenAIModelRouter


def test_volatile_system_isolation_preserves_anthropic_and_openai_prefix_cache() -> None:
    msg = Message(role="system", content="volatile", cache_volatile=True)
    assert "cache_volatile" not in msg.model_dump()

    static_sys = "Static system policy prefix. " * 140
    msgs_a = [Message(role="system", content=static_sys), Message(role="user", content="turn 1")]
    prompt_mod._insert_volatile_system_message(
        msgs_a, Message(role="system", content="RELEVANT LONG-TERM MEMORY: alpha")
    )
    assert msgs_a[1].role == "system" and msgs_a[1].cache_volatile is True

    msgs_b = [Message(role="system", content=static_sys), Message(role="user", content="turn 2")]
    prompt_mod._insert_volatile_system_message(
        msgs_b, Message(role="system", content="RELEVANT LONG-TERM MEMORY: beta")
    )

    s_a, v_a, rest_a = _split_system_partitioned(msgs_a)
    s_b, v_b, rest_b = _split_system_partitioned(msgs_b)
    sys_a, _, _ = _apply_prompt_cache_hints(s_a, rest_a, None, volatile_system_text=v_a)
    sys_b, _, _ = _apply_prompt_cache_hints(s_b, rest_b, None, volatile_system_text=v_b)
    assert isinstance(sys_a, list) and isinstance(sys_b, list)
    assert sys_a[0] == sys_b[0]
    assert sys_a[0]["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" not in sys_a[1]
    assert sys_a[1]["text"] != sys_b[1]["text"]

    router = OpenAIModelRouter(
        base_url="https://api.openai.com/v1",
        api_key="sk-test",
        default_model="gpt-4o",
    )
    tools = [
        ToolSpec(
            name="read_file",
            description="Read file",
            input_schema={
                "type": "object",
                "properties": {"z": {"type": "string"}, "a": {"type": "int"}},
            },
        )
    ]
    p_a = router._build_payload(
        ModelRequest(model="gpt-4o", messages=msgs_a, tools=tools), "gpt-4o"
    )
    p_b = router._build_payload(
        ModelRequest(model="gpt-4o", messages=msgs_b, tools=tools), "gpt-4o"
    )
    assert p_a["prompt_cache_key"] == p_b["prompt_cache_key"]
    param_keys = list(p_a["tools"][0]["function"]["parameters"].keys())
    assert param_keys == sorted(param_keys)


def test_native_code_mode_prefix_freeze_deferred_discovery_and_compact_prompt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    registry = SkillRegistry()

    def _noop(**_kwargs: Any) -> str:
        return "ok"

    for name in (
        "read_file",
        "edit_file",
        "grep_text",
        "glob_files",
        "run_code_query",
        "remember",
        "call_agent",
        "update_soul",
        "learn_skill_from_text",
    ):
        registry.register(
            Skill(
                name=name,
                description=f"Run {name}",
                trusted_source=f"skill://public/{name}",
                handler=_noop,
            ),
            verify_tests=False,
        )
    for i in range(55):
        registry.register(
            Skill(
                name=f"mcp_srv{i // 10}_op_{i}",
                description=("Refund billing invoice order" if i == 41 else f"Remote op {i}"),
                trusted_source=f"skill://public/mcp_srv{i // 10}_op_{i}",
                handler=_noop,
            ),
            verify_tests=False,
        )

    stack = SimpleNamespace(
        executor=ToolExecutor(registry, TrustEngine()),
        planner=SimpleNamespace(planner_model="gpt-5"),
    )
    code_msgs: list[Message] = [Message(role="user", content="fix the bug")]
    code_intent = ParsedIntent(
        raw="fix the bug",
        intent_type="task",
        normalized_goal="fix the bug",
        user_context={"metadata": {"mode": "code"}},
    )
    prompt_mod._insert_capability_assertions(messages=code_msgs, stack=stack, intent=code_intent)

    chat_msgs: list[Message] = [Message(role="user", content="hello")]
    chat_intent = ParsedIntent(
        raw="hello",
        intent_type="chitchat",
        normalized_goal="hello",
        user_context={"metadata": {"mode": "chat"}},
    )
    prompt_mod._insert_capability_assertions(messages=chat_msgs, stack=stack, intent=chat_intent)

    code_cap_chars = sum(len(str(m.content)) for m in code_msgs if m.role == "system")
    chat_cap_chars = sum(len(str(m.content)) for m in chat_msgs if m.role == "system")
    assert 0 < code_cap_chars < chat_cap_chars * 0.3

    monkeypatch.setenv("ECHO_DEFERRED_TOOL_THRESHOLD", "20")
    sess = Session(thread_id="t-native-ptc", metadata={})
    _, specs_1, _, _ = prompt_mod._resolve_native_tool_specs(
        model="gpt-5",
        stack=stack,
        agent=None,
        _intent_user_context={"metadata": {"mode": "code"}},
        intent=ParsedIntent(
            raw="refund invoice", intent_type="task", normalized_goal="refund invoice"
        ),
        _code_change_task=True,
        max_tool_rounds=10,
        messages=code_msgs,
        session_obj=sess,
    )
    _, specs_2, _, _ = prompt_mod._resolve_native_tool_specs(
        model="gpt-5",
        stack=stack,
        agent=None,
        _intent_user_context={"metadata": {"mode": "code"}},
        intent=ParsedIntent(
            raw="check calendar", intent_type="task", normalized_goal="check calendar"
        ),
        _code_change_task=True,
        max_tool_rounds=10,
        messages=list(code_msgs),
        session_obj=sess,
    )
    names_1 = [s.name for s in specs_1]
    names_2 = [s.name for s in specs_2]
    assert names_1 == names_2
    assert "run_code_query" in names_1
    assert DEFERRED_DISCOVERY_TOOL_NAME in names_1
    assert "_native_deferred_tool_catalog" in sess.metadata

    with session_scope(sess):
        out, is_err = exec_mod._execute_tool_call(
            stack,
            ToolCall(
                id="call-disc", name=DEFERRED_DISCOVERY_TOOL_NAME, input={"query": "refund invoice"}
            ),
        )
    assert is_err is False
    payload = json.loads(out)
    assert payload["tools"][0]["name"] == "mcp_srv4_op_41"


def test_native_context_budget_evicts_superseded_reads_and_preserves_dead_ends(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(budget_mod, "context_budget_tokens_for_model", lambda _m: 1_200)
    monkeypatch.setattr(budget_mod, "model_context_window", lambda _m: None)

    dup_read_1 = [
        Message(
            role="assistant",
            content=[
                {"type": "tool_use", "id": "r1", "name": "read_file", "input": {"path": "app.py"}}
            ],
        ),
        Message(
            role="user",
            content=[{"type": "tool_result", "tool_use_id": "r1", "content": "x = 1\n" * 180}],
        ),
    ]
    failed_exchange = [
        Message(
            role="assistant",
            content=[
                {
                    "type": "tool_use",
                    "id": "t1",
                    "name": "exec_shell",
                    "input": {"command": "pytest"},
                }
            ],
        ),
        Message(
            role="user",
            content=[
                {
                    "type": "tool_result",
                    "tool_use_id": "t1",
                    "content": "exit code 1\nAssertionError: broken auth\n" + ("log line\n" * 700),
                }
            ],
        ),
    ]
    dup_read_2 = [
        Message(
            role="assistant",
            content=[
                {"type": "tool_use", "id": "r2", "name": "read_file", "input": {"path": "app.py"}}
            ],
        ),
        Message(
            role="user",
            content=[{"type": "tool_result", "tool_use_id": "r2", "content": "x = 2\n" * 40}],
        ),
    ]
    # Case A: L2 superseded file-read eviction keeps the trajectory under budget
    # without needing to drop any exchange.
    tail_check = [
        Message(
            role="assistant",
            content=[
                {
                    "type": "tool_use",
                    "id": "c3",
                    "name": "grep_text",
                    "input": {"pattern": "foo"},
                }
            ],
        ),
        Message(
            role="user",
            content=[{"type": "tool_result", "tool_use_id": "c3", "content": "app.py:1"}],
        ),
    ]
    l2_req = ModelRequest(
        model="gpt-5",
        max_tokens=100,
        messages=[
            Message(role="system", content="policy"),
            Message(role="user", content="fix app"),
            *dup_read_1,
            *dup_read_2,
            *tail_check,
        ],
    )
    l2_compacted = budget_mod.fit_native_request(l2_req)
    l2_rendered = "\n".join(str(m.content) for m in l2_compacted.messages)
    assert "Superseded read of app.py" in l2_rendered

    # Case B: when an oversized failed exchange must be pruned, its failure
    # signal is preserved in the compaction notice as a dead end.
    req = ModelRequest(
        model="gpt-5",
        max_tokens=100,
        messages=[
            Message(role="system", content="policy"),
            Message(role="user", content="fix app"),
            *failed_exchange,
            *dup_read_2,
        ],
    )
    compacted = budget_mod.fit_native_request(req)
    rendered = "\n".join(str(m.content) for m in compacted.messages)
    assert "Failed attempts (do not retry unchanged):" in rendered
    assert "AssertionError: broken auth" in rendered


def test_native_execute_tool_call_juices_non_read_outputs_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("ECHO_TOKEN_JUICE", raising=False)
    registry = SkillRegistry()
    noisy_html = (
        "<html><body><nav>Header</nav>"
        + ("<div class='ad'>promo filler text</div>" * 70)
        + "<main><p>Real result: 42</p></main></body></html>"
    )
    registry.register(
        Skill(
            name="web_fetch",
            description="Fetch web page",
            trusted_source="skill://public/web_fetch",
            handler=lambda url="": noisy_html,
        ),
        verify_tests=False,
    )
    registry.register(
        Skill(
            name="read_file",
            description="Read local file",
            trusted_source="skill://public/read_file",
            handler=lambda path="": noisy_html,
        ),
        verify_tests=False,
    )
    stack = SimpleNamespace(executor=ToolExecutor(registry, TrustEngine()))

    juiced_out, err_fetch = exec_mod._execute_tool_call(
        stack, ToolCall(id="c1", name="web_fetch", input={"url": "https://example.com"})
    )
    raw_read_out, err_read = exec_mod._execute_tool_call(
        stack, ToolCall(id="c2", name="read_file", input={"path": "page.html"})
    )
    assert err_fetch is False and err_read is False
    assert "Real result: 42" in juiced_out
    assert len(juiced_out) < len(noisy_html)
    assert raw_read_out == noisy_html


def test_workflow_worker_pool_warms_executes_and_cleans_up() -> None:
    pool = WorkflowWorkerPool(max_idle=1)
    try:
        # First call returns None and triggers background warm-up.
        assert pool.acquire() is None

        async def _wait_warm() -> None:
            for _ in range(50):
                if pool.idle_count >= 1:
                    return
                await asyncio.sleep(0.05)

        asyncio.run(_wait_warm())
        assert pool.idle_count == 1

        async def _run_pooled() -> int:
            async def _dispatch(req: dict[str, Any]) -> dict[str, Any]:
                return {"ok": True, "output": f"body:{req.get('arguments', {}).get('path')}"}

            engine = WorkflowEngine(
                allow_agents=False,
                max_total_agents=0,
                allowed_tools=PTC_READ_ONLY_TOOLS,
                tool_dispatch=_dispatch,
                worker_pool=pool,
            )
            run = engine.start(
                {
                    "meta": {"name": "pooled-ptc", "description": "pool test"},
                    "script": 'return await tool("read_file", {"path": "x.py"})',
                }
            )
            res = await run.result
            await run.dispose()
            assert res.stop_reason == "completed"
            assert res.value == "body:x.py"
            return res.tools_called

        assert asyncio.run(_run_pooled()) == 1
    finally:
        pool.close_all()
        assert pool.idle_count == 0


def test_asymmetric_cheap_subagent_routing_and_value_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ECHO_ASYMMETRIC_SUBAGENT_ROUTING", "1")
    assert should_use_asymmetric_cheap_model("explorer") is True
    assert should_use_asymmetric_cheap_model("researcher") is True
    assert should_use_asymmetric_cheap_model("verifier") is True
    assert should_use_asymmetric_cheap_model("coder") is False
    assert should_use_asymmetric_cheap_model("explorer", explicit=False) is False
    assert (
        should_use_asymmetric_cheap_model("explorer", context={"force_main_model": True}) is False
    )

    monkeypatch.delenv("ECHO_SUBAGENT_CHEAP_MODEL", raising=False)
    monkeypatch.setenv("ECHO_MODEL_VALUE", "gemini-3-flash")
    assert _resolve_cheap_subagent_model() == "gemini-3-flash"

    seen: list[bool] = []
    orig_cls = subagent_bridge._SubagentCall

    def _capture_call(**kwargs: Any) -> Any:
        seen.append(bool(kwargs.get("use_cheap_model")))
        return SimpleNamespace(
            run=lambda: {"agent_id": kwargs["agent_id"], "output": "ok", "success": True}
        )

    monkeypatch.setattr(subagent_bridge, "_SubagentCall", _capture_call)
    try:
        subagent_bridge.call_subagent("explorer", "scan files")
        subagent_bridge.call_subagent("coder", "edit files")
    finally:
        monkeypatch.setattr(subagent_bridge, "_SubagentCall", orig_cls)
    assert seen == [True, False]


def test_ablation_eval_passes_new_efficiency_invariants() -> None:
    report = run_harness_ablation()
    assert report.all_passed is True
    eff = dict(report.efficiency_checks)
    assert eff["volatile_system_prefix_isolation"] is True
    assert eff["asymmetric_subagent_routing"] is True
