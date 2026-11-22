"""Tests for Echo OS tv-lite profile and on-demand component registry."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.audit import ApplianceAudit
from appliance.profile import (
    OSProfileService,
    create_profile_router,
    resolve_os_profile,
)
from appliance.security import ApplianceAuthenticator
from runtime.safety.auth.identity import encode_jwt_hs256

JWT_SECRET = "test-secret-for-tv-lite-profile-1234567890"


def _make_client(
    tmp_path: Path,
    *,
    profile: str = "tv-lite",
    installer_hook=None,
) -> tuple[TestClient, OSProfileService, ApplianceAuthenticator, ApplianceAudit]:
    service = OSProfileService(
        tmp_path,
        profile=resolve_os_profile(profile),
        installer_hook=installer_hook,
    )
    auth = ApplianceAuthenticator(jwt_secret=JWT_SECRET)
    audit = ApplianceAudit(tmp_path / "audit.jsonl", jwt_secret=JWT_SECRET)
    app = FastAPI()
    app.include_router(create_profile_router(service, authenticator=auth, audit=audit))
    return TestClient(app), service, auth, audit


def _auth_header(_auth: ApplianceAuthenticator) -> dict[str, str]:
    token = encode_jwt_hs256(
        {"sub": "local:admin", "iat": 0, "exp": 9_999_999_999}, secret=JWT_SECRET
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("", "full"),
        ("full", "full"),
        ("tv-lite", "tv-lite"),
        ("TV_LITE", "tv-lite"),
        ("tv", "tv-lite"),
    ],
)
def test_resolve_os_profile(raw: str, expected: str) -> None:
    assert resolve_os_profile(raw) == expected


def test_tv_lite_defaults_to_tv_shell_and_uninstalled_components(tmp_path: Path) -> None:
    client, _service, _auth, _audit = _make_client(tmp_path, profile="tv-lite")
    resp = client.get("/api/appliance/profile")
    assert resp.status_code == 200
    body = resp.json()
    assert body["profile"] == "tv-lite"
    assert body["defaultShellMode"] == "tv"
    by_id = {item["id"]: item for item in body["components"]}
    assert set(by_id) == {
        "desktop-env",
        "computer-session",
        "knowledge-pack",
        "media-codecs",
        "ai-engine",
    }
    assert all(
        item["status"] == "not_installed" and not item["installed"] for item in by_id.values()
    )


def test_full_profile_defaults_to_desktop_shell_and_installed_components(tmp_path: Path) -> None:
    client, _service, _auth, _audit = _make_client(tmp_path, profile="full")
    resp = client.get("/api/appliance/profile")
    assert resp.status_code == 200
    body = resp.json()
    assert body["profile"] == "full"
    assert body["defaultShellMode"] == "desktop"
    assert all(item["installed"] for item in body["components"])


def test_component_install_and_uninstall_require_auth_and_persist(tmp_path: Path) -> None:
    installed_hooks: list[str] = []
    client, _service, auth, audit = _make_client(
        tmp_path,
        profile="tv-lite",
        installer_hook=lambda spec: installed_hooks.append(spec.id),
    )

    # Unauthenticated mutation must be rejected.
    assert client.post("/api/appliance/components/desktop-env/install").status_code == 401
    assert client.delete("/api/appliance/components/desktop-env").status_code == 401

    headers = _auth_header(auth)
    install_resp = client.post("/api/appliance/components/desktop-env/install", headers=headers)
    assert install_resp.status_code == 200
    assert install_resp.json()["component"]["installed"] is True
    assert installed_hooks == ["desktop-env"]

    # State persists across restarts.
    reloaded = OSProfileService(tmp_path, profile="tv-lite")
    assert reloaded.is_installed("desktop-env") is True
    assert reloaded.is_installed("computer-session") is False

    # Uninstall preserves user data.
    remove_resp = client.delete("/api/appliance/components/desktop-env", headers=headers)
    assert remove_resp.status_code == 200
    assert remove_resp.json()["userDataPreserved"] is True
    assert remove_resp.json()["component"]["installed"] is False

    entries = audit.recent(limit=10)
    actions = [entry["payload"]["action"] for entry in entries]
    assert "component.install" in actions
    assert "component.uninstall" in actions


def test_unknown_component_returns_404_and_hook_failure_records_error(tmp_path: Path) -> None:
    def _boom(_spec) -> None:
        raise RuntimeError("network unreachable")

    client, _service, auth, _audit = _make_client(
        tmp_path,
        profile="tv-lite",
        installer_hook=_boom,
    )
    headers = _auth_header(auth)
    assert (
        client.post("/api/appliance/components/does-not-exist/install", headers=headers).status_code
        == 404
    )
    assert (
        client.delete("/api/appliance/components/does-not-exist", headers=headers).status_code
        == 404
    )

    fail_resp = client.post("/api/appliance/components/computer-session/install", headers=headers)
    assert fail_resp.status_code == 500
    profile_resp = client.get("/api/appliance/profile").json()
    comp = next(c for c in profile_resp["components"] if c["id"] == "computer-session")
    assert comp["status"] == "error"
    assert "network unreachable" in comp["error"]
