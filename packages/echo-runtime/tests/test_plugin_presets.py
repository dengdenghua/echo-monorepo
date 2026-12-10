"""Tests for host deployment presets, feature packs, and pro-engineering channel."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.suckers.registry import SkillRegistry
from runtime.platform.plugins.codex_discovery import discover_codex_plugins
from runtime.platform.plugins.codex_exclusions import ECHO_PRO_ENGINEERING_CODEX_PLUGINS
from runtime.platform.plugins.plugin_hub import PluginHub
from runtime.platform.plugins.presets import (
    FEATURE_PACKS,
    HOST_PRESETS,
    apply_feature_pack,
    apply_preset,
    list_presets_payload,
    resolve_default_preset_id,
)
from runtime.sensing.gateway.plugin_hub_router import create_plugin_hub_router
from runtime.sensing.gateway.plugins_router import create_plugins_router

RUNTIME_ROOT = Path(__file__).resolve().parents[1]
BUNDLED = RUNTIME_ROOT / "runtime" / "platform" / "plugins" / "bundled"
MONOREPO_ROOT = RUNTIME_ROOT.parents[1]
CODEX_PLUGINS = MONOREPO_ROOT / "extensions" / "codex-plugins"


def _hub(tmp_path: Path) -> PluginHub:
    data = tmp_path / "data"
    return PluginHub(
        plugin_dir=data / "plugins",
        bundled_plugin_dir=BUNDLED,
        skill_registry=SkillRegistry(),
        activation_root=data / "plugins" / "workbench",
        data_root=data,
    )


def test_presets_and_feature_packs_reference_valid_assets() -> None:
    assert set(HOST_PRESETS) == {"echo_ai_lite", "echo_os_desktop", "echo_os_home_hub"}
    for pack in FEATURE_PACKS.values():
        for pid in pack.runtime_plugins:
            assert (BUNDLED / pid / "plugin.yaml").is_file(), f"missing bundled plugin {pid}"
    for preset in HOST_PRESETS.values():
        for pack_id in (*preset.recommended_packs, *preset.optional_packs):
            assert pack_id in FEATURE_PACKS, f"missing feature pack {pack_id}"

    catalog_path = CODEX_PLUGINS / "pro-engineering-catalog.json"
    assert catalog_path.is_file()
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    catalog_ids = {item["id"] for item in catalog["plugins"]}
    assert catalog_ids == set(ECHO_PRO_ENGINEERING_CODEX_PLUGINS)
    assert set(FEATURE_PACKS["pro_engineering"].codex_plugins) == set(
        ECHO_PRO_ENGINEERING_CODEX_PLUGINS
    )


def test_resolve_default_preset_id(monkeypatch) -> None:
    monkeypatch.delenv("ECHO_HOST_PRESET", raising=False)
    assert resolve_default_preset_id(is_appliance=False, platform_name="win32") == "echo_ai_lite"
    assert resolve_default_preset_id(is_appliance=True, platform_name="win32") == "echo_os_desktop"
    assert resolve_default_preset_id(is_appliance=True, platform_name="linux") == "echo_os_home_hub"

    monkeypatch.setenv("ECHO_HOST_PRESET", "echo_os_home_hub")
    assert (
        resolve_default_preset_id(is_appliance=False, platform_name="win32") == "echo_os_home_hub"
    )


def test_apply_feature_pack_and_preset_against_plugin_hub(tmp_path: Path) -> None:
    hub = _hub(tmp_path)
    hub.migrate_optional_plugins()

    before = list_presets_payload(hub, include_pro_engineering=False)
    pack_ids = {row["id"] for row in before["packs"]}
    assert "pro_engineering" not in pack_ids
    dev_before = next(row for row in before["packs"] if row["id"] == "dev_tools")
    assert dev_before["status"] == "available"

    installed = apply_feature_pack(hub, "dev_tools", action="install")
    assert set(installed["changed"]) == {"github", "project_wiki"}
    assert installed["errors"] == []
    assert installed["pack"]["status"] == "installed"

    uninstalled = apply_feature_pack(hub, "dev_tools", action="uninstall")
    assert set(uninstalled["changed"]) == {"github", "project_wiki"}
    assert uninstalled["pack"]["status"] == "available"

    preset_res = apply_preset(hub, "echo_ai_lite")
    assert preset_res["errors"] == []
    assert "knowledge_storage" in preset_res["changed"]
    assert hub.discover()


def test_plugin_hub_preset_routes_and_codex_channel_filter(tmp_path: Path) -> None:
    hub = _hub(tmp_path)
    hub.migrate_optional_plugins()

    app = FastAPI()
    app.include_router(create_plugin_hub_router(hub))
    app.include_router(create_plugins_router(plugin_roots=[CODEX_PLUGINS]))
    client = TestClient(app)

    res = client.get("/api/plugin-hub/presets")
    assert res.status_code == 200
    body = res.json()
    assert all(p["id"] != "pro_engineering" for p in body["packs"])

    res_pro = client.get("/api/plugin-hub/presets?include_pro_engineering=true")
    assert res_pro.status_code == 200
    assert any(p["id"] == "pro_engineering" for p in res_pro.json()["packs"])

    inst = client.post("/api/plugin-hub/packs/dev_tools/install")
    assert inst.status_code == 200
    assert inst.json()["pack"]["status"] == "installed"

    applied = client.post("/api/plugin-hub/presets/echo_ai_lite/apply")
    assert applied.status_code == 200
    assert "knowledge_storage" in applied.json()["changed"]

    assert client.post("/api/plugin-hub/packs/missing_pack/install").status_code == 404

    if CODEX_PLUGINS.is_dir():
        all_plugins = discover_codex_plugins([CODEX_PLUGINS])
        assert any(p["catalog_channel"] == "pro_engineering" for p in all_plugins)
        assert any(p["catalog_channel"] == "standard" for p in all_plugins)

        std = client.get("/api/plugins?channel=standard")
        pro = client.get("/api/plugins?channel=pro_engineering")
        assert std.status_code == 200 and pro.status_code == 200
        std_ids = {item["id"] for item in std.json()}
        pro_ids = {item["id"] for item in pro.json()}
        assert std_ids.isdisjoint(ECHO_PRO_ENGINEERING_CODEX_PLUGINS)
        assert pro_ids <= ECHO_PRO_ENGINEERING_CODEX_PLUGINS
