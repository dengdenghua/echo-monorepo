"""Official upstream version checks, local semver detection, and update prompts for engines."""

from __future__ import annotations

import json
from dataclasses import replace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.engine_packages import lock, store, versions
from runtime.execution.engine_packages import status as status_module
from runtime.execution.engine_packages.installer import EngineInstaller
from runtime.execution.engine_packages.status import engine_status
from runtime.execution.engine_packages.updates import (
    CACHE_FILE,
    CHECK_TTL_SECONDS,
    ERROR_RETRY_SECONDS,
    EngineUpdateCache,
    detect_npm_local_version,
    is_newer_version,
    parse_semver,
    update_cache,
)
from runtime.sensing.gateway.engine_packages_router import create_engine_packages_router


def test_parse_semver_and_is_newer_version():
    assert parse_semver("v1.2.3") == (1, 2, 3, 1, "")
    assert parse_semver("1.2.3-beta.1") == (1, 2, 3, 0, "beta.1")
    assert is_newer_version("1.2.10", "1.2.2") is True
    assert is_newer_version("v0.163.0", "0.162.0") is True
    assert is_newer_version("1.0.0", "1.0.0-rc.1") is True
    assert is_newer_version("0.2.2-rc.10", "0.2.2-rc.5") is True
    assert is_newer_version("0.2.2-rc.5", "0.2.2-rc.10") is False
    assert is_newer_version("1.0.0", "1.0.0") is False
    assert is_newer_version("0.161.0", "0.162.0") is False
    assert is_newer_version("bad", "1.0.0") is False
    assert is_newer_version(None, "1.0.0") is False


def test_detect_npm_local_version_for_cmd_and_js_entrypoints(tmp_path):
    npm_root = tmp_path / "npm"
    cmd_bin = npm_root / "codebuddy.cmd"
    cmd_bin.parent.mkdir(parents=True)
    cmd_bin.write_text("@echo off\r\n", encoding="utf-8")

    cb_dir = npm_root / "node_modules/@tencent-ai/codebuddy-code"
    (cb_dir / "bin").mkdir(parents=True)
    cb_entry = cb_dir / "bin/codebuddy"
    cb_entry.write_text("#!/usr/bin/env node\n", encoding="utf-8")
    (cb_dir / "package.json").write_text(
        json.dumps({"name": "@tencent-ai/codebuddy-code", "version": "2.181.0"}),
        encoding="utf-8",
    )
    assert detect_npm_local_version("codebuddy", str(cmd_bin)) == "2.181.0"
    assert detect_npm_local_version("codebuddy", str(cb_entry)) == "2.181.0"
    assert detect_npm_local_version("codex", str(cmd_bin)) is None


def test_update_cache_check_now_persistence_staleness_and_fault_isolation(tmp_path):
    cache = EngineUpdateCache()
    root = tmp_path / "engines"
    assert cache.is_stale(root) is True

    calls: list[str] = []

    def fetcher(engine_id: str) -> dict[str, str]:
        calls.append(engine_id)
        if engine_id == "antigravity":
            raise RuntimeError("upstream timeout with secret-url")
        return {
            "codex": {"version": "0.165.0"},
            "opencode": {"version": "1.19.0"},
            "codebuddy": {"version": "2.182.0"},
            "dsh": {"version": "0.2.2-rc.5"},
        }.get(engine_id, {"version": "1.0.0"})

    snap = cache.check_now(root, force=True, fetcher=fetcher, resolver=lambda _eid: None)
    assert (root / CACHE_FILE).is_file()
    assert snap["engines"]["codex"]["latest_version"] == "0.165.0"
    assert snap["engines"]["codex"]["error"] is None
    assert snap["engines"]["antigravity"]["error"] == "check_failed"
    assert snap["engines"]["antigravity"]["latest_version"] is None

    # Second check within ERROR_RETRY_SECONDS with force=False stays cached cleanly.
    now = snap["checked_at"]
    assert cache.is_stale(root, now=now + 30) is False
    # After ERROR_RETRY_SECONDS with an errored engine, staleness flips back to True.
    assert cache.is_stale(root, now=now + ERROR_RETRY_SECONDS + 1) is True

    # Seed clean entry for antigravity and verify TTL expiration.
    cache.record_latest(root, "antigravity", "1.5.16")
    fresh = cache.snapshot(root)
    assert cache.is_stale(root, now=fresh["checked_at"] + 60) is False
    assert cache.is_stale(root, now=fresh["checked_at"] + CHECK_TTL_SECONDS + 1) is True


def test_engine_status_update_detection_and_router_endpoints(tmp_path, monkeypatch):
    root = tmp_path / "engines"
    monkeypatch.setenv("ECHO_ENGINES_DIR", str(root))
    monkeypatch.delenv("ECHO_ENGINES_STRICT", raising=False)
    monkeypatch.delenv("ECHO_CODEBUDDY_BIN", raising=False)

    # Set up a store-installed Codex at 0.162.0 and a system-installed CodeBuddy CLI at 2.181.0.
    spec = replace(lock.ENGINES["codex"], version="0.162.0")
    monkeypatch.setitem(lock.ENGINES, "codex", spec)
    release_dir = tmp_path / "codex-release"
    release_dir.mkdir()
    entry_rel = lock.ENGINES["codex"].platforms[lock.platform_key()].entrypoint
    entry_path = release_dir / entry_rel
    entry_path.parent.mkdir(parents=True, exist_ok=True)
    entry_path.write_bytes(b"binary")
    (release_dir / store.MANIFEST_NAME).write_text(
        json.dumps(
            {
                "schema": store.MANIFEST_SCHEMA,
                "engine": "codex",
                "version": "0.162.0",
                "platform": lock.platform_key(),
                "entrypoint": entry_rel,
                "files": {entry_rel: {"size": 6}},
            }
        ),
        encoding="utf-8",
    )
    versions.publish(root, "codex", release_dir)

    npm_dir = tmp_path / "npm"
    codebuddy_cmd = npm_dir / "codebuddy.cmd"
    codebuddy_cmd.parent.mkdir(parents=True, exist_ok=True)
    codebuddy_cmd.write_text("@echo off\r\n", encoding="utf-8")
    codebuddy_pkg = npm_dir / "node_modules/@tencent-ai/codebuddy-code"
    (codebuddy_pkg / "bin").mkdir(parents=True, exist_ok=True)
    (codebuddy_pkg / "bin/codebuddy").write_text("#!/usr/bin/env node\n", encoding="utf-8")
    (codebuddy_pkg / "package.json").write_text(
        json.dumps({"name": "@tencent-ai/codebuddy-code", "version": "2.181.0"}),
        encoding="utf-8",
    )
    monkeypatch.setattr(
        "runtime.execution.codebuddy_backend.executable", lambda: str(codebuddy_cmd)
    )

    # Avoid probing host binaries for other engines in unit test.
    monkeypatch.setattr(
        status_module, "_resolved", lambda eid: str(codebuddy_cmd) if eid == "codebuddy" else None
    )

    installer = EngineInstaller(root=lambda: root)

    # Without cached upstream data, system CodeBuddy keeps installed_version=None and update_available=False.
    before = engine_status("codebuddy", installer)
    assert before["source"] == "system"
    assert before["installed_version"] is None
    assert before["detected_version"] == "2.181.0"
    assert before["update_available"] is False

    # Run check_now with newer upstream versions.
    update_cache().check_now(
        root,
        force=True,
        fetcher=lambda eid: {
            "codex": {"version": "0.166.0"},
            "opencode": {"version": "1.20.0"},
            "codebuddy": {"version": "2.185.0"},
            "antigravity": {"version": "1.5.15"},
        }.get(eid, {"version": "1.0.0"}),
        resolver=lambda eid: str(codebuddy_cmd) if eid == "codebuddy" else None,
    )

    after_codex = engine_status("codex", installer)
    assert after_codex["installed_version"] == "0.162.0"
    assert after_codex["detected_version"] == "0.162.0"
    assert after_codex["latest_version"] == "0.166.0"
    assert after_codex["update_available"] is True

    after_codebuddy = engine_status("codebuddy", installer)
    assert after_codebuddy["installed_version"] is None
    assert after_codebuddy["detected_version"] == "2.181.0"
    assert after_codebuddy["latest_version"] == "2.185.0"
    assert after_codebuddy["update_available"] is True

    # While installing or pending_activation, update_available must stay False.
    with versions.task_lease("codex", root):
        rel2 = tmp_path / "codex-release-2"
        rel2.mkdir()
        (rel2 / entry_rel).parent.mkdir(parents=True, exist_ok=True)
        (rel2 / entry_rel).write_bytes(b"binary2")
        (rel2 / store.MANIFEST_NAME).write_text(
            json.dumps(
                {
                    "schema": store.MANIFEST_SCHEMA,
                    "engine": "codex",
                    "version": "0.166.0",
                    "platform": lock.platform_key(),
                    "entrypoint": entry_rel,
                    "files": {entry_rel: {"size": 7}},
                }
            ),
            encoding="utf-8",
        )
        versions.publish(root, "codex", rel2)
        pending = engine_status("codex", installer)
        assert pending["state"] == "pending_activation"
        assert pending["update_available"] is False

    # FastAPI router: GET /api/engines & POST /api/engines/check-updates
    monkeypatch.setattr(
        "runtime.execution.engine_packages.releases.latest",
        lambda eid, **_kw: {
            "codex": {"version": "0.166.0"},
            "opencode": {"version": "1.20.0"},
            "codebuddy": {"version": "2.185.0"},
            "antigravity": {"version": "1.5.15"},
        }.get(eid, {"version": "1.0.0"}),
    )
    app = FastAPI()
    app.include_router(create_engine_packages_router(installer=installer, auto_check_updates=False))
    client = TestClient(app)
    listed = client.get("/api/engines")
    assert listed.status_code == 200
    body = listed.json()
    assert body["checking_updates"] is False
    assert isinstance(body["updates_checked_at"], float)

    checked = client.post("/api/engines/check-updates", json={"force": True})
    assert checked.status_code == 200
    engines_by_id = {item["id"]: item for item in checked.json()["engines"]}
    assert engines_by_id["codebuddy"]["latest_version"] == "2.185.0"
    assert engines_by_id["codebuddy"]["update_available"] is True
    assert engines_by_id["codex"]["detected_version"] == "0.166.0"
    assert engines_by_id["codex"]["update_available"] is False


def test_managed_acp_engines_catalog_status_and_custom_acp_bridge(tmp_path, monkeypatch):
    from runtime.execution import acp_custom_backend
    from runtime.execution.engine_packages import releases, updates
    from runtime.execution.engine_packages.acp_catalog import (
        MANAGED_ACP_SPECS,
        build_managed_acp_custom_engine,
    )

    root = tmp_path / "engines"
    data_dir = tmp_path / "data"
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    monkeypatch.setenv("ECHO_ENGINES_DIR", str(root))
    monkeypatch.setenv("ECHO_DATA_DIR", str(data_dir))
    monkeypatch.delenv("ECHO_ENGINES_STRICT", raising=False)

    expected_ids = {
        "claude-code",
        "qwen-code",
        "kimi-code",
        "pi",
        "zcode",
        "hermes",
        "minimax-code",
        "opencode-v2",
    }
    assert set(MANAGED_ACP_SPECS) == expected_ids
    assert MANAGED_ACP_SPECS["pi"].version == "0.0.36"
    assert MANAGED_ACP_SPECS["hermes"].version == "1.0.2"
    assert MANAGED_ACP_SPECS["minimax-code"].version == "0.8.8"
    assert MANAGED_ACP_SPECS["minimax-code"].package == "@minimax-ai/code"
    assert MANAGED_ACP_SPECS["opencode-v2"].version == "2.5.1"
    for eid, spec in MANAGED_ACP_SPECS.items():
        assert eid in lock.ENGINES
        assert store.EXECUTABLE_ENV[eid] == spec.env_var
        if spec.delivery == "npm":
            assert releases.PACKAGES[eid] == spec.package
            assert updates._NPM_PACKAGES[eid] == spec.package
        else:
            assert eid not in releases.PACKAGES
            assert eid not in updates._NPM_PACKAGES
            assert set(lock.ENGINES[eid].platforms) == {
                "win32-x64",
                "darwin-arm64",
                "darwin-x64",
                "linux-x64",
                "linux-arm64",
            }

    # Simulate an installed managed ACP release in the store (e.g., qwen-code).
    spec = MANAGED_ACP_SPECS["qwen-code"]
    rel_dir = tmp_path / "qwen-rel"
    entry_rel = f"node_modules/{spec.package}/{spec.entrypoints[0]}"
    entry_path = rel_dir / entry_rel
    entry_path.parent.mkdir(parents=True, exist_ok=True)
    entry_path.write_text("// qwen acp entry\n", encoding="utf-8")
    (rel_dir / store.MANIFEST_NAME).write_text(
        json.dumps(
            {
                "schema": store.MANIFEST_SCHEMA,
                "engine": "qwen-code",
                "version": spec.version,
                "platform": lock.platform_key(),
                "entrypoint": entry_rel,
                "files": {entry_rel: {"size": entry_path.stat().st_size}},
            }
        ),
        encoding="utf-8",
    )
    versions.publish(root, "qwen-code", rel_dir)

    installer = EngineInstaller(root=lambda: root)
    st = engine_status("qwen-code", installer)
    assert st["supported"] is True
    assert st["state"] == "ready"
    assert st["source"] == "installed"

    bridged = build_managed_acp_custom_engine("qwen-code")
    assert bridged is not None
    assert bridged.id == "qwen-code"
    assert bridged.args[-1] == "--acp"
    assert "qwen-code" in acp_custom_backend.model_catalog()


def test_opencode_v2_release_discovery_and_sqlite_oauth_detection(tmp_path, monkeypatch):
    import os
    import sqlite3

    from runtime.execution.engine_packages import acp_account, releases

    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    if "LOCALAPPDATA" in os.environ:
        monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "localappdata"))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    # Mock GitHub release API for opencode-v2
    asset_name = releases._OPENCODE_V2_ASSETS[lock.platform_key()]
    fake_digest = "sha256:" + ("a" * 64)
    fake_url = f"https://github.com/anomalyco/opencode/releases/download/v2.6.0/{asset_name}"

    class _Resp:
        content = b"{}"

        def raise_for_status(self):
            return None

        def json(self):
            return [
                {
                    "tag_name": "v2.6.0-beta.1",
                    "prerelease": True,
                    "draft": False,
                    "assets": [],
                },
                {
                    "tag_name": "v2.6.0",
                    "prerelease": False,
                    "draft": False,
                    "assets": [
                        {
                            "name": asset_name,
                            "browser_download_url": fake_url,
                            "digest": fake_digest,
                            "size": 123456,
                        }
                    ],
                },
            ]

    class _Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url, **kwargs):
            return _Resp()

    monkeypatch.setattr(releases.httpx, "Client", _Client)
    meta = releases.latest("opencode-v2")
    assert meta["version"] == "2.6.0"
    assert meta["integrity"] == fake_digest
    spec = releases.native_spec("opencode-v2", meta)
    assert spec.version == "2.6.0"
    assert spec.artifact().upstream == fake_url

    # SQLite opencode.db detection: empty table => False, credential row => True
    db_path = tmp_path / ".local" / "share" / "opencode" / "opencode.db"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("CREATE TABLE credential (id TEXT PRIMARY KEY)")
        conn.commit()
    finally:
        conn.close()

    assert acp_account.detect_auth_state("opencode-v2")["authenticated"] is False

    conn = sqlite3.connect(db_path)
    try:
        conn.execute("INSERT INTO credential (id) VALUES ('google-ai-plan')")
        conn.commit()
    finally:
        conn.close()

    auth_state = acp_account.detect_auth_state("opencode-v2")
    assert auth_state["authenticated"] is True
    assert auth_state["method"] == "oauth"

    fake_bin = tmp_path / ("opencode.exe" if os.name == "nt" else "opencode")
    fake_bin.write_text("", encoding="utf-8")
    monkeypatch.setenv("ECHO_OPENCODE_V2_BIN", str(fake_bin))
    cmd = acp_account._build_login_powershell_command("opencode-v2")
    assert "auth" in cmd and "login" in cmd


def test_minimax_code_managed_acp_auth_and_login(tmp_path, monkeypatch):
    from runtime.execution.engine_packages import acp_account

    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.delenv("MINIMAX_API_KEY", raising=False)

    assert acp_account.detect_auth_state("minimax-code")["authenticated"] is False

    monkeypatch.setenv("MINIMAX_API_KEY", "sk-minimax-123456")
    env_state = acp_account.detect_auth_state("minimax-code")
    assert env_state["authenticated"] is True
    assert env_state["method"] == "env"
    monkeypatch.delenv("MINIMAX_API_KEY", raising=False)

    minimax_dir = tmp_path / ".minimax"
    minimax_dir.mkdir(parents=True, exist_ok=True)
    (minimax_dir / "config.yaml").write_text("defaultModel: MiniMax-M2\n", encoding="utf-8")
    oauth_state = acp_account.detect_auth_state("minimax-code")
    assert oauth_state["authenticated"] is True
    assert oauth_state["method"] == "oauth"

    fake_cli = tmp_path / "cli.js"
    fake_cli.write_text("// stub mcode cli\n", encoding="utf-8")
    monkeypatch.setenv("ECHO_MINIMAX_CODE_BIN", str(fake_cli))
    cmd = acp_account._build_login_powershell_command("minimax-code")
    assert "login" in cmd and str(fake_cli.name) in cmd
