"""Tests for monorepo extensions_root resolution and catalog discovery."""

from __future__ import annotations

from pathlib import Path

from runtime.platform.assets import asset_registry
from runtime.platform.capabilities.capability_registry import REPO_ROOT, CapabilityRegistry
from runtime.platform.connectors.connector_registry import ConnectorRegistry
from runtime.platform.plugins import _cloud_catalog_support as ccs
from runtime.platform.plugins.cloud_expert_store import LOCAL_MIRROR
from runtime.platform.process.paths import extensions_root


def test_extensions_root_resolves_monorepo_catalog_trees() -> None:
    root = extensions_root()
    assert (root / "extensions" / "workbuddy-connectors").is_dir()
    assert (root / "extensions" / "codex-plugins").is_dir()
    assert root == ccs.REPO
    assert root == REPO_ROOT
    assert asset_registry.CONNECTOR_MANIFEST.is_file()
    assert Path(asset_registry.BUILTIN_SKILLS).is_dir()
    if (root / "extensions" / "workbuddy-experts").is_dir():
        assert (root / "extensions" / "workbuddy-experts" / "storefront" / "data").is_dir()
        assert ccs.LOCAL_MIRROR_DIR.is_dir()
        assert LOCAL_MIRROR.is_file()


def test_connector_and_capability_registries_discover_connectors(tmp_path: Path) -> None:
    connectors = ConnectorRegistry(
        skills_root=tmp_path / "skills",
        state_file=tmp_path / "connectors-state.json",
    ).list()
    assert len(connectors) >= 100

    capabilities = CapabilityRegistry(
        connector_registry=ConnectorRegistry(
            skills_root=tmp_path / "skills",
            state_file=tmp_path / "connectors-state.json",
        ),
        codex_cache=tmp_path / "codex-cache",
        capability_state_file=tmp_path / "cap-state.json",
        skills_root=tmp_path / "skills",
    ).list()
    assert any(item.get("source") == "connector" for item in capabilities)
    assert any(item.get("source") == "codex_plugin" for item in capabilities)
