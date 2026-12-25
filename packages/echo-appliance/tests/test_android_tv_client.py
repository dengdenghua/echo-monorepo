"""Tests for thin Android TV client pairing bridge and router endpoints."""

from __future__ import annotations

from pathlib import Path

import pytest
from appliance.security import ApplianceAuthenticator
from appliance.tv_os.android_tv_client import (
    ANDROID_TV_CLIENT_SCHEMA,
    AndroidTVClientBridge,
)
from appliance.tv_os.router import create_tv_os_router
from appliance.tv_os.service import TVOSService
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.safety.auth.identity import encode_jwt_hs256

_JWT_SECRET = "test-android-tv-" * 4


def test_pairing_code_single_use_vendor_hints_and_persistence(tmp_path: Path) -> None:
    bridge = AndroidTVClientBridge(tmp_path / "android_tv.json")
    issued = bridge.create_pairing_code(
        host_url="http://192.168.1.50:13000",
        space_id="space_home",
        profile_id="elder",
        actor="alice",
    )
    assert issued["schema"] == ANDROID_TV_CLIENT_SCHEMA
    assert len(issued["code"]) == 6
    assert issued["safe_policy"]["no_root_required"] is True
    assert issued["safe_policy"]["no_system_uninstall"] is True
    assert issued["safe_policy"]["revert_to_stock_supported"] is True
    assert issued["pair_uri"].startswith("echo-tv://pair?code=")

    reg = bridge.register_client(
        code=issued["code"],
        device_name="客厅小米电视",
        model="MiTV-S65",
        vendor="xiaomi",
        android_version="12",
    )
    client = reg["client"]
    assert client["vendor"] == "xiaomi"
    assert "PatchWall" in client["vendor_hint"]
    assert client["profile_id"] == "elder"
    assert reg["bootstrap"]["endpoints"]["living_room_showcase_url"].endswith("/living-room")

    # Single-use code must reject reuse.
    with pytest.raises(ValueError):
        bridge.register_client(code=issued["code"], device_name="重复接入")

    # Persistence across restart.
    reloaded = AndroidTVClientBridge(tmp_path / "android_tv.json")
    assert len(reloaded.list_clients()) == 1
    assert reloaded.get_client_bootstrap(client["client_id"]) is not None
    assert reloaded.revoke_client(client["client_id"]) is True
    assert reloaded.list_clients() == []


def test_android_tv_client_router_endpoints(tmp_path: Path) -> None:
    svc = TVOSService(tmp_path)
    app = FastAPI()
    app.include_router(
        create_tv_os_router(service=svc, authenticator=ApplianceAuthenticator(_JWT_SECRET))
    )
    client = TestClient(app)
    token = encode_jwt_hs256({"sub": "alice", "exp": 9_999_999_999, "iat": 0}, secret=_JWT_SECRET)
    headers = {"Authorization": f"Bearer {token}"}

    issued = client.post(
        "/api/appliance/tv-os/clients/pair-code",
        headers=headers,
        json={"host_url": "http://192.168.1.50:13000", "space_id": "space_home"},
    )
    assert issued.status_code == 200
    code = issued.json()["code"]

    # Register works without JWT using the one-time 6-digit pairing code.
    reg = client.post(
        "/api/appliance/tv-os/clients/register",
        json={"code": code, "device_name": "卧室 TCL 电视", "vendor": "tcl"},
    )
    assert reg.status_code == 200
    cid = reg.json()["client"]["client_id"]

    assert client.get("/api/appliance/tv-os/clients", headers=headers).json()["count"] == 1
    boot = client.get(f"/api/appliance/tv-os/clients/{cid}/bootstrap", headers=headers)
    assert boot.status_code == 200
    assert boot.json()["vendor"] == "tcl"
    assert client.delete(f"/api/appliance/tv-os/clients/{cid}", headers=headers).status_code == 200
