"""Tests for remote HTTPS access configuration, tunnel detection, and live join sync."""

from __future__ import annotations

import json
import types
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

import runtime.sensing.gateway.remote_access_store as store_mod
from runtime.safety.auth import Identity, IdentityStore
from runtime.sensing.gateway.remote_access_router import create_remote_access_router
from runtime.sensing.gateway.tentacle_join_router import create_tentacle_join_router
from runtime.tentacle.discovery import DeviceDiscovery


def test_remote_access_status_save_clear_and_live_join_sync(tmp_path: Path, monkeypatch) -> None:
    cfg_path = tmp_path / "remote_access.json"
    monkeypatch.setattr(store_mod.shutil, "which", lambda _name: None)

    discovery = DeviceDiscovery()
    changes: list[str] = []

    def _on_change(new_url: str) -> None:
        changes.append(new_url)
        discovery.set_remote_url(new_url)

    app = FastAPI()
    app.include_router(
        create_remote_access_router(
            http_port=8000,
            config_path=cfg_path,
            on_change=_on_change,
        )
    )
    app.include_router(
        create_tentacle_join_router(
            ws_port=8765,
            auth_token="tok-123",
            http_port=8000,
            remote_access_path=cfg_path,
        )
    )
    client = TestClient(app)

    initial = client.get("/api/remote-access/status").json()
    assert initial["provider"] == "none"
    assert initial["remote_url"] == ""
    assert initial["ios_web_push_ready"] is False
    assert initial["tools"]["tailscale"]["serve_command"].endswith("http://127.0.0.1:8000")

    bad = client.post(
        "/api/remote-access/config",
        json={"provider": "tailscale", "remote_url": "http://insecure.example.com"},
    )
    assert bad.status_code == 400

    saved = client.post(
        "/api/remote-access/config",
        json={"provider": "tailscale", "remote_url": "https://echo-home.tailnet.ts.net/"},
    ).json()
    assert saved["provider"] == "tailscale"
    assert saved["remote_url"] == "https://echo-home.tailnet.ts.net"
    assert saved["source"] == "saved"
    assert saved["ios_companion_url"] == "https://echo-home.tailnet.ts.net/#/assistant-mobile"
    assert saved["ios_web_push_ready"] is True
    assert changes == ["https://echo-home.tailnet.ts.net"]
    assert discovery._remote_url == "https://echo-home.tailnet.ts.net"

    join_info = client.get("/api/tentacle/join-info").json()
    assert join_info["remote_url"] == "https://echo-home.tailnet.ts.net"
    assert join_info["ios_companion_url"] == "https://echo-home.tailnet.ts.net/#/assistant-mobile"
    assert "remote=https%3A%2F%2Fecho-home.tailnet.ts.net" in join_info["connect_string"]

    cleared = client.post(
        "/api/remote-access/config",
        json={"provider": "none", "remote_url": ""},
    ).json()
    assert cleared["remote_url"] == ""
    assert cleared["ios_web_push_ready"] is False
    assert discovery._remote_url == ""


def test_remote_access_requires_operator_auth(tmp_path: Path, monkeypatch) -> None:
    cfg_path = tmp_path / "remote_access.json"
    monkeypatch.setattr(store_mod.shutil, "which", lambda _name: None)

    store = IdentityStore()
    store.add(Identity(actor_id="admin", roles=("admin",)), api_key_plaintext="sk-admin")
    store.add(Identity(actor_id="viewer", roles=("user",)), api_key_plaintext="sk-viewer")

    app = FastAPI()
    app.include_router(
        create_remote_access_router(
            http_port=8000,
            config_path=cfg_path,
            identity_store=store,
            require_auth=True,
        )
    )
    client = TestClient(app)

    assert client.get("/api/remote-access/status").status_code == 401
    assert (
        client.post(
            "/api/remote-access/config",
            headers={"Authorization": "Bearer sk-viewer"},
            json={"provider": "cloudflare", "remote_url": "https://echo.trycloudflare.com"},
        ).status_code
        == 403
    )
    ok = client.get("/api/remote-access/status", headers={"Authorization": "Bearer sk-admin"})
    assert ok.status_code == 200


def test_detect_tunnel_environment_extracts_tailscale_dns(monkeypatch) -> None:
    monkeypatch.setattr(
        store_mod.shutil,
        "which",
        lambda name: f"/usr/bin/{name}" if name in {"tailscale", "cloudflared"} else None,
    )

    def _fake_run(*_args, **_kwargs):
        return types.SimpleNamespace(
            returncode=0,
            stdout=json.dumps({"Self": {"DNSName": "echo-nas.tail1234.ts.net."}}),
        )

    monkeypatch.setattr(store_mod.subprocess, "run", _fake_run)
    tools = store_mod.detect_tunnel_environment(8090)
    assert tools["tailscale"]["installed"] is True
    assert tools["tailscale"]["suggested_url"] == "https://echo-nas.tail1234.ts.net"
    assert tools["tailscale"]["serve_command"] == "tailscale serve --bg http://127.0.0.1:8090"
    assert tools["cloudflared"]["installed"] is True
    assert tools["cloudflared"]["command"] == "cloudflared tunnel --url http://127.0.0.1:8090"
