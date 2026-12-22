"""Regression tests for Codex refresh cooldown, HTML storage shim, and AGY auto-fallback."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.codex_backend.readiness import inspect_codex_readiness
from runtime.execution.codex_backend.refresh_health import (
    REFRESH_FAILURE_TTL_S,
    clear_refresh_failure,
    recent_refresh_failure,
    record_refresh_failure,
)
from runtime.execution.engines import EngineId
from runtime.platform.models import ParsedIntent
from runtime.sensing.gateway import realtime_execution
from runtime.sensing.gateway._untrusted_content import (
    SANDBOX_SCRIPTS_CSP,
    SANDBOX_STORAGE_SHIM,
)
from runtime.sensing.gateway.workspaces_router import create_workspaces_router


def test_codex_refresh_failure_cooldown_roundtrip(tmp_path: Path, monkeypatch: Any) -> None:
    scope = SimpleNamespace(tenant_id="local", actor_id="owner")
    clear_refresh_failure(tmp_path, scope)
    record_refresh_failure(tmp_path, scope, now=100.0)
    assert recent_refresh_failure(tmp_path, scope, now=101.0) is True
    assert recent_refresh_failure(tmp_path, scope, now=100.0 + REFRESH_FAILURE_TTL_S) is False

    record_refresh_failure(tmp_path, scope, now=200.0)
    profile = SimpleNamespace(compatible=True, proxy_required=False)
    monkeypatch.setattr(
        "runtime.execution.codex_backend.readiness.resolve_codex_app_server_command",
        lambda: ["codex", "app-server"],
    )
    monkeypatch.setattr(
        "runtime.execution.codex_backend.role_runner.require_codex_backend_enabled",
        lambda: None,
    )
    res = inspect_codex_readiness(
        profile,
        auth_source=lambda: tmp_path,
        tools_available=True,
        refresh_failed=lambda: recent_refresh_failure(tmp_path, scope, now=201.0),
    )
    assert res.available is False
    assert res.reason == "account_refresh_failed"

    clear_refresh_failure(tmp_path, scope)
    assert recent_refresh_failure(tmp_path, scope, now=201.0) is False


def test_workspace_html_storage_shim_only_on_document_loads(tmp_path: Path) -> None:
    app = FastAPI()
    app.include_router(create_workspaces_router(workspace_root=tmp_path))
    client = TestClient(app)

    client.get("/api/workspaces/th-shim")
    raw_html = "<!doctype html><html><head></head><body><script>localStorage.getItem('t')</script></body></html>"
    (tmp_path.resolve() / "th-shim" / "output" / "dash.html").write_text(raw_html, encoding="utf-8")

    iframe_resp = client.get(
        "/api/threads/th-shim/outputs/dash.html",
        headers={"Sec-Fetch-Dest": "iframe"},
    )
    assert iframe_resp.status_code == 200
    assert iframe_resp.headers["content-security-policy"] == SANDBOX_SCRIPTS_CSP
    assert SANDBOX_STORAGE_SHIM in iframe_resp.text
    assert iframe_resp.text.index(SANDBOX_STORAGE_SHIM) < iframe_resp.text.index(
        "localStorage.getItem"
    )

    fetch_resp = client.get(
        "/api/threads/th-shim/outputs/dash.html",
        headers={"Sec-Fetch-Dest": "empty"},
    )
    assert fetch_resp.status_code == 200
    assert fetch_resp.text == raw_html


def test_auto_routing_falls_back_to_antigravity_when_codex_and_native_down(
    monkeypatch: Any,
) -> None:
    from runtime.protocol import Turn, TurnParams

    turn = Turn(
        threadId="thread-agy",
        executionWorkspacePath=".",
        params=TurnParams(threadId="thread-agy", executionEngine="auto"),
    )
    intent = ParsedIntent(
        raw="implement a python helper",
        normalized_goal="implement a python helper",
        intent_type="refactor",
        user_context={"mode": "code"},
    )
    monkeypatch.setattr(
        realtime_execution,
        "codex_readiness_for_turn",
        lambda _rt, _t, _a: SimpleNamespace(available=False, reason="account_refresh_failed"),
    )
    monkeypatch.setattr(
        realtime_execution,
        "native_model_ready",
        lambda _rt, _t: True,
    )
    monkeypatch.setattr(
        "runtime.execution.antigravity_backend.inspect_readiness",
        lambda _scope: {"available": True, "reason": None},
    )
    monkeypatch.setattr(
        "runtime.sensing.gateway.realtime_antigravity_backend.scope_for_turn",
        lambda _turn: None,
    )
    realtime_execution.record_native_quota_exhausted()
    try:
        route = asyncio.run(
            realtime_execution.select_turn_execution(
                SimpleNamespace(_stack=None),
                turn,
                SimpleNamespace(capabilities={}),
                intent,
                project_command=False,
                group_fanout=False,
                topology_id=None,
                codex_partner=False,
                reflection_fast_path=False,
            )
        )
    finally:
        realtime_execution.clear_native_quota_exhausted()
    assert route.engine is EngineId.ANTIGRAVITY
    assert "antigravity_fallback" in route.reason


def test_codex_account_timeout_enters_cooldown_and_returns_200(tmp_path: Path) -> None:
    from runtime.execution.codex_backend.model_profile import CodexModelPreferenceStore
    from runtime.execution.codex_backend.types import RequestTimeoutError
    from runtime.sensing.gateway.config_router import create_config_router

    calls = 0

    class _TimingOutAccounts:
        _state_root = tmp_path

        def start_idle_reaper(self) -> None:
            pass

        async def close_all(self) -> None:
            pass

        async def run_on_runtime_loop(self, _scope: Any, operation: Any) -> Any:
            return operation()

        def read_account(self, _scope: Any) -> Any:
            nonlocal calls
            calls += 1
            raise RequestTimeoutError("App Server request 'initialize' timed out after 10s")

    clear_refresh_failure(tmp_path, None)
    bundle = create_config_router(
        stack=SimpleNamespace(planner=None),
        custom_models_path=tmp_path / "models.json",
        codex_account_service=_TimingOutAccounts(),
        codex_preference_store=CodexModelPreferenceStore(tmp_path / "profile.json"),
    )
    app = FastAPI()
    app.include_router(bundle.router)
    with TestClient(app) as client:
        first = client.get("/api/coder/codex/account")
        second = client.get("/api/coder/codex/account")

    assert first.status_code == 200
    assert first.json()["account"] is None
    assert first.json()["requires_openai_auth"] is True
    assert second.status_code == 200
    assert calls == 1
    clear_refresh_failure(tmp_path, None)


def test_geo_block_failed_precondition_triggers_cooldown_and_echo_auto_fallback(
    monkeypatch: Any,
) -> None:
    from runtime.protocol import Turn, TurnParams

    err = RuntimeError(
        'http_400: {"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'
    )
    assert realtime_execution._is_quota_exhausted_error(err) is True

    turn = Turn(
        threadId="thread-echo-geo",
        executionWorkspacePath=".",
        params=TurnParams(threadId="thread-echo-geo", executionEngine="auto"),
    )
    intent = ParsedIntent(
        raw="写三条隐私保护亮点",
        normalized_goal="写三条隐私保护亮点",
        intent_type="query",
        user_context={"mode": "chat"},
    )
    monkeypatch.setattr(realtime_execution, "native_model_ready", lambda _rt, _t: True)
    monkeypatch.setattr(
        "runtime.execution.antigravity_backend.inspect_readiness",
        lambda _scope: {"available": True, "reason": None},
    )
    monkeypatch.setattr(
        "runtime.sensing.gateway.realtime_antigravity_backend.scope_for_turn",
        lambda _turn: None,
    )
    realtime_execution.record_native_quota_exhausted()
    try:
        route = asyncio.run(
            realtime_execution.select_turn_execution(
                SimpleNamespace(_stack=None),
                turn,
                SimpleNamespace(capabilities={}),
                intent,
                project_command=False,
                group_fanout=False,
                topology_id=None,
                codex_partner=False,
                reflection_fast_path=False,
            )
        )
    finally:
        realtime_execution.clear_native_quota_exhausted()
    assert route.engine is EngineId.ANTIGRAVITY


def _make_non_raising_geo_host(monkeypatch: Any) -> tuple[Any, Any, list[dict[str, Any]]]:
    from contextlib import asynccontextmanager

    from runtime.execution.engines import ExecutionRoute
    from runtime.protocol import Turn, TurnParams
    from runtime.sensing.gateway._realtime_agent_stream_apply import _apply_react_error_event

    turn = Turn(
        threadId="thread-geo-nonraise",
        executionWorkspacePath=".",
        params=TurnParams(
            threadId="thread-geo-nonraise",
            executionEngine="auto",
            model="gemini-3.5-flash-lite",
        ),
    )
    events: list[dict[str, Any]] = []

    class _FakeLog:
        def turn_updated(self, *args: Any, **kwargs: Any) -> None:
            events.append({"event": "turn_updated", **kwargs})

        def item_started(self, *args: Any, **kwargs: Any) -> None:
            events.append({"event": "item_started"})

        def item_completed(self, *args: Any, **kwargs: Any) -> None:
            events.append({"event": "item_completed"})

    class _FakeEmitter:
        async def notify(self, method: Any, payload: dict[str, Any]) -> None:
            events.append({"event": str(method), "payload": payload})

    class _FakeState:
        async def flush(self, *args: Any, **kwargs: Any) -> None:
            return None

    class _FakeRuntime:
        async def _drive_react(
            self, t: Any, log: Any, emitter: Any, *_args: Any, **_kw: Any
        ) -> None:
            await _apply_react_error_event(
                t,
                log,
                emitter,
                _FakeState(),
                {
                    "type": "react_error",
                    "kind": "GeminiRouterError",
                    "message": (
                        'http_400: { "error": { "code": 400, "message": '
                        '"User location is not supported for the API use.", '
                        '"status": "FAILED_PRECONDITION" } }'
                    ),
                },
            )

    class _FakeCtx:
        @asynccontextmanager
        async def activate(self, *_args: Any) -> Any:
            yield

    monkeypatch.setattr(
        "runtime.sensing.gateway.realtime_antigravity_backend.scope_for_turn",
        lambda _turn: None,
    )
    host = realtime_execution._TurnHost(
        runtime=_FakeRuntime(),
        turn=turn,
        log=_FakeLog(),
        emitter=_FakeEmitter(),
        provider=None,
        agent=SimpleNamespace(capabilities={}),
        route=ExecutionRoute(EngineId.ECHO, "react", "default"),
        topology_id=None,
        context=_FakeCtx(),  # type: ignore[arg-type]
    )
    intent = ParsedIntent(
        raw="用 15 字以内说明 Echo OS 隐私优势。",
        normalized_goal="用 15 字以内说明 Echo OS 隐私优势。",
        intent_type="query",
        user_context={"mode": "chat"},
    )
    request = realtime_execution.TurnExecutionRequest(intent, intent.raw, "gemini-3.5-flash-lite")
    return host, request, events


def test_non_raising_geo_error_defers_item_and_hands_off_to_antigravity(
    monkeypatch: Any,
) -> None:
    from runtime.execution.request import (
        ExecutionRequest,
        ExecutionResources,
        ExecutionTask,
        current_execution_request,
        execution_request_scope,
    )
    from runtime.platform.process.scope import ExecutionScope
    from runtime.protocol import ErrorItem, TurnStatus

    host, request, _events = _make_non_raising_geo_host(monkeypatch)
    seen_models: list[str | None] = []
    seen_engines: list[str | None] = []

    monkeypatch.setattr(
        "runtime.execution.antigravity_backend.inspect_readiness",
        lambda _scope: {"available": True, "reason": None},
    )

    async def _fake_drive_agy(_rt: Any, t: Any, *_args: Any, **_kw: Any) -> None:
        seen_models.append(getattr(t.params, "model", None))
        cur = current_execution_request()
        seen_engines.append(cur.task.execution_engine if cur is not None else None)
        t.status = TurnStatus.COMPLETED

    monkeypatch.setattr(
        "runtime.sensing.gateway.realtime_antigravity_backend.drive_antigravity",
        _fake_drive_agy,
    )
    exec_req = ExecutionRequest(
        task=ExecutionTask(
            task_id=host.turn.id,
            thread_id=host.turn.thread_id,
            actor_id=None,
            tenant_id=None,
            goal=request.text,
            execution_engine="echo",
            permissions=ExecutionScope("chat", "chat", (), ()),
            resources=ExecutionResources(token_target=1000, usd_target=1.0, deadline=None),
        ),
        instruction=request.text,
    )
    realtime_execution.clear_native_quota_exhausted()
    try:
        with execution_request_scope(exec_req):
            asyncio.run(
                realtime_execution.NativeExecutionAdapter(host).execute(
                    request,
                    realtime_execution.ExecutionPhase.PRIMARY,
                )
            )
        assert realtime_execution.recent_native_quota_exhausted() is True
    finally:
        realtime_execution.clear_native_quota_exhausted()

    assert seen_models == ["auto"]
    assert seen_engines == ["antigravity"]
    assert host.turn.execution_engine == "antigravity"
    assert host.turn.status is TurnStatus.COMPLETED
    assert not any(isinstance(i, ErrorItem) for i in host.turn.items)


def test_non_raising_geo_error_emits_deferred_error_item_when_agy_unavailable(
    monkeypatch: Any,
) -> None:
    from runtime.protocol import ErrorItem, TurnStatus

    host, request, _events = _make_non_raising_geo_host(monkeypatch)
    monkeypatch.setattr(
        "runtime.execution.antigravity_backend.inspect_readiness",
        lambda _scope: {"available": False, "reason": "not installed"},
    )
    realtime_execution.clear_native_quota_exhausted()
    try:
        asyncio.run(
            realtime_execution.NativeExecutionAdapter(host).execute(
                request,
                realtime_execution.ExecutionPhase.PRIMARY,
            )
        )
    finally:
        realtime_execution.clear_native_quota_exhausted()

    assert host.turn.status is TurnStatus.FAILED
    assert any(isinstance(i, ErrorItem) for i in host.turn.items)


def test_dispatch_router_warns_once_per_unrouted_pair(caplog: Any) -> None:
    import logging

    from runtime.sensing.model_router import Message, ModelRequest
    from runtime.sensing.model_router.dispatch_router import ModelDispatchRouter

    class _Fallback:
        default_model = "gemini-4-carbon"

    router = ModelDispatchRouter(fallback=_Fallback())  # type: ignore[arg-type]
    req = ModelRequest(model="octopus-agent", messages=[Message(role="user", content="hi")])
    with caplog.at_level(logging.DEBUG, logger="runtime.sensing.model_router.dispatch"):
        r1 = router._rewrite_unrouted(req)
        r2 = router._rewrite_unrouted(req)

    assert r1.model == "gemini-4-carbon"
    assert r2.model == "gemini-4-carbon"
    warnings = [rec for rec in caplog.records if rec.levelno == logging.WARNING]
    debugs = [rec for rec in caplog.records if rec.levelno == logging.DEBUG]
    assert len(warnings) == 1
    assert len(debugs) == 1


def test_auto_title_skips_on_cooldown_and_records_geo_block() -> None:
    from runtime.sensing.gateway._thread_state_auto_title import build_auto_title_service

    class _FakeStore:
        pass

    calls = 0

    class _GeoFailingRouter:
        default_model = "gemini-3.5-flash-lite"

        def call(self, _req: Any) -> Any:
            nonlocal calls
            calls += 1
            raise RuntimeError("http_400 FAILED_PRECONDITION User location is not supported")

    service = build_auto_title_service(_FakeStore(), model_router=_GeoFailingRouter())
    assert service is not None
    provider = service._providers["llm"][0]
    thread = {"values": {"messages": [{"type": "human", "content": "测试标题生成"}]}}

    realtime_execution.clear_native_quota_exhausted()
    try:
        assert provider(thread) is None
        assert calls == 1
        assert realtime_execution.recent_native_quota_exhausted() is True
        assert provider(thread) is None
        assert calls == 1
    finally:
        realtime_execution.clear_native_quota_exhausted()
