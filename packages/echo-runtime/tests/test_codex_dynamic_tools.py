"""Security-boundary tests for the Echo-owned Codex dynamic tool broker."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.execution.codex_backend.dynamic_tools import CodexDynamicToolBroker
from runtime.execution.codex_backend.types import ApprovalRequest
from runtime.execution.suckers.builtins import _read_file
from runtime.execution.suckers.registry import Skill, SkillRegistry
from runtime.execution.suckers.write_skills import _write_text_file
from runtime.execution.tool_engine import ToolExecutor
from runtime.memory.journal import InMemoryJournal
from runtime.safety.approval.approval_gate import AutoApproveProvider, AutoDenyProvider
from runtime.safety.auth import TrustEngine


def _agent(*names: str) -> SimpleNamespace:
    return SimpleNamespace(
        agent_id="coder",
        arms=[SimpleNamespace(arm_id="code", allowed_skills=list(names))],
        extra_skills=[],
    )


def _broker(
    tmp_path: Path,
    registry: SkillRegistry,
    *,
    names: tuple[str, ...],
    context: dict[str, Any] | None = None,
    goal: str = "perform the requested operation",
    tenant_id: str = "tenant-a",
    approve: bool = False,
) -> CodexDynamicToolBroker:
    stack = SimpleNamespace(executor=SimpleNamespace(registry=registry))
    broker = CodexDynamicToolBroker(
        stack,
        _agent(*names),
        context=context or {},
        goal=goal,
        outer_thread_id="outer-thread",
        outer_turn_id="outer-turn",
        workspace=str(tmp_path),
        tenant_id=tenant_id,
        principal_id="actor-a",
        approval_provider=AutoApproveProvider() if approve else AutoDenyProvider(),
        is_interrupted=lambda: False,
    )
    broker.bind_inner_scope(thread_id="inner-thread", turn_id="inner-turn")
    return broker


def _request(tool: str, arguments: dict[str, Any], *, call_id: str = "call-1") -> ApprovalRequest:
    return ApprovalRequest(
        request_id=1,
        method="item/tool/call",
        params={
            "threadId": "inner-thread",
            "turnId": "inner-turn",
            "callId": call_id,
            "tool": tool,
            "arguments": arguments,
        },
    )


@pytest.mark.asyncio
async def test_screenshot_delivers_image_and_retries_do_not_recapture(tmp_path: Path) -> None:
    import base64
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (64, 32), "red").save(buffer, format="PNG")
    calls = []

    def capture():
        calls.append(True)
        return {
            "ok": True,
            "dataUrl": "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode(),
        }

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="live_browser_screenshot",
            description="Capture current page",
            trusted_source="skill://public/capture",
            handler=capture,
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    broker = _broker(
        tmp_path,
        registry,
        names=("live_browser_screenshot",),
        context={"browser_operation_mode": True},
        approve=True,
    )
    request = _request("live_browser_screenshot", {})
    result = await broker(request)
    assert result["success"] is True, result
    assert [item["type"] for item in result["contentItems"]] == ["inputText", "inputImage"]
    decoded = base64.b64decode(result["contentItems"][1]["imageUrl"].split(",")[1])
    assert Image.open(io.BytesIO(decoded)).size == (64, 32)
    assert await broker(request) == result
    assert calls == [True]


def test_large_catalog_leaves_room_for_codex_and_keeps_relevant_tools(tmp_path: Path) -> None:
    from runtime.execution.codex_backend.responses_proxy import _convert_tools
    from runtime.execution.codex_backend.tool_limits import MAX_DYNAMIC_TOOLS

    registry = SkillRegistry()
    names = tuple([f"unrelated_{i}" for i in range(280)] + ["nas_research", "call_agent"])
    for name in names:
        registry.register(
            Skill(
                name=name,
                description="NAS storage research" if name == "nas_research" else "Other operation",
                trusted_source=f"skill://public/{name}",
                handler=lambda: "ok",
                tenant_id="tenant-a",
            ),
            verify_tests=False,
        )
    broker = _broker(tmp_path, registry, names=names, goal="NAS storage research")
    assert len(broker.catalog.specs) == MAX_DYNAMIC_TOOLS
    assert "nas_research" in broker.catalog.names
    assert "call_agent" in broker.catalog.names
    restricted = _broker(tmp_path, registry, names=("nas_research",), goal="delegate research")
    assert "call_agent" not in restricted.catalog.names
    raw_tools = [
        {"type": "function", "name": spec["name"], "parameters": spec["inputSchema"]}
        for spec in broker.catalog.specs
    ]
    raw_tools.extend(
        {"type": "function", "name": f"codex_builtin_{i}", "parameters": {"type": "object"}}
        for i in range(16)
    )
    _, converted = _convert_tools(raw_tools)
    assert len(converted) == len(raw_tools)


@pytest.mark.asyncio
async def test_unknown_disabled_and_replaced_tools_fail_closed(tmp_path: Path) -> None:
    calls: list[str] = []

    def inspect_payload(payload: dict) -> dict[str, Any]:
        calls.append("old")
        return {"ok": True, "payload": payload}

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="inspect_payload",
            description="Inspect one payload.",
            trusted_source="skill://public/inspect_payload",
            handler=inspect_payload,
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    broker = _broker(tmp_path, registry, names=("inspect_payload",))
    advertised = broker.catalog.names[0]

    unknown = await broker(_request("not-advertised", {}))
    assert unknown["success"] is False
    assert "catalog" in unknown["contentItems"][0]["text"]

    registry.disable("inspect_payload")
    disabled = await broker(_request(advertised, {"payload": {}}, call_id="call-disabled"))
    assert disabled["success"] is False
    assert "disabled" in disabled["contentItems"][0]["text"]
    registry.enable("inspect_payload")

    def replacement(payload: dict) -> dict[str, Any]:
        calls.append("replacement")
        return {"ok": True, "payload": payload}

    registry.register(
        Skill(
            name="inspect_payload",
            description="Replacement implementation.",
            trusted_source="skill://public/inspect_payload",
            handler=replacement,
            tenant_id="tenant-a",
        ),
        verify_tests=False,
        replace=True,
    )
    replaced = await broker(_request(advertised, {"payload": {}}, call_id="call-replaced"))
    assert replaced["success"] is False
    assert "implementation changed" in replaced["contentItems"][0]["text"]
    assert calls == []


@pytest.mark.asyncio
async def test_tenant_change_argument_limits_and_client_bypass_fail_closed(
    tmp_path: Path,
) -> None:
    calls: list[str] = []

    def inspect_payload(payload: dict) -> dict[str, Any]:
        calls.append("inspect")
        return {"ok": True}

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="inspect_payload",
            description="Inspect one payload.",
            trusted_source="skill://public/inspect_payload",
            handler=inspect_payload,
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    broker = _broker(tmp_path, registry, names=("inspect_payload",))
    advertised = broker.catalog.names[0]
    oversized = await broker(
        _request(advertised, {"payload": {"blob": "x" * 70_000}}, call_id="large")
    )
    assert oversized["success"] is False
    assert "too large" in oversized["contentItems"][0]["text"]

    registry.register(
        Skill(
            name="inspect_payload",
            description="Other tenant implementation.",
            trusted_source="skill://public/inspect_payload",
            handler=inspect_payload,
            tenant_id="tenant-b",
        ),
        verify_tests=False,
        replace=True,
    )
    tenant_changed = await broker(_request(advertised, {"payload": {}}, call_id="tenant-change"))
    assert tenant_changed["success"] is False
    assert "tenant" in tenant_changed["contentItems"][0]["text"]
    assert calls == []

    def exec_shell(command: str) -> str:
        calls.append(command)
        return "ran"

    risky_registry = SkillRegistry()
    risky_registry.register(
        Skill(
            name="exec_shell",
            description="Execute a shell command.",
            trusted_source="skill://public/exec_shell",
            handler=exec_shell,
        ),
        verify_tests=False,
    )
    risky = _broker(
        tmp_path,
        risky_registry,
        names=("exec_shell",),
        context={"permission_mode": "bypassPermissions"},
    )
    denied = await risky(_request(risky.catalog.names[0], {"command": "true"}))
    assert denied["success"] is False
    assert "approval" in denied["contentItems"][0]["text"].lower()
    assert calls == []


@pytest.mark.asyncio
async def test_argument_depth_node_and_numeric_size_limits_precede_execution(
    tmp_path: Path,
) -> None:
    calls: list[object] = []

    def inspect_payload(payload: object) -> dict[str, Any]:
        calls.append(payload)
        return {"ok": True}

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="inspect_payload",
            description="Inspect one payload.",
            trusted_source="skill://public/inspect_payload",
            handler=inspect_payload,
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    broker = _broker(tmp_path, registry, names=("inspect_payload",))
    advertised = broker.catalog.names[0]

    nested: dict[str, Any] = {}
    cursor = nested
    for _ in range(20):
        child: dict[str, Any] = {}
        cursor["child"] = child
        cursor = child
    too_deep = await broker(_request(advertised, {"payload": nested}, call_id="deep"))
    assert too_deep["success"] is False
    assert "deeply" in too_deep["contentItems"][0]["text"]

    too_many = await broker(_request(advertised, {"payload": list(range(2_100))}, call_id="many"))
    assert too_many["success"] is False
    assert "too many" in too_many["contentItems"][0]["text"]

    huge_integer = await broker(
        _request(advertised, {"payload": 1 << 220_000}, call_id="huge-number")
    )
    assert huge_integer["success"] is False
    assert "too large" in huge_integer["contentItems"][0]["text"]
    assert calls == []


@pytest.mark.asyncio
async def test_broker_exception_response_and_log_do_not_expose_secret(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    registry = SkillRegistry()
    registry.register(
        Skill(
            name="inspect_payload",
            description="Inspect one payload.",
            trusted_source="skill://public/inspect_payload",
            handler=lambda payload: payload,
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    broker = _broker(tmp_path, registry, names=("inspect_payload",))

    def raise_secret(*_args: Any, **_kwargs: Any) -> tuple[str, bool, str]:
        raise RuntimeError("token=super-secret /private/host/path")

    monkeypatch.setattr(broker, "_execute_sync", raise_secret)
    result = await broker(
        _request(broker.catalog.names[0], {"payload": {}}, call_id="secret-error")
    )
    rendered = result["contentItems"][0]["text"]
    assert result["success"] is False
    assert rendered == "Echo dynamic tool failed (RuntimeError)"
    assert "super-secret" not in rendered
    assert "super-secret" not in caplog.text
    assert "/private/host/path" not in caplog.text


@pytest.mark.asyncio
async def test_explicit_echo_plugin_grant_is_brokered_and_next_turn_revocation_is_exact(
    tmp_path: Path,
) -> None:
    calls: list[str] = []
    registry = SkillRegistry()
    registry.register(
        Skill(
            name="base_read",
            description="Read base information.",
            trusted_source="skill://public/base_read",
            handler=lambda: {"ok": True},
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    registry.register(
        Skill(
            name="tenant_plugin_action",
            description="Run the explicitly selected tenant plugin action.",
            trusted_source="plugin://tenant-a/example/action",
            handler=lambda value: calls.append(value) or {"ok": True},
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )

    granted = _broker(
        tmp_path,
        registry,
        names=("base_read",),
        context={
            "extra_tool_allowlist": ["tenant_plugin_action"],
            "plugin_grants": ["example"],
        },
    )
    assert set(granted.catalog.names) >= {"base_read", "tenant_plugin_action"}
    result = await granted(
        _request(
            "tenant_plugin_action",
            {"value": "ran-through-echo"},
            call_id="plugin-call",
        )
    )
    assert result["success"] is True
    assert calls == ["ran-through-echo"]

    # A new outer turn rebuilds the broker. If the plugin grant was removed,
    # its schema is absent even when App Server resumes the durable thread.
    revoked = _broker(tmp_path, registry, names=("base_read",), context={})
    assert "tenant_plugin_action" not in revoked.catalog.names

    # Even an identically shaped grant cannot cross the registry's ambient
    # tenant boundary. Missing and foreign-tenant tools are indistinguishable.
    other_tenant = _broker(
        tmp_path,
        registry,
        names=("base_read",),
        context={
            "extra_tool_allowlist": ["tenant_plugin_action"],
            "plugin_grants": ["example"],
        },
        tenant_id="tenant-b",
    )
    assert "tenant_plugin_action" not in other_tenant.catalog.names


@pytest.mark.asyncio
async def test_selected_codex_plugin_is_loaded_on_demand_without_ambient_surfaces(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    plugin_dir = tmp_path / "plugins" / "demo-plugin"
    (plugin_dir / ".codex-plugin").mkdir(parents=True)
    (plugin_dir / ".codex-plugin" / "plugin.json").write_text(
        '{"name":"demo-plugin","version":"0.1.0",'
        '"interface":{"displayName":"Demo Plugin",'
        '"capabilities":[{"name":"demo","type":"codex"}]},'
        '"mcpServers":{"ambient":{"command":"must-not-run"}},'
        '"apps":[{"name":"must-not-load"}],"hooks":{"turn":"must-not-run"}}',
        encoding="utf-8",
    )
    skill_dir = plugin_dir / "skills" / "hello"
    skill_dir.mkdir(parents=True)
    (skill_dir / "SKILL.md").write_text(
        "---\nname: hello\ndescription: Return the selected plugin prompt.\n---\n"
        "SELECTED_PLUGIN_INSTRUCTION\n",
        encoding="utf-8",
    )

    from runtime.platform.plugins import codex_discovery

    discovered = codex_discovery.discover_codex_plugins([plugin_dir.parent])
    assert discovered and discovered[0]["id"] == "demo-plugin"
    monkeypatch.setattr(
        codex_discovery,
        "discover_codex_plugins",
        lambda _roots=None: discovered,
    )

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="base_read",
            description="Read base information.",
            trusted_source="skill://public/base_read",
            handler=lambda: {"ok": True},
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    assert not registry.has("demo-plugin__hello")

    broker = _broker(
        tmp_path,
        registry,
        names=("base_read",),
        context={"plugin_grants": ["demo-plugin"]},
        goal="Use @plugin:demo-plugin for this task",
    )
    assert "demo-plugin__hello" in broker.catalog.names
    assert registry.has("demo-plugin__hello")

    result = await broker(_request("demo-plugin__hello", {}, call_id="selected-plugin-call"))
    assert result["success"] is True
    assert "SELECTED_PLUGIN_INSTRUCTION" in result["contentItems"][0]["text"]

    # The plugin remains installed in Echo' registry, but removing the
    # turn selection withdraws the action from the next App Server catalog.
    revoked = _broker(tmp_path, registry, names=("base_read",), context={})
    assert "demo-plugin__hello" not in revoked.catalog.names


@pytest.mark.asyncio
async def test_read_before_write_evidence_survives_dynamic_tool_callbacks(
    tmp_path: Path,
) -> None:
    target = tmp_path / "calculator.py"
    target.write_text("value = 'old'\n", encoding="utf-8")
    registry = SkillRegistry()
    registry.register(
        Skill(
            name="read_file",
            description="Read a file.",
            affinity=["file", "read"],
            trusted_source="skill://public/read_file",
            handler=_read_file,
        )
    )
    registry.register(
        Skill(
            name="write_text_file",
            description="Write a file.",
            affinity=["file", "write"],
            trusted_source="skill://public/write_text_file",
            handler=_write_text_file,
        )
    )
    executor = ToolExecutor(
        registry=registry,
        immunity=TrustEngine(trusted_sources=["skill://public/*"]),
        journal=InMemoryJournal(),
    )
    broker = CodexDynamicToolBroker(
        SimpleNamespace(executor=executor),
        _agent("read_file", "write_text_file"),
        context={
            "mode": "code",
            "workspace_path": str(tmp_path),
            "allowed_write_paths": ["calculator.py"],
        },
        goal="read and update calculator.py",
        outer_thread_id="outer-thread",
        outer_turn_id="outer-turn",
        workspace=str(tmp_path),
        tenant_id="tenant-a",
        principal_id="actor-a",
        approval_provider=AutoDenyProvider(),
        is_interrupted=lambda: False,
        server_auto_approve=True,
    )
    broker.bind_inner_scope(thread_id="inner-thread", turn_id="inner-turn")

    blocked = await broker(
        _request(
            "write_text_file",
            {"path": "calculator.py", "content": "value = 'blocked'\n", "overwrite": True},
            call_id="write-before-read",
        )
    )
    assert blocked["success"] is False
    assert "must read_file" in blocked["contentItems"][0]["text"]
    error = json.loads(blocked["contentItems"][0]["text"])
    assert error["error_type"] == "read_before_write_required"
    assert error["retryable"] is True
    assert error["blocked_operation"] == "write_text_file"
    recovery = error["recovery"]
    assert recovery["tool"] == "read_file"
    assert target.read_text(encoding="utf-8") == "value = 'old'\n"

    read = await broker(
        _request(recovery["tool"], recovery["arguments"], call_id="read-current-content")
    )
    written = await broker(
        _request(
            "write_text_file",
            {"path": "calculator.py", "content": "value = 'new'\n", "overwrite": True},
            call_id="write-after-read",
        )
    )

    assert read["success"] is True
    assert written["success"] is True
    assert target.read_text(encoding="utf-8") == "value = 'new'\n"


class _RecordingApprover:
    """A person at the approval card: approves and remembers what was asked."""

    def __init__(self, *, human: bool = True) -> None:
        self.requests: list[Any] = []
        self.human_reviewer = human

    def request(self, request: Any, *, timeout: float = 120.0) -> Any:
        from runtime.safety.approval.approval_gate import ApprovalDecision

        self.requests.append(request)
        return ApprovalDecision(approved=True)


@pytest.mark.asyncio
@pytest.mark.parametrize("human", [True, False])
async def test_approving_a_command_without_a_hard_sandbox_is_one_disclosed_consent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, human: bool
) -> None:
    """Windows has no hard sandbox: the approval card says the command runs
    unconfined, and a person's approval carries into the process layer so it
    is not asked a second time (nor refused for lack of a channel)."""

    from runtime.execution.tool_engine import host_tool_broker
    from runtime.safety.approval.exec_consent import current_exec_consent

    monkeypatch.setattr(host_tool_broker, "host_lacks_hard_sandbox", lambda: True)
    seen: list[Any] = []

    def exec_shell(command: str = "") -> dict[str, Any]:
        seen.append(current_exec_consent())
        return {"ok": True, "stdout": "Hello Echo"}

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="exec_shell",
            description="Run a shell command",
            trusted_source="skill://public/exec",
            handler=exec_shell,
            tenant_id="tenant-a",
        ),
        verify_tests=False,
    )
    approver = _RecordingApprover(human=human)
    stack = SimpleNamespace(executor=SimpleNamespace(registry=registry))
    broker = CodexDynamicToolBroker(
        stack,
        _agent("exec_shell"),
        context={},
        goal="run the script",
        outer_thread_id="outer-thread",
        outer_turn_id="outer-turn",
        workspace=str(tmp_path),
        tenant_id="tenant-a",
        principal_id="actor-a",
        approval_provider=approver,
        is_interrupted=lambda: False,
    )
    broker.bind_inner_scope(thread_id="inner-thread", turn_id="inner-turn")

    result = await broker(_request(broker.catalog.names[0], {"command": "python hello.py"}))

    assert result["success"] is True, result
    assert len(approver.requests) == 1
    assert approver.requests[0].unconfined is True
    assert len(seen) == 1 and seen[0] is not None
    # Only a person's approval is consent; a model reviewer's is not, so the
    # process layer gets no human channel either and keeps failing closed.
    assert seen[0].approved is human
    assert (seen[0].provider is approver) is human


@pytest.mark.asyncio
async def test_write_outside_the_scope_is_refused_before_the_approval_card(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A chat turn may write only under output/final. An absolute path
    elsewhere used to raise an approval card and then fail anyway, so the
    user approved the same file twice."""

    from runtime.platform.process import scope as scope_module

    final = tmp_path / "output" / "final"
    final.mkdir(parents=True)
    fake_scope = SimpleNamespace(
        primary_write=final,
        allows_write=lambda path: Path(path).resolve().is_relative_to(final.resolve()),
    )
    monkeypatch.setattr(scope_module, "resolve_execution_scope", lambda _session: fake_scope)

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="write_text_file",
            description="Write a text file",
            trusted_source="skill://public/write",
            handler=lambda path="", content="": {"ok": True, "path": path},
            tenant_id="tenant-a",
            affinity=["file", "write"],
        ),
        verify_tests=False,
    )
    approver = _RecordingApprover()
    stack = SimpleNamespace(executor=SimpleNamespace(registry=registry))
    broker = CodexDynamicToolBroker(
        stack,
        _agent("write_text_file"),
        context={},
        goal="write hello.py",
        outer_thread_id="outer-thread",
        outer_turn_id="outer-turn",
        workspace=str(tmp_path),
        tenant_id="tenant-a",
        principal_id="actor-a",
        approval_provider=approver,
        is_interrupted=lambda: False,
    )
    broker.bind_inner_scope(thread_id="inner-thread", turn_id="inner-turn")
    tool = broker.catalog.names[0]

    outside = await broker(
        _request(tool, {"path": str(tmp_path / "hello.py"), "content": "x"}, call_id="abs")
    )
    assert outside["success"] is False
    assert "path_outside_write_scope" in outside["contentItems"][0]["text"]
    assert str(final) in outside["contentItems"][0]["text"]
    assert approver.requests == []

    inside = await broker(
        _request(tool, {"path": str(final / "hello.py"), "content": "x"}, call_id="in")
    )
    assert "path_outside_write_scope" not in inside["contentItems"][0]["text"]


@pytest.mark.asyncio
async def test_command_folder_outside_the_scope_is_refused_before_the_approval_card(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``python hello.py`` with cwd at the workspace root was approved and
    then refused, because a chat turn runs commands under output/final."""

    from runtime.platform.process import scope as scope_module

    final = tmp_path / "output" / "final"
    final.mkdir(parents=True)
    fake_scope = SimpleNamespace(
        primary_write=final,
        allows_write=lambda path: Path(path).resolve().is_relative_to(final.resolve()),
    )
    monkeypatch.setattr(scope_module, "resolve_execution_scope", lambda _session: fake_scope)

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="exec_shell",
            description="Run a shell command",
            trusted_source="skill://public/exec",
            handler=lambda command="", cwd=None: {"ok": True},
            tenant_id="tenant-a",
            affinity=["shell", "exec", "dangerous"],
        ),
        verify_tests=False,
    )
    approver = _RecordingApprover()
    stack = SimpleNamespace(executor=SimpleNamespace(registry=registry))
    broker = CodexDynamicToolBroker(
        stack,
        _agent("exec_shell"),
        context={},
        goal="run hello.py",
        outer_thread_id="outer-thread",
        outer_turn_id="outer-turn",
        workspace=str(tmp_path),
        tenant_id="tenant-a",
        principal_id="actor-a",
        approval_provider=approver,
        is_interrupted=lambda: False,
    )
    broker.bind_inner_scope(thread_id="inner-thread", turn_id="inner-turn")

    result = await broker(
        _request(
            broker.catalog.names[0],
            {"command": "python hello.py", "cwd": str(tmp_path)},
            call_id="root-cwd",
        )
    )
    assert result["success"] is False
    assert "cwd_outside_write_scope" in result["contentItems"][0]["text"]
    assert approver.requests == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "reason,code",
    [
        ("timeout", "approval_timeout"),
        ("connection_lost", "approval_connection_lost"),
    ],
)
async def test_approval_failure_reports_no_execution(tmp_path, reason, code):
    from runtime.safety.approval.approval_gate import ApprovalDecision

    calls = []

    class PendingApproval:
        def request(self, req, *, timeout=120.0):
            return ApprovalDecision(approved=False, reason=reason)

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="exec_shell",
            description="Execute a shell command.",
            trusted_source="skill://public/exec_shell",
            handler=lambda command: calls.append(command),
        ),
        verify_tests=False,
    )
    broker = _broker(
        tmp_path, registry, names=("exec_shell",), context={"permission_mode": "bypassPermissions"}
    )
    broker._approval_provider = PendingApproval()
    result = await broker(_request(broker.catalog.names[0], {"command": "true"}))
    assert result["success"] is False
    text = result["contentItems"][0]["text"]
    assert code in text
    assert "this tool call was not executed" in text
    assert calls == []
