"""Verification tests for the Echo AI subtraction campaign."""

from __future__ import annotations

import logging
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

from runtime.adapters.mcp_client.trust import get_trust_store, reset_trust_store_for_tests
from runtime.execution.engine_packages import lock
from runtime.execution.engine_packages.status import engine_status
from runtime.execution.engine_packages.updates import EngineUpdateCache
from runtime.execution.suckers import SkillRegistry
from runtime.platform.config import builder
from runtime.platform.config.schema import MCPServerConfigEntry
from runtime.platform.plugins._cloud_catalog_entries import _WORKBENCH_APPS
from runtime.platform.plugins.optional_plugins import OPTIONAL_PLUGINS

REPO_ROOT = Path(__file__).resolve().parents[1]
MONOREPO_ROOT = (
    REPO_ROOT.parents[1] if (REPO_ROOT.parents[1] / "extensions").is_dir() else REPO_ROOT
)


def test_stock_and_paper_trading_residue_removed() -> None:
    assert not (REPO_ROOT / "runtime/platform/plugins/bundled/paper_trading").exists()
    assert not (REPO_ROOT / "runtime/platform/plugins/bundled/paper_trading_replica").exists()
    assert not (REPO_ROOT / "runtime/platform/securities").exists()
    assert not (REPO_ROOT / "runtime/platform/plugins/bundled_securities.py").exists()
    assert not (REPO_ROOT / "runtime/sensing/gateway/securities_live_router.py").exists()
    assert not (REPO_ROOT / "frontend/src/app/workspace/paper-trading").exists()
    assert not (REPO_ROOT / "extensions/workbench-apps/paper-trading").exists()
    assert not (REPO_ROOT / "frontend/workbenches/paper-trading").exists()
    assert not (REPO_ROOT / "runtime/platform/plugins/bundled/mx2025_viewer").exists()
    assert not (REPO_ROOT / "frontend/src/app/workspace/securities").exists()
    assert not (REPO_ROOT / "extensions/ths-bridge").exists()
    assert not (REPO_ROOT / "extensions/workbench-apps/securities").exists()

    assert "paper_trading_replica" not in OPTIONAL_PLUGINS
    assert "mx2025_viewer" not in OPTIONAL_PLUGINS
    assert all(
        entry.get("plugin") not in {"paper-trading", "securities"}
        and entry.get("runtime_plugin") != "paper_trading"
        for entry in _WORKBENCH_APPS
    )
    # Multimodal creation plugins, community, and whale_eye vision guard remain intact.
    for kept in ("clip_studio", "director_stage", "comfyui_bridge", "echo_media", "whale_eye"):
        assert kept in OPTIONAL_PLUGINS
    assert (REPO_ROOT / "runtime/platform/plugins/bundled/narrative_studio").is_dir()


def test_untrusted_mcp_servers_skipped_at_boot_without_spawning(
    tmp_path: Path, monkeypatch, caplog
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    reset_trust_store_for_tests()
    try:
        from runtime.adapters import mcp_client
        from runtime.adapters.mcp_client import client as client_mod

        spawn_calls: list[str] = []

        def fake_stdio(config, **_kwargs):
            spawn_calls.append(config.name)
            mock_cli = Mock()
            mock_cli.list_tools.return_value = []
            return mock_cli

        monkeypatch.setattr(client_mod, "STDIO_AVAILABLE", True)
        monkeypatch.setattr(mcp_client, "PersistentStdioMCPClient", fake_stdio)

        get_trust_store().approve("trusted_srv", [])
        servers = [
            MCPServerConfigEntry(name="untrusted_srv", command="python"),
            MCPServerConfigEntry(name="trusted_srv", command="python"),
        ]
        with caplog.at_level(logging.INFO, logger="runtime.platform.config.builder"):
            approved, skipped = builder._partition_trusted_mcp_servers(servers)

        assert [s.name for s in approved] == ["trusted_srv"]
        assert skipped == ["untrusted_srv"]
        assert any("untrusted_srv" in r.message for r in caplog.records)

        # Direct call with require_trust=True must also refuse without spawning.
        reg = SkillRegistry()
        assert builder._register_mcp_server(reg, servers[0], require_trust=True) is None
        assert spawn_calls == []
        assert builder._register_mcp_server(reg, servers[1], require_trust=True) is not None
        assert spawn_calls == ["trusted_srv"]
    finally:
        reset_trust_store_for_tests()


def test_primary_engines_and_background_update_filtering(tmp_path: Path, monkeypatch) -> None:
    assert isinstance(lock.PRIMARY_ENGINES, frozenset)
    assert set(lock.PRIMARY_ENGINES) == {"codex", "codebuddy", "antigravity"}

    root = tmp_path / "engines"
    monkeypatch.setenv("ECHO_ENGINES_DIR", str(root))

    codex_status = engine_status("codex")
    dsh_status = engine_status("dsh")
    assert codex_status["tier"] == "primary"
    assert dsh_status["tier"] == "acp_preset"

    cache = EngineUpdateCache()
    fetched: list[str] = []

    def fake_fetch(engine_id: str) -> dict[str, str]:
        fetched.append(engine_id)
        return {"version": "9.9.9"}

    snap = cache.check_now(root, force=False, fetcher=fake_fetch, resolver=lambda _eid: None)
    assert set(fetched) == set(lock.PRIMARY_ENGINES)
    assert "dsh" not in fetched
    assert "qwen-code" not in fetched
    assert snap["engines"]["codex"]["latest_version"] == "9.9.9"

    # When an ACP preset IS installed locally, automatic checks include it.
    qwen_dir = root / "qwen-code" / "releases" / "1.0.0"
    qwen_dir.mkdir(parents=True)
    monkeypatch.setattr(
        "runtime.execution.engine_packages.store.read_installed",
        lambda eid, _root=None: SimpleNamespace(version="1.0.0") if eid == "qwen-code" else None,
    )
    fetched.clear()
    cache.check_now(root, force=True, fetcher=fake_fetch, resolver=lambda _eid: None)
    assert set(fetched) == set(lock.ENGINES)


def test_dead_orphan_modules_deleted_and_baseline_tightened() -> None:
    import runtime.platform as platform_pkg
    from tools.lint import orphan_module_check

    deleted = (
        "runtime/platform/lifecycle/data_migration.py",
        "runtime/platform/lifecycle/demo.py",
        "runtime/platform/plugins/plugin_compat.py",
    )
    for rel in deleted:
        assert not (REPO_ROOT / rel).exists(), f"{rel} should remain deleted"

    for attr in ("data_migration", "demo", "plugin_compat"):
        assert attr not in platform_pkg._LAZY_MODULES

    # Assert against the ACTUAL orphan set, not the baseline file's line
    # count. Counting lines gave a false green for months: the baseline said
    # 2 entries while 37 modules were really stranded, because nothing
    # regenerated it and `orphan_module_check` is not in the CI `--only`
    # list. A ratchet that reads a file nobody maintains is not a gate.
    actual = orphan_module_check._scan()
    baseline = orphan_module_check._load_baseline()

    new_orphans = sorted(actual - baseline)
    stale = sorted(baseline - actual)
    assert not new_orphans, (
        "newly stranded module(s) — wire them up, delete them, or baseline "
        f"them with a comment documenting the dynamic dependency: {new_orphans}"
    )
    assert not stale, (
        "baseline entries that are no longer orphaned — remove the line(s) "
        f"to lock in the win: {stale}"
    )

    # Debt ratchet: the baseline may only shrink. The 35 echo-os migration
    # residue entries (docs/MONOREPO_CONVERGENCE_AUDIT.md §3) were deleted on
    # 2026-12-08, which stranded 3 more modules that had only been reachable
    # from that dead code. The ceiling now covers those 3 pending decisions
    # plus the 3 documented dynamic dependencies. Deleting or wiring one
    # lowers this ceiling.
    assert len(baseline) <= 6, (
        f"orphan baseline grew to {len(baseline)} — the subtraction campaign "
        "must not strand new modules"
    )


def test_stub_router_completely_eliminated() -> None:
    from fastapi.testclient import TestClient

    from runtime.platform.ui.app import create_app

    assert not (REPO_ROOT / "runtime/sensing/gateway/stub_router.py").exists()

    client = TestClient(create_app())
    for removed in (
        "/api/account/profile",
        "/api/account/privacy",
        "/api/account/subscription",
        "/api/account/avatar",
        "/api/swarm/tasks",
        "/api/alerts",
    ):
        assert client.get(removed).status_code == 404

    intel_sub = client.get("/api/intelligence/subscriptions")
    assert intel_sub.status_code == 200
    assert "X-Echo-Stub" not in intel_sub.headers

    for dev_auth in ("/api/auth/me",):
        r = client.get(dev_auth)
        assert r.status_code == 200
        assert "_stub" not in r.json()
        assert "X-Echo-Stub" not in r.headers

    for dev_post in ("/api/auth/refresh", "/api/auth/logout"):
        r = client.post(dev_post)
        assert r.status_code == 200
        assert "_stub" not in r.json()
        assert "X-Echo-Stub" not in r.headers


def test_cut10_and_cut11_dead_deploys_and_island_routers_removed() -> None:
    from fastapi.testclient import TestClient

    from runtime.platform.ui.app import create_app

    for removed_path in (
        "deploy/echo-mx",
        "deploy/quote-hub",
        "frontend/src/app/workspace/computer",
        "runtime/sensing/gateway/dag_debugger_router.py",
        "runtime/sensing/gateway/debug_router.py",
        "runtime/sensing/gateway/android_router.py",
        "runtime/sensing/gateway/verify_router.py",
        "runtime/sensing/model_router/devices",
    ):
        assert not (REPO_ROOT / removed_path).exists(), removed_path

    # Preserved runtime routers & multimodal/community capabilities
    for kept_path in (
        REPO_ROOT / "runtime/sensing/gateway/loop_router.py",
        REPO_ROOT / "runtime/sensing/gateway/journal_router.py",
        REPO_ROOT / "runtime/sensing/gateway/retrieve_router.py",
        REPO_ROOT / "runtime/sensing/gateway/prompts_router.py",
        MONOREPO_ROOT / "extensions/workbench-apps/design",
        MONOREPO_ROOT / "extensions/workbench-apps/community",
        MONOREPO_ROOT / "extensions/workbench-apps/narrative_studio",
        REPO_ROOT / "runtime/platform/plugins/bundled/clip_studio",
        REPO_ROOT / "runtime/platform/plugins/bundled/director_stage",
        REPO_ROOT / "runtime/platform/plugins/bundled/comfyui_bridge",
        REPO_ROOT / "runtime/platform/plugins/bundled/echo_media",
        REPO_ROOT / "runtime/platform/plugins/bundled/whale_eye",
    ):
        assert kept_path.exists(), str(kept_path)

    client = TestClient(create_app())
    assert client.get("/api/dag/active").status_code == 404
    assert client.get("/api/debug/session-info").status_code == 404
    assert client.get("/api/android/devices").status_code == 404
    assert client.post("/api/verify/detect", json={"workspace": "."}).status_code == 404


def test_cut12b_and_cut12c_phase1() -> None:
    from fastapi.testclient import TestClient

    from runtime.platform.ui.app import create_app

    for removed_path in (
        "runtime/sensing/gateway/teach_repeat_router.py",
        "runtime/sensing/gateway/recorder_store.py",
        "runtime/sensing/gateway/evolution_router.py",
        "runtime/sensing/gateway/evolution_ops_router.py",
        "runtime/sensing/gateway/evolution_ops",
        "runtime/platform/ui/reflex_admin_router.py",
        "runtime/core/nerves/reflex/auto_pr.py",
        "runtime/core/nerves/reflex/git_track.py",
        "runtime/core/nerves/reflex/reply_drafter.py",
        "runtime/core/nerves/reflex/suggestions.py",
        "runtime/core/nerves/reflex/test_runner.py",
        "extensions/workbench-apps/self_evolution",
    ):
        assert not (REPO_ROOT / removed_path).exists(), removed_path

    # Cut 12C-1: no binary vendor/ archives left under workbuddy-connectors
    vendor_dirs = list(
        (MONOREPO_ROOT / "extensions/workbuddy-connectors/connectors").glob("*/vendor")
    )
    assert vendor_dirs == []

    # Preserved core runtime, A2A/hotspot, SpinalCord reflex, multimodal creation & community
    for kept_path in (
        REPO_ROOT / "runtime/sensing/gateway/a2a_router.py",
        REPO_ROOT / "runtime/sensing/gateway/hotspot_control.py",
        REPO_ROOT / "runtime/core/nerves/reflex/reflex_router.py",
        MONOREPO_ROOT / "extensions/workbench-apps/design",
        MONOREPO_ROOT / "extensions/workbench-apps/community",
        MONOREPO_ROOT / "extensions/workbench-apps/narrative_studio",
        REPO_ROOT / "runtime/platform/plugins/bundled/clip_studio",
        REPO_ROOT / "runtime/platform/plugins/bundled/director_stage",
        REPO_ROOT / "runtime/platform/plugins/bundled/comfyui_bridge",
        REPO_ROOT / "runtime/platform/plugins/bundled/echo_media",
        REPO_ROOT / "runtime/platform/plugins/bundled/whale_eye",
    ):
        assert kept_path.exists(), str(kept_path)

    client = TestClient(create_app())
    assert client.get("/api/teach-repeat/templates").status_code == 404
    assert client.get("/api/evolution/overview").status_code == 404
    assert client.get("/api/reflex/stats").status_code == 404
    assert client.get("/api/gene-locks").status_code == 404
    # A2A + Hotspot remain active
    assert client.get("/api/a2a/agents").status_code == 200
