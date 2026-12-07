"""Phase 0-A regression tests for commercial deployment guardrails."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

pytest.importorskip("fastapi")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from runtime.platform.ui.health_router import create_health_router  # noqa: E402
from runtime.safety.auth import Identity, IdentityStore  # noqa: E402
from runtime.sensing.gateway.agent_trace_router import (  # noqa: E402
    create_agent_trace_router,
)
from runtime.sensing.gateway.media_router import create_media_router  # noqa: E402


@pytest.mark.parametrize("override", ["", "0", "65536", "-1", "8765x", "８７６５"])
def test_serve_rejects_invalid_device_port_before_startup(tmp_path, monkeypatch, capsys, override):
    from runtime.cli_serve import run_serve

    config = tmp_path / "config.yaml"
    config.write_text("name: isolated\nplanner:\n  type: static\n", encoding="utf-8")
    monkeypatch.setenv("ECHO_TENTACLE_WS_PORT", override)
    assert run_serve(config_path=config, host="127.0.0.1", port=8000, color=False) == 2
    assert "ECHO_TENTACLE_WS_PORT" in capsys.readouterr().err


def test_serve_device_port_override_does_not_rewrite_config(tmp_path, monkeypatch):
    import runtime.cli_serve as serve

    config = tmp_path / "config.yaml"
    content = "name: isolated\nplanner:\n  type: static\ntentacle:\n  ws_port: 8765\n"
    config.write_text(content, encoding="utf-8")
    monkeypatch.setenv("ECHO_TENTACLE_WS_PORT", "28765")
    monkeypatch.setattr(serve, "_port_held", lambda *_: False)
    seen = []

    def stop_before_execution(cfg):
        seen.append(cfg.tentacle.ws_port)
        return "test stops before any execution environment is started", {}

    monkeypatch.setattr(serve, "_prepare_execution_security", stop_before_execution)
    assert serve.run_serve(config_path=config, host="127.0.0.1", port=8000, color=False) == 2
    assert seen == [28765]
    assert config.read_text(encoding="utf-8") == content


def _store() -> IdentityStore:
    store = IdentityStore()
    store.add(Identity(actor_id="alice"), api_key_plaintext="sk-alice")
    return store


def test_network_bind_guard_is_fail_closed() -> None:
    from runtime.cli_serve import _insecure_bind_error

    assert _insecure_bind_error(host="0.0.0.0", uds=None, require_auth=False)
    assert _insecure_bind_error(host="example.internal", uds=None, require_auth=False)
    assert _insecure_bind_error(host="127.0.0.1", uds=None, require_auth=False) is None
    assert _insecure_bind_error(host="0.0.0.0", uds=None, require_auth=True) is None
    assert _insecure_bind_error(host="0.0.0.0", uds="/tmp/echo.sock", require_auth=False) is None


@pytest.fixture
def no_server(monkeypatch):
    """Fail instead of serving forever if a refused bind is ever accepted."""

    def refuse(*_args, **_kwargs):
        raise AssertionError("run_serve started a server for a bind it should refuse")

    monkeypatch.setattr("runtime.platform.ui.server_options.run_uvicorn", refuse)


def test_serve_refuses_network_bind_without_auth(tmp_path: Path, capsys, no_server) -> None:
    from runtime.cli import run_serve

    config = tmp_path / "config.yaml"
    config.write_text(
        "name: phase0a\nplanner:\n  type: static\n",
        encoding="utf-8",
    )

    assert (
        run_serve(
            config_path=config,
            host="0.0.0.0",
            port=8000,
            learn_interval_s=0,
            color=False,
        )
        == 2
    )
    assert "security error" in capsys.readouterr().err


def test_serve_refuses_network_bind_with_development_sign_in_by_name(
    tmp_path: Path, capsys, monkeypatch, no_server
) -> None:
    """Development's sign-in by name hands anyone on the network a JWT.

    Outside development the same passwordless config is the self-hosted
    owner account (setup code, then password), which may bind the LAN; see
    tests/test_local_auth_owner_account.py.
    """
    from runtime.cli import run_serve

    monkeypatch.setenv("ECHO_ENV", "development")
    config = tmp_path / "config.yaml"
    config.write_text(
        "name: phase0a\nplanner:\n  type: static\n"
        "local_auth:\n  enabled: true\n  allow_any_username: true\n"
        "  jwt_secret: '0123456789abcdef0123456789ABCDEF!'\n",
        encoding="utf-8",
    )

    assert (
        run_serve(
            config_path=config,
            host="0.0.0.0",
            port=8000,
            learn_interval_s=0,
            color=False,
        )
        == 2
    )
    assert "security error" in capsys.readouterr().err


def test_media_router_requires_auth_when_enabled() -> None:
    app = FastAPI()
    app.include_router(
        create_media_router(identity_store=_store(), require_auth=True),
        prefix="/media",
    )
    client = TestClient(app)

    assert client.post("/media/video/index", json={}).status_code == 401


def test_media_router_fails_closed_without_identity_store() -> None:
    app = FastAPI()
    app.include_router(create_media_router(require_auth=True), prefix="/media")
    assert TestClient(app).post("/media/video/index", json={}).status_code == 401


def test_agent_trace_router_requires_auth_when_enabled(tmp_path: Path) -> None:
    from runtime.memory.diagnostics.trace_store import AgentTraceStore

    app = FastAPI()
    app.include_router(
        create_agent_trace_router(
            store=AgentTraceStore(tmp_path / "trace.sqlite"),
            identity_store=_store(),
            require_auth=True,
        )
    )
    client = TestClient(app)

    assert client.get("/api/agent-trace/stats").status_code == 401


def test_capability_enable_requires_auth_when_enabled() -> None:
    app = FastAPI()
    state = SimpleNamespace(registry=[], journal=None)
    app.include_router(
        create_health_router(
            state=state,
            identity_store=_store(),
            require_auth=True,
        )
    )
    client = TestClient(app)

    assert client.post("/api/capabilities/enable", json={}).status_code == 401
