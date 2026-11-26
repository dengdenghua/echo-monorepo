"""Tests for unified ASGI lifespan registration and zero legacy FastAPI hooks."""

from __future__ import annotations

import ast
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient

from runtime.platform.ui.lifespan import (
    app_lifespan,
    get_lifespan_registry,
    register_shutdown,
    register_startup,
)


def test_lifespan_runs_fifo_startup_and_lifo_reverse_shutdown() -> None:
    events: list[str] = []
    app = FastAPI(lifespan=app_lifespan)

    def sync_start_1() -> None:
        events.append("start-1")

    async def async_start_2() -> None:
        events.append("start-2")

    def sync_stop_1() -> None:
        events.append("stop-1")

    async def async_stop_2() -> None:
        events.append("stop-2")

    register_startup(app, sync_start_1)
    register_startup(app, async_start_2)
    register_shutdown(app, sync_stop_1)
    register_shutdown(app, async_stop_2)

    with TestClient(app):
        assert events == ["start-1", "start-2"]

    assert events == ["start-1", "start-2", "stop-2", "stop-1"]


def test_lifespan_isolates_shutdown_errors() -> None:
    events: list[str] = []
    app = FastAPI(lifespan=app_lifespan)

    def stop_first() -> None:
        events.append("stop-first")

    async def stop_boom() -> None:
        events.append("stop-boom")
        raise RuntimeError("boom during shutdown")

    def stop_last() -> None:
        events.append("stop-last")

    register_shutdown(app, stop_first)
    register_shutdown(app, stop_boom)
    register_shutdown(app, stop_last)

    with TestClient(app):
        pass

    assert events == ["stop-last", "stop-boom", "stop-first"]


@pytest.mark.asyncio
async def test_lifespan_startup_failure_propagates() -> None:
    app = FastAPI(lifespan=app_lifespan)
    events: list[str] = []

    def fail_start() -> None:
        raise RuntimeError("startup exploded")

    def should_not_stop() -> None:
        events.append("stopped")

    register_startup(app, fail_start)
    register_shutdown(app, should_not_stop)

    with pytest.raises(RuntimeError, match="startup exploded"):
        async with app_lifespan(app):
            pass

    assert events == []


def test_register_adopts_bare_fastapi_and_existing_lifespan() -> None:
    events: list[str] = []

    @asynccontextmanager
    async def existing_lifespan(_app: FastAPI):
        events.append("existing-enter")
        yield {"from_existing": True}
        events.append("existing-exit")

    app = FastAPI(lifespan=existing_lifespan)
    register_startup(app, lambda: events.append("hook-start"))
    register_shutdown(app, lambda: events.append("hook-stop"))

    with TestClient(app):
        assert events == ["existing-enter", "hook-start"]

    assert events == ["existing-enter", "hook-start", "hook-stop", "existing-exit"]


def test_register_composes_apirouter_lifespan_when_included() -> None:
    events: list[str] = []
    router = APIRouter()
    register_startup(router, lambda: events.append("router-start"))
    register_shutdown(router, lambda: events.append("router-stop"))

    app = FastAPI(lifespan=app_lifespan)
    register_startup(app, lambda: events.append("app-start"))
    register_shutdown(app, lambda: events.append("app-stop"))
    app.include_router(router)

    with TestClient(app):
        assert events == ["app-start", "router-start"]

    assert events == ["app-start", "router-start", "router-stop", "app-stop"]


def test_register_tolerates_lightweight_mock_target() -> None:
    mock_app = SimpleNamespace(state=SimpleNamespace())
    started = lambda: None  # noqa: E731
    stopped = lambda: None  # noqa: E731

    register_startup(mock_app, started)
    register_shutdown(mock_app, stopped)

    reg = get_lifespan_registry(mock_app)
    assert reg.startup_hooks == [started]
    assert reg.shutdown_hooks == [stopped]


def test_no_legacy_fastapi_event_hooks_remain() -> None:
    repo_root = Path(__file__).resolve().parents[1]
    monorepo_root = repo_root.parents[1]
    scan_roots = [
        repo_root / "runtime",
        monorepo_root / "packages" / "echo-appliance" / "appliance",
    ]
    violations: list[str] = []
    for root in scan_roots:
        for path in sorted(root.rglob("*.py")):
            if "__pycache__" in path.parts:
                continue
            tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
            for node in ast.walk(tree):
                if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
                    continue
                if node.func.attr == "add_event_handler":
                    violations.append(f"{path}:{node.lineno}:add_event_handler")
                elif node.func.attr == "on_event" and not (
                    isinstance(node.func.value, ast.Name) and node.func.value.id == "self"
                ):
                    violations.append(f"{path}:{node.lineno}:on_event")

    assert violations == []
