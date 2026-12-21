"""Tests for host-served LAN Echo Mobile APK distribution router."""

from __future__ import annotations

import hashlib
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway.mobile_distribution_router import create_mobile_distribution_router


def test_mobile_latest_when_no_apk_staged(tmp_path: Path) -> None:
    app = FastAPI()
    app.include_router(create_mobile_distribution_router(apk_dir=tmp_path))
    client = TestClient(app)

    r = client.get("/api/mobile/latest")
    assert r.status_code == 200
    body = r.json()
    assert body["available"] is False
    assert body["url"] == ""
    assert client.get("/api/mobile/download").status_code == 404


def test_release_directory_is_exclusive_even_when_it_is_empty(tmp_path: Path, monkeypatch) -> None:
    from types import SimpleNamespace

    from runtime.sensing.gateway import mobile_distribution_router as mobile

    configured = tmp_path / "configured"
    explicit = tmp_path / "explicit"
    fallback = tmp_path / "mobile-releases"
    for directory in (configured, explicit, fallback):
        directory.mkdir()
    (fallback / "EchoMobile_v9.0.0_vc999_slim_universal.apk").write_bytes(b"unpublished")
    monkeypatch.setattr(mobile, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))
    monkeypatch.setenv("ECHO_MOBILE_APK_DIR", str(configured))
    assert mobile._select_apk() is None
    (configured / "EchoMobile_v1.0.0_vc1_universal.apk").write_bytes(b"published")
    assert mobile._select_apk(explicit) is None
    app = FastAPI()
    app.include_router(create_mobile_distribution_router())
    with TestClient(app) as client:
        assert client.get("/api/mobile/latest").json()["versionCode"] == 1
        assert client.get("/api/mobile/download").content == b"published"
    monkeypatch.delenv("ECHO_MOBILE_APK_DIR")
    assert fallback in mobile._candidate_apk_dirs()


def test_mobile_latest_and_download_picks_highest_version_and_abi(tmp_path: Path) -> None:
    universal_bytes = b"PK\x03\x04-echo-mobile-universal-v120"
    arm64_bytes = b"PK\x03\x04-echo-mobile-arm64-v120"
    (tmp_path / "EchoMobile_v1.2.0_vc19_universal.apk").write_bytes(universal_bytes)
    (tmp_path / "EchoMobile_v1.2.0_vc19_arm64-v8a.apk").write_bytes(arm64_bytes)
    (tmp_path / "OctopusMobile_v1.0.0_vc1_universal.apk").write_bytes(b"legacy-ignored")

    app = FastAPI()
    app.include_router(create_mobile_distribution_router(apk_dir=tmp_path))
    client = TestClient(app)

    latest = client.get("/api/mobile/latest").json()
    assert latest["available"] is True
    assert latest["filename"] == "EchoMobile_v1.2.0_vc19_universal.apk"
    assert latest["versionName"] == "1.2.0"
    assert latest["versionCode"] == 19
    assert latest["abi"] == "universal"
    assert latest["isSlim"] is False
    assert latest["variant"] == "standard"
    assert latest["sizeBytes"] == len(universal_bytes)
    assert latest["sha256"] == hashlib.sha256(universal_bytes).hexdigest()

    arm64_latest = client.get("/api/mobile/latest?abi=arm64-v8a").json()
    assert arm64_latest["filename"] == "EchoMobile_v1.2.0_vc19_arm64-v8a.apk"

    dl = client.get("/api/mobile/download")
    assert dl.status_code == 200
    assert dl.content == universal_bytes
    assert "application/vnd.android.package-archive" in dl.headers["content-type"]

    bad_abi = client.get("/api/mobile/download?abi=mips64")
    assert bad_abi.status_code == 400


def test_mobile_latest_prefers_slim_variant_over_standard_apk(tmp_path: Path) -> None:
    std_bytes = b"PK\x03\x04-standard-universal"
    slim_bytes = b"PK\x03\x04-slim-universal"
    arm64_slim_bytes = b"PK\x03\x04-slim-arm64"
    (tmp_path / "EchoMobile_v1.2.0_vc19_universal.apk").write_bytes(std_bytes)
    (tmp_path / "EchoMobile_v1.2.0_vc19_slim_universal.apk").write_bytes(slim_bytes)
    (tmp_path / "EchoMobile_v1.2.0_vc19_slim_arm64-v8a.apk").write_bytes(arm64_slim_bytes)

    app = FastAPI()
    app.include_router(create_mobile_distribution_router(apk_dir=tmp_path))
    client = TestClient(app)

    latest = client.get("/api/mobile/latest").json()
    assert latest["filename"] == "EchoMobile_v1.2.0_vc19_slim_universal.apk"
    assert latest["isSlim"] is True
    assert latest["variant"] == "slim"

    arm64_latest = client.get("/api/mobile/latest?abi=arm64-v8a").json()
    assert arm64_latest["filename"] == "EchoMobile_v1.2.0_vc19_slim_arm64-v8a.apk"
    assert arm64_latest["isSlim"] is True
