"""Tests for cross-platform echo.package.v1 and echo.app.v1 <-> mini-app conversions."""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform.echo_package import (
    SCHEMA_PACKAGE,
    SCHEMA_PERSONAL_APP,
    mobile_manifest_to_personal_app,
    normalize_to_package,
    personal_app_to_mobile_manifest,
    personal_app_to_package,
    validate_safe_entry,
)
from runtime.platform.runtime_policy import deployments
from runtime.sensing.gateway.deployments_router import create_deployments_router


def test_personal_app_roundtrip_with_mobile_mini_app() -> None:
    web_app = {
        "schema": SCHEMA_PERSONAL_APP,
        "id": "focus-timer",
        "name": "Focus Timer",
        "description": "Synced focus session tracker",
        "version": "1.2.0",
        "entry": "index.html",
        "permissions": ["app.storage", "task.request"],
    }

    pkg = personal_app_to_package(
        web_app,
        entry_url="/api/deployments/dep-1/index.html",
        icon={"icon": "kanban", "tone": "violet"},
    )
    assert pkg["schema"] == SCHEMA_PACKAGE
    assert pkg["source_schema"] == SCHEMA_PERSONAL_APP
    assert pkg["platforms"] == ["desktop", "web", "tv", "mobile"]
    assert pkg["icon"] == {"icon": "kanban", "tone": "violet"}

    mobile = personal_app_to_mobile_manifest(web_app)
    assert mobile["type"] == "mini-app"
    assert mobile["page"] == "index.html"
    assert mobile["allow_device"] == ["storage"]
    assert mobile["allow_tools"] == ["task.request"]
    assert mobile["allow_pay"] is False

    roundtrip = mobile_manifest_to_personal_app(mobile)
    assert roundtrip == web_app

    re_pkg = normalize_to_package(mobile)
    assert re_pkg["schema"] == SCHEMA_PACKAGE
    assert re_pkg["kind"] == "mini-app"
    assert re_pkg["id"] == "focus-timer"


def test_mobile_manifest_clamping_vs_strict_mode() -> None:
    privileged_mobile = {
        "id": "pay-app",
        "name": "Pay App",
        "version": "0.2.0",
        "type": "mini-app",
        "description": "Mobile capabilities",
        "page": "pages/main.html",
        "permissions": ["app.storage", "custom.perm"],
        "allow_hosts": ["api.example.com"],
        "allow_tools": ["task.request", "sms.send"],
        "allow_device": ["storage", "camera"],
        "allow_pay": True,
    }

    with pytest.raises(ValueError):
        mobile_manifest_to_personal_app(privileged_mobile, strict=True)

    clamped = mobile_manifest_to_personal_app(privileged_mobile, strict=False)
    assert clamped["schema"] == SCHEMA_PERSONAL_APP
    assert clamped["entry"] == "index.html"
    assert clamped["permissions"] == ["app.storage", "task.request"]


@pytest.mark.parametrize(
    "bad_entry",
    [
        "../secret.html",
        "/etc/passwd",
        "javascript:alert(1)",
        "C:\\temp\\index.html",
        "foo/../bar.html",
    ],
)
def test_rejects_unsafe_entry_paths(bad_entry: str) -> None:
    with pytest.raises(ValueError):
        validate_safe_entry(bad_entry)


def test_rejects_invalid_slug_version_or_non_miniapp() -> None:
    with pytest.raises(ValueError):
        mobile_manifest_to_personal_app(
            {"id": "x", "name": "Dex Tool", "version": "1.0.0", "type": "dex"}
        )
    with pytest.raises(ValueError):
        personal_app_to_mobile_manifest(
            {
                "schema": SCHEMA_PERSONAL_APP,
                "id": "BadSlug!",
                "name": "Bad",
                "version": "1.0.0",
                "entry": "index.html",
            }
        )
    with pytest.raises(ValueError):
        personal_app_to_package(
            {
                "schema": SCHEMA_PERSONAL_APP,
                "id": "good-id",
                "name": "Bad Version",
                "version": "v1",
                "entry": "index.html",
            }
        )


def test_deployments_router_exports_personal_app_package(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    src = tmp_path / "app-src"
    src.mkdir()
    (src / "index.html").write_text("<h1>Hello</h1>", encoding="utf-8")

    entries = [
        {
            "id": "dep-app",
            "label": "Focus Timer",
            "url": "/api/deployments/dep-app/index.html",
            "created_at": 100.0,
            "app": {
                "schema": SCHEMA_PERSONAL_APP,
                "id": "focus-timer",
                "name": "Focus Timer",
                "description": "Synced focus session tracker",
                "version": "1.0.0",
                "entry": "index.html",
                "permissions": ["app.storage"],
            },
        },
        {
            "id": "dep-site",
            "label": "Static Site",
            "url": "/api/deployments/dep-site/index.html",
            "created_at": 90.0,
        },
    ]

    monkeypatch.setattr(deployments, "load_manifest", lambda root=None: {"deployments": entries})

    api = FastAPI()
    api.include_router(create_deployments_router(require_auth=False))
    client = TestClient(api)

    resp = client.get("/api/personal-apps/dep-app/package")
    assert resp.status_code == 200
    body = resp.json()
    assert body["schema"] == SCHEMA_PACKAGE
    assert body["package"]["id"] == "focus-timer"
    assert body["package"]["entry_url"] == "/api/deployments/dep-app/index.html"
    assert body["mobile_manifest"]["type"] == "mini-app"
    assert body["mobile_manifest"]["allow_device"] == ["storage"]

    assert client.get("/api/personal-apps/dep-site/package").status_code == 404
    assert client.get("/api/personal-apps/missing/package").status_code == 404
