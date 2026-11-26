"""Validate that monorepo Dockerfile, compose, mkosi, and electron-builder configs point to real paths."""

from __future__ import annotations

import re
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[4]

# Paths generated only during CI/release packaging steps before bundling.
_GENERATED_SOURCE_PREFIXES = (
    "extras/desktop/build/",
    "apps/echo-os-desktop/release/",
    "packaging/image/mkosi.agent-runtime",
)


def _iter_extra_resources(config: dict) -> list[tuple[str, dict[str, str]]]:
    entries: list[tuple[str, dict[str, str]]] = []
    for item in config.get("extraResources", []) or []:
        if isinstance(item, dict) and "from" in item:
            entries.append(("common", item))
    for platform in ("mac", "win", "linux"):
        block = config.get(platform)
        if isinstance(block, dict):
            for item in block.get("extraResources", []) or []:
                if isinstance(item, dict) and "from" in item:
                    entries.append((platform, item))
    return entries


def test_desktop_packaging_yaml_resolves_real_sources_without_duplicate_targets() -> None:
    app_cwd = REPO_ROOT / "apps" / "echo-os-desktop"
    build_cfg = yaml.safe_load((REPO_ROOT / "packaging/desktop/build.yml").read_text("utf-8"))
    offline_cfg = yaml.safe_load(
        (REPO_ROOT / "packaging/desktop/build-offline.yml").read_text("utf-8")
    )

    seen_targets: set[tuple[str, str]] = set()
    for scope, entry in _iter_extra_resources(build_cfg):
        src = entry["from"]
        dst = entry["to"]
        key = (scope, dst)
        assert key not in seen_targets, f"duplicate extraResources target in build.yml: {key}"
        seen_targets.add(key)

        resolved = (app_cwd / src).resolve()
        rel = resolved.relative_to(REPO_ROOT).as_posix()
        if any(rel.startswith(prefix) for prefix in _GENERATED_SOURCE_PREFIXES):
            continue
        assert resolved.exists(), f"missing build.yml extraResources source: {src} -> {resolved}"

    # electron-builder merges build.yml + build-offline.yml; platforms must not repeat `to:` targets
    for scope, entry in _iter_extra_resources(offline_cfg):
        key = (scope, entry["to"])
        assert key not in seen_targets, (
            f"duplicate extraResources target across build.yml and build-offline.yml: {key}"
        )


def test_dockerfile_and_compose_reference_monorepo_paths() -> None:
    dockerfile = (REPO_ROOT / "Dockerfile").read_text(encoding="utf-8")
    assert "packages/echo-appliance/deploy/appliance/agent_bundle.py" in dockerfile
    assert "packages/echo-appliance/pyproject.toml" in dockerfile
    assert (REPO_ROOT / "config.example.yaml").is_file()
    assert (
        REPO_ROOT / "packages/echo-appliance/deploy/appliance/PYTHON_RUNTIME_NOTICES.md"
    ).is_file()

    compose = (REPO_ROOT / "docker-compose.full.yml").read_text(encoding="utf-8")
    assert "./deploy/" not in compose
    for rel in (
        "packages/echo-appliance/deploy/prometheus.yml",
        "packages/echo-appliance/deploy/grafana-datasources.yml",
    ):
        assert rel in compose
        assert (REPO_ROOT / rel).is_file()


def test_mkosi_configs_reference_existing_monorepo_sources() -> None:
    mkosi_files = (
        (REPO_ROOT / "packaging/image/mkosi.conf", REPO_ROOT / "packaging/image"),
        (REPO_ROOT / "packaging/image/mkosi.images/initrd/mkosi.conf", REPO_ROOT / "packaging/image"),
        (REPO_ROOT / "packaging/recovery/mkosi.conf", REPO_ROOT / "packaging/recovery"),
    )
    pattern = re.compile(r"%D/([^\s:]+):/")
    for conf_path, base_dir in mkosi_files:
        text = conf_path.read_text(encoding="utf-8")
        assert "%D/../../deploy/" not in text, f"stale %D/../../deploy/ in {conf_path}"
        assert "%D/../../frontend/" not in text, f"stale %D/../../frontend/ in {conf_path}"
        for match in pattern.finditer(text):
            resolved = (base_dir / match.group(1)).resolve()
            rel = resolved.relative_to(REPO_ROOT).as_posix()
            if any(rel.startswith(prefix) for prefix in _GENERATED_SOURCE_PREFIXES):
                continue
            assert resolved.exists(), f"missing mkosi ExtraTrees source in {conf_path}: {resolved}"
