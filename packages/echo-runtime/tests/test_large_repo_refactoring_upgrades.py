"""Regression tests for P0/P1/P2 large-repo deep-refactoring upgrades."""

from __future__ import annotations

import json
import threading
import time
from types import SimpleNamespace
from typing import Any

from runtime.execution.suckers import Skill, SkillRegistry


def _noop(**_kwargs: Any) -> dict[str, Any]:
    return {"ok": True}


def _make_full_code_registry() -> SkillRegistry:
    registry = SkillRegistry()
    names = [
        "ask_user_question",
        "todo_write",
        "search_capabilities",
        "find_capability",
        "query_capability",
        "use_capability",
        "search_skills",
        "query_skill",
        "execute_skill",
        "list_cwd",
        "read_file",
        "read_file_range",
        "read_files",
        "file_stats",
        "glob_files",
        "grep_text",
        "lsp_definition",
        "lsp_references",
        "lsp_document_symbols",
        "code_search",
        "code_find_symbol",
        "code_analyze",
        "write_text_file",
        "edit_file",
        "multi_edit_file",
        "apply_patch",
        "exec_shell",
        "run_tests",
        "git_status",
        "git_diff",
        "show_visual",
        "web_search",
        "bb_write",
        "call_agent_parallel",
    ]
    for idx in range(30):
        names.append(f"extra_skill_{idx}")
    for name in names:
        registry.register(
            Skill(
                name=name,
                description=f"Tool {name} description.",
                summary=f"Summary {name}",
                handler=_noop,
                trusted_source="builtin://test",
            ),
            verify_tests=False,
        )
    return registry


def test_p0_code_nav_lsp_patch_in_priority_pools_and_multimodule_exposes_parallel() -> None:
    from runtime.core.cerebrum._react_context_helpers import _format_skill_catalog
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs

    registry = _make_full_code_registry()
    expected_code_tools = {
        "apply_patch",
        "glob_files",
        "grep_text",
        "lsp_definition",
        "lsp_references",
        "lsp_document_symbols",
    }

    specs = build_anthropic_tool_specs(
        registry,
        goal="在 src/calc.py 修复一个函数签名并验证",
        user_context={"mode": "code", "workspace_path": "/tmp/ws"},
    )
    spec_names = {s.name for s in specs}
    assert len(specs) <= 30
    assert expected_code_tools.issubset(spec_names)
    assert "call_agent_parallel" not in spec_names

    catalog = _format_skill_catalog(
        registry,
        max_skills=100,
        user_context={"mode": "code"},
        goal="在 src/calc.py 修复一个函数签名并验证",
    )
    catalog_entries = [ln for ln in catalog.splitlines() if ln.startswith("  - ")]
    assert len(catalog_entries) <= 36
    for tool_name in expected_code_tools:
        assert f"  - {tool_name}:" in catalog
    assert "  - show_visual:" not in catalog
    assert "  - call_agent_parallel:" not in catalog

    multi_specs = build_anthropic_tool_specs(
        registry,
        goal="Across all packages in the monorepo, refactor auth interface in parallel",
        user_context={"mode": "code", "workspace_path": "/tmp/ws"},
    )
    multi_names = {s.name for s in multi_specs}
    assert "call_agent_parallel" in multi_names

    multi_catalog = _format_skill_catalog(
        registry,
        max_skills=100,
        user_context={"mode": "code"},
        goal="跨模块重构整个 monorepo 的鉴权接口",
    )
    assert "  - call_agent_parallel:" in multi_catalog


def test_p0_apply_patch_codex_and_unified_transactional_and_rollback(
    monkeypatch: Any,
    tmp_path: Any,
) -> None:
    from runtime.execution.suckers._write_skills_patch import _apply_patch

    target_mod = tmp_path / "pkg" / "mod.py"
    target_mod.parent.mkdir(parents=True, exist_ok=True)
    target_mod.write_text("def greet():\n    return 'old'\n", encoding="utf-8")
    obsolete = tmp_path / "pkg" / "legacy.py"
    obsolete.write_text("OLD = 1\n", encoding="utf-8")

    codex_patch = "\n".join(
        [
            "*** Begin Patch",
            "*** Add File: pkg/helper.py",
            "+def helper():",
            "+    return 42",
            "*** Update File: pkg/mod.py",
            "@@",
            " def greet():",
            "-    return 'old'",
            "+    return 'new'",
            "*** Delete File: pkg/legacy.py",
            "*** End Patch",
        ]
    )
    res = _apply_patch(patch=codex_patch, sandbox_dir=str(tmp_path))
    assert res.get("ok") is True
    assert res.get("applied") is True
    assert res.get("verified") is True
    assert res.get("hunks_applied") == 1
    assert (tmp_path / "pkg" / "helper.py").read_text(
        encoding="utf-8"
    ) == "def helper():\n    return 42\n"
    assert target_mod.read_text(encoding="utf-8") == "def greet():\n    return 'new'\n"
    assert not obsolete.exists()

    # Unified diff update on two files
    unified = "\n".join(
        [
            "--- a/pkg/mod.py",
            "+++ b/pkg/mod.py",
            "@@ -1,2 +1,2 @@",
            " def greet():",
            "-    return 'new'",
            "+    return 'v3'",
            "--- /dev/null",
            "+++ b/pkg/added.py",
            "@@ -0,0 +1,2 @@",
            "+X = 10",
            "+Y = 20",
        ]
    )
    res_u = _apply_patch(patch=unified, sandbox_dir=str(tmp_path))
    assert res_u.get("ok") is True
    assert target_mod.read_text(encoding="utf-8") == "def greet():\n    return 'v3'\n"
    assert (tmp_path / "pkg" / "added.py").read_text(encoding="utf-8") == "X = 10\nY = 20\n"

    # Bad second hunk leaves first valid file completely untouched (zero disk writes)
    bad_patch = "\n".join(
        [
            "*** Begin Patch",
            "*** Update File: pkg/mod.py",
            "@@",
            " def greet():",
            "-    return 'v3'",
            "+    return 'broken'",
            "*** Update File: pkg/helper.py",
            "@@",
            "-NONEXISTENT_LINE",
            "+X",
            "*** End Patch",
        ]
    )
    err_res = _apply_patch(patch=bad_patch, sandbox_dir=str(tmp_path))
    assert err_res.get("applied") is False
    assert "error" in err_res
    assert target_mod.read_text(encoding="utf-8") == "def greet():\n    return 'v3'\n"

    # Simulated write failure mid-commit rolls back earlier files
    from pathlib import Path

    orig_write_bytes = Path.write_bytes
    calls = {"count": 0}

    def _flaky_write(self: Path, data: bytes) -> int:
        calls["count"] += 1
        if self.name == "added.py":
            raise OSError("disk full")
        return orig_write_bytes(self, data)

    monkeypatch.setattr(Path, "write_bytes", _flaky_write)
    rollback_patch = "\n".join(
        [
            "*** Begin Patch",
            "*** Update File: pkg/mod.py",
            "@@",
            " def greet():",
            "-    return 'v3'",
            "+    return 'v4'",
            "*** Update File: pkg/added.py",
            "@@",
            " X = 10",
            "-Y = 20",
            "+Y = 99",
            "*** End Patch",
        ]
    )
    monkeypatch.setattr(Path, "write_bytes", orig_write_bytes)  # test helper baseline
    # Re-patch for flaky write test
    monkeypatch.setattr(Path, "write_bytes", _flaky_write)
    try:
        rb = _apply_patch(patch=rollback_patch, sandbox_dir=str(tmp_path))
    finally:
        monkeypatch.setattr(Path, "write_bytes", orig_write_bytes)
    assert rb.get("rolled_back") is True
    assert rb.get("applied") is False
    assert target_mod.read_text(encoding="utf-8") == "def greet():\n    return 'v3'\n"
    assert (tmp_path / "pkg" / "added.py").read_text(encoding="utf-8") == "X = 10\nY = 20\n"


def test_p0_parallel_dispatch_allows_disjoint_writes_and_serializes_same_file(
    monkeypatch: Any,
) -> None:
    from runtime.core.cerebrum import react_parallel_dispatch as dispatch

    def _executor(*names: str) -> SimpleNamespace:
        avail = set(names)
        return SimpleNamespace(
            registry=SimpleNamespace(
                has=lambda name: name in avail,
                get=lambda _name: SimpleNamespace(affinity=[]),
            )
        )

    def _run_batch(actions: list[str], exec_ns: SimpleNamespace) -> list[dict[str, Any]]:
        gen = dispatch._dispatch_parallel_actions(
            actions,
            stack=SimpleNamespace(),
            executor=exec_ns,
            iteration=1,
            react_task_id="t-parallel-writes",
            agent=None,
            intent=SimpleNamespace(),
            parallel_batch_timeout_s=5.0,
        )
        while True:
            try:
                next(gen)
            except StopIteration as stop:
                return stop.value[1]

    both_active = threading.Barrier(2, timeout=0.6)
    max_concurrent = {"n": 0}
    cur_lock = threading.Lock()
    active_count = {"n": 0}

    def _concurrent_writer(_stack: Any, action: str, **_kwargs: Any) -> tuple[str, None]:
        with cur_lock:
            active_count["n"] += 1
            max_concurrent["n"] = max(max_concurrent["n"], active_count["n"])
        try:
            both_active.wait()
            time.sleep(0.02)
            return f"ok:{action}", None
        finally:
            with cur_lock:
                active_count["n"] -= 1

    monkeypatch.setattr(dispatch, "_execute_action_via_beak", _concurrent_writer)
    results = _run_batch(
        [
            'edit_file({"path":"a.py","old_string":"x","new_string":"y"})',
            'edit_file({"path":"b.py","old_string":"x","new_string":"y"})',
        ],
        _executor("edit_file"),
    )
    assert max_concurrent["n"] == 2
    assert len(results) == 2
    assert all(r["ok"] is True for r in results)

    # Same-file batch MUST stay serial
    order_log: list[str] = []

    def _serial_checker(_stack: Any, action: str, **_kwargs: Any) -> tuple[str, None]:
        with cur_lock:
            assert active_count["n"] == 0, "same-file edits must run serially"
            active_count["n"] += 1
        try:
            time.sleep(0.02)
            order_log.append(action)
            return "ok", None
        finally:
            with cur_lock:
                active_count["n"] -= 1

    monkeypatch.setattr(dispatch, "_execute_action_via_beak", _serial_checker)
    _run_batch(
        [
            'edit_file({"path":"same.py","old_string":"a","new_string":"b"})',
            'edit_file({"path":"same.py","old_string":"b","new_string":"c"})',
        ],
        _executor("edit_file"),
    )
    assert len(order_log) == 2


def test_p1_repo_map_extracts_symbols_respects_empty_and_caches(tmp_path: Any) -> None:
    from runtime.core.cerebrum._repo_map import build_repo_map

    empty_dir = tmp_path / "empty"
    empty_dir.mkdir()
    assert build_repo_map(empty_dir) == ""

    single = tmp_path / "single"
    single.mkdir()
    (single / "only.py").write_text("def one():\n    return 1\n", encoding="utf-8")
    assert build_repo_map(single) == ""

    repo = tmp_path / "repo"
    (repo / "src").mkdir(parents=True)
    (repo / "web").mkdir(parents=True)
    (repo / "node_modules" / "dep").mkdir(parents=True)
    (repo / "node_modules" / "dep" / "ignored.ts").write_text(
        "export function Ignored() {}", encoding="utf-8"
    )
    (repo / "src" / "auth.py").write_text(
        "class AuthService:\n    pass\n\ndef verify_token():\n    return True\n\ndef _private():\n    pass\n",
        encoding="utf-8",
    )
    (repo / "web" / "client.ts").write_text(
        "export interface SessionInfo { id: string }\nexport async function fetchUser() {}\n",
        encoding="utf-8",
    )

    rendered = build_repo_map(repo, max_chars=400)
    assert "<repo-map>" in rendered and "</repo-map>" in rendered
    assert "AuthService" in rendered and "verify_token" in rendered
    assert "_private" not in rendered
    assert "fetchUser" in rendered and "SessionInfo" in rendered
    assert "Ignored" not in rendered
    assert len(rendered) <= 450

    cached = build_repo_map(repo, max_chars=400)
    assert cached == rendered


def test_p1_superseded_read_eviction_and_code_iteration_checkpoint() -> None:
    from runtime.core.cerebrum._react_execution_phase6g import _auto_extend_iteration_limit
    from runtime.core.cerebrum._react_micro_compaction import (
        evict_superseded_file_reads,
        micro_compact_messages,
    )
    from runtime.core.cerebrum.react_loop_state import _LoopState
    from runtime.core.cerebrum.react_types import ReActStep

    big_file = "line\n" * 120
    # Native tool_use/tool_result superseded by later apply_patch on foo.py
    native_msgs = [
        {"role": "system", "content": "sys"},
        {
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "r1",
                    "name": "read_file",
                    "input": {"path": "pkg/foo.py"},
                }
            ],
        },
        {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "r1", "content": big_file}],
        },
        {
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "p1",
                    "name": "apply_patch",
                    "input": {
                        "patch": "*** Begin Patch\n*** Update File: pkg/foo.py\n@@\n-a\n+b\n*** End Patch"
                    },
                }
            ],
        },
        {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "p1", "content": "ok"}],
        },
        {"role": "assistant", "content": "next step"},
        {"role": "user", "content": "continue"},
        {"role": "assistant", "content": "done"},
        {"role": "user", "content": "tail"},
    ]
    evicted, saved = evict_superseded_file_reads(native_msgs, protect_tail=4)
    assert saved > 300
    assert "Superseded read of pkg/foo.py — newer edit" in evicted[2]["content"][0]["content"]

    # Text-ReAct superseded read folded too
    text_msgs = [
        {"role": "system", "content": "sys"},
        {"role": "assistant", "content": 'Action: read_file({"path": "pkg/bar.py"})'},
        {"role": "user", "content": f"Observation: {big_file}"},
        {
            "role": "assistant",
            "content": 'Action: edit_file({"path": "pkg/bar.py", "old_string": "a", "new_string": "b"})',
        },
        {"role": "user", "content": "Observation: ok"},
        {"role": "assistant", "content": "step3"},
        {"role": "user", "content": "tail1"},
        {"role": "assistant", "content": "tail2"},
        {"role": "user", "content": "tail3"},
    ]
    compacted_txt, saved_txt = micro_compact_messages(text_msgs, protect_tail=4)
    assert saved_txt > 300
    assert "Superseded read of pkg/bar.py — newer edit" in compacted_txt[2]["content"]

    # Code mode allows up to 4 auto extensions and injects <refactor-checkpoint>
    state = _LoopState()
    state.mode.is_code_mode = True
    state.iteration.iteration_base_limit = 30
    state.iteration.iteration_limit = 30
    state.iteration.progress_summary = "updated 3 files cleanly"
    state.convo.working_set = {"pkg/a.py": {}, "pkg/b.py": {}}
    state.convo.steps = [
        ReActStep(iteration=1, action='read_file({"path":"a.py"})', observation="ok"),
        ReActStep(iteration=2, action='edit_file({"path":"a.py"})', observation="ok"),
        ReActStep(iteration=3, action='exec_shell({"command":"pytest"})', observation="1 passed"),
    ]
    cur = 30
    for expected in (45, 60, 75, 90):
        cur = _auto_extend_iteration_limit(state, cur)
        assert cur == expected
    # 5th attempt hits cap=4 -> stays 90
    assert _auto_extend_iteration_limit(state, cur) == 90
    assert "<refactor-checkpoint>" in state.convo.messages[-1].content
    assert "pkg/a.py, pkg/b.py" in state.convo.messages[-1].content


def test_p2_gemini_and_openai_prompt_caching(monkeypatch: Any) -> None:
    from runtime.platform.models.llm import Message, ModelRequest
    from runtime.sensing.model_router.gemini_router import GeminiModelRouter
    from runtime.sensing.model_router.openai_router import OpenAIModelRouter

    class _FakeResp:
        status_code = 200

        def json(self) -> dict[str, Any]:
            return {
                "candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}],
                "usageMetadata": {
                    "promptTokenCount": 1000,
                    "candidatesTokenCount": 100,
                    "cachedContentTokenCount": 800,
                },
            }

    class _FakeStreamResp:
        status_code = 200

        def __enter__(self):
            return self

        def __exit__(self, *_a: Any) -> None:
            return None

        def iter_lines(self):
            chunk = json.dumps(
                {
                    "candidates": [
                        {"content": {"parts": [{"text": "hi"}]}, "finishReason": "STOP"}
                    ],
                    "usageMetadata": {
                        "promptTokenCount": 1000,
                        "candidatesTokenCount": 50,
                        "cachedContentTokenCount": 800,
                    },
                }
            )
            yield f"data: {chunk}"

    fake_client = SimpleNamespace(
        post=lambda *_a, **_k: _FakeResp(),
        stream=lambda *_a, **_k: _FakeStreamResp(),
    )
    gem = GeminiModelRouter(
        api_key="test-key",
        pricing_per_1k={"gemini-3.5-flash": (0.001, 0.002)},
        client=fake_client,
    )
    assert gem.capabilities.supports_prompt_cache is True

    resp = gem.call(
        ModelRequest(model="gemini-3.5-flash", messages=[Message(role="user", content="hi")])
    )
    assert resp.cache_read_tokens == 800
    # billable input = (1000 - 800) + 0.25 * 800 = 400 -> 0.4 * 0.001 + 0.1 * 0.002 = 0.0006
    assert abs(resp.cost.usd - 0.0006) < 1e-9

    stream_events = list(
        gem.call_stream(
            ModelRequest(model="gemini-3.5-flash", messages=[Message(role="user", content="hi")])
        )
    )
    done_ev = [e for e in stream_events if e.type == "done"][-1]
    assert done_ev.final is not None
    assert done_ev.final.cache_read_tokens == 800

    # OpenAIModelRouter prompt_cache_key gating
    monkeypatch.setattr(
        "runtime.sensing.model_router.openai_router._read_custom_models", lambda: {}
    )
    req = ModelRequest(
        model="gpt-5",
        messages=[
            Message(role="system", content="long stable system prompt"),
            Message(role="user", content="hi"),
        ],
    )
    oai = OpenAIModelRouter(api_key="k", base_url="https://api.openai.com/v1")
    assert "prompt_cache_key" in oai._build_payload(req, "gpt-5")

    azure = OpenAIModelRouter(api_key="k", base_url="https://myres.openai.azure.com/openai/v1")
    assert "prompt_cache_key" in azure._build_payload(req, "gpt-5")

    opt_in = OpenAIModelRouter(
        api_key="k",
        base_url="https://proxy.example.com/v1",
        custom_model_entry={"supports_prompt_cache_key": True},
    )
    assert "prompt_cache_key" in opt_in._build_payload(req, "gpt-5")

    generic_proxy = OpenAIModelRouter(api_key="k", base_url="https://proxy.example.com/v1")
    assert "prompt_cache_key" not in generic_proxy._build_payload(req, "gpt-5")


def test_gap_windows_mxc_resolves_venv_trampoline_and_pythonpath(
    monkeypatch: Any,
    tmp_path: Any,
) -> None:
    import sys
    from pathlib import Path

    from runtime.safety.sandboxing.sandbox import SandboxPolicy
    from runtime.safety.sandboxing.windows_mxc import WindowsMXCBackend, _resolve_mxc_python

    venv_dir = tmp_path / "fake_venv"
    scripts_dir = venv_dir / "Scripts"
    site_pkg = venv_dir / "Lib" / "site-packages"
    scripts_dir.mkdir(parents=True)
    site_pkg.mkdir(parents=True)
    (venv_dir / "pyvenv.cfg").write_text("home = C:\\Python312\n", encoding="utf-8")
    trampoline = scripts_dir / "python.exe"
    trampoline.write_text("stub", encoding="utf-8")

    fake_base = tmp_path / "base_py"
    fake_base.mkdir()
    base_py = fake_base / "python.exe"
    base_py.write_text("stub", encoding="utf-8")
    monkeypatch.setattr(sys, "base_prefix", str(fake_base))

    rewritten, detected_root = _resolve_mxc_python([str(trampoline), "-c", "print(1)"])
    assert Path(rewritten[0]).resolve() == base_py.resolve()
    assert rewritten[1:] == ["-c", "print(1)"]
    assert detected_root is not None and detected_root.resolve() == venv_dir.resolve()

    ws = tmp_path / "ws"
    ws.mkdir()
    fake_codex = tmp_path / "codex.exe"
    fake_codex.write_text("stub", encoding="utf-8")
    monkeypatch.setattr(
        "runtime.safety.sandboxing.windows_mxc.mxc_executable", lambda: str(fake_codex)
    )
    monkeypatch.setattr(
        "runtime.platform.process.paths.app_paths",
        lambda: SimpleNamespace(data_dir=tmp_path / "appdata"),
    )

    policy = SandboxPolicy(mode="workspace-write", workspace=ws, allow_network=False)
    wrapped, launch_env, _cwd = WindowsMXCBackend().transform(
        [str(trampoline), "-u", "-c", "print(1)"],
        {"PATH": ""},
        ws,
        policy,
    )
    assert wrapped[-4:] == [str(base_py.resolve()), "-u", "-c", "print(1)"]
    assert str(site_pkg) in launch_env.get("PYTHONPATH", "")


def test_gap_code_mode_prompt_diet_and_native_dedup() -> None:
    from runtime.core.cerebrum.react_native import trim_text_protocol_for_native
    from runtime.core.cerebrum.react_prompt_assembly import _assemble_prompt_and_messages
    from runtime.core.cerebrum.react_types import REACT_SYSTEM_PROMPT_BASE
    from runtime.platform.models import ParsedIntent
    from runtime.platform.models.llm import ModelResponse, ModelRouter

    trimmed = trim_text_protocol_for_native(REACT_SYSTEM_PROMPT_BASE)
    assert "## 协议" not in trimmed
    assert "## 多工具并发" not in trimmed
    assert "## 工具选择" in trimmed
    assert "收到工具结果后若还要继续调用工具" in trimmed

    class _DummyRouter(ModelRouter):
        def call(self, req):
            return ModelResponse(text="Final Answer: ok")

    reg = _make_full_code_registry()
    stack = SimpleNamespace(
        executor=SimpleNamespace(registry=reg),
        planner=SimpleNamespace(router=_DummyRouter()),
        memory=None,
        journal=None,
        metadata={},
    )
    intent = ParsedIntent(
        raw="在当前目录修改 pricing.py 并运行 pytest",
        intent_type="task",
        normalized_goal="在当前目录修改 pricing.py 并运行 pytest",
        user_context={"mode": "code"},
    )
    asm = _assemble_prompt_and_messages(
        intent=intent,
        agent=None,
        stack=stack,
        executor=stack.executor,
        approval_provider=None,
        resume_task_id=None,
        planning_mode=False,
        tools_active=True,
        native_mode=True,
        no_tool_turn=False,
        strict_explicit_reads=False,
        camouflage_suffix="",
        max_iterations=30,
        max_tokens_budget=0,
        max_usd_budget=0.0,
    )
    sys_text = asm.messages[0].content
    assert "可用工具 (skill):" not in sys_text
    assert "可用工具已通过原生 tools schema 绑定" in sys_text
    assert "<agent-auto-delegation-guidance>" not in sys_text
    assert "## 子 agent" not in sys_text
    assert "## 跨会话记忆" not in sys_text
    assert asm.file_inspection_tools_visible is True
    assert asm.todo_protocol_visible is True


def test_gap_swe_code_eval_deterministic_suite_passes() -> None:
    from runtime.evals.swe_code_eval import run_deterministic_suite

    results = run_deterministic_suite()
    assert len(results) == 10
    assert all(r.passed for r in results), [r for r in results if not r.passed]


def test_gap_mxc_unwraps_pytest_ruff_uv_run_and_pure_code_steers_apply_patch(
    monkeypatch: Any,
    tmp_path: Any,
) -> None:
    import sys
    from pathlib import Path

    from runtime.core.cerebrum._react_prompt_assembly_sections import (
        _trim_base_prompt_for_pure_code,
    )
    from runtime.core.cerebrum.react_types import REACT_SYSTEM_PROMPT_BASE
    from runtime.safety.sandboxing.windows_mxc import _resolve_mxc_python

    fake_base = tmp_path / "base_py"
    fake_base.mkdir()
    base_py = fake_base / "python.exe"
    base_py.write_text("stub", encoding="utf-8")
    monkeypatch.setattr(sys, "base_prefix", str(fake_base))

    rw_pytest, _ = _resolve_mxc_python(["pytest", "tests/test_a.py"])
    assert Path(rw_pytest[0]).resolve() == base_py.resolve()
    assert rw_pytest[1:] == ["-m", "pytest", "tests/test_a.py"]

    rw_uv, _ = _resolve_mxc_python(["uv", "run", "--quiet", "pytest", "-q"])
    assert Path(rw_uv[0]).resolve() == base_py.resolve()
    assert rw_uv[1:] == ["-m", "pytest", "-q"]

    rw_ruff, _ = _resolve_mxc_python(["ruff", "check", "."])
    assert Path(rw_ruff[0]).resolve() == base_py.resolve()
    assert rw_ruff[1:] == ["-m", "ruff", "check", "."]

    steered = _trim_base_prompt_for_pure_code(REACT_SYSTEM_PROMPT_BASE)
    assert "apply_patch" in steered
    assert "propose_patch" not in steered
