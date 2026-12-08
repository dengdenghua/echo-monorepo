from __future__ import annotations

import json
import tomllib
from pathlib import Path

import runtime

from tests._repo_paths import FRONTEND_ROOT, MONOREPO_ROOT, RUNTIME_ROOT

ROOT = MONOREPO_ROOT


def _project_version() -> str:
    metadata = tomllib.loads((RUNTIME_ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    return str(metadata["project"]["version"])


def test_runtime_version_matches_project_metadata():
    assert runtime.__version__ == _project_version()


def test_every_release_version_source_agrees():
    """One version per product line in monorepo (Echo AI vs Echo OS) or unified standalone."""
    expected = _project_version()
    lock = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    uv_version = next(
        package["version"] for package in lock["package"] if package["name"] == "echo-ai-runtime"
    )
    frontend_version = json.loads((FRONTEND_ROOT / "package.json").read_text(encoding="utf-8"))[
        "version"
    ]
    desktop_version = json.loads(
        (ROOT / "extras/desktop/package.json").read_text(encoding="utf-8")
    )["version"]
    root_version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]

    if (MONOREPO_ROOT / "pnpm-workspace.yaml").is_file():
        ai_sources = {
            "apps/echo-ai-web/package.json": frontend_version,
            "uv.lock": uv_version,
        }
        assert {k: v for k, v in ai_sources.items() if v != expected} == {}
        assert desktop_version == root_version
        os_desktop_pkg = MONOREPO_ROOT / "apps/echo-os-desktop/package.json"
        if os_desktop_pkg.is_file():
            assert json.loads(os_desktop_pkg.read_text(encoding="utf-8"))["version"] == root_version
        return

    sources = {
        "frontend/package.json": frontend_version,
        "extras/desktop/package.json": desktop_version,
        "package.json": root_version,
        "uv.lock": uv_version,
    }
    assert {name: version for name, version in sources.items() if version != expected} == {}


def test_changelog_has_a_section_for_the_current_version():
    """release.yml extracts the GitHub release notes from ``## [<version>]``."""
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")

    assert f"## [{_project_version()}]" in changelog
