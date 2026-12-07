"""Contract tests for monorepo-native desktop & Python packaging."""

from __future__ import annotations

import ast
import json
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
BUILD_TIME_RESOURCE_PREFIXES = (
    "extras/desktop/build/",
)


def _load_yaml(rel_path: str) -> dict:
    return yaml.safe_load((REPO_ROOT / rel_path).read_text(encoding="utf-8"))


def test_desktop_builder_configs_and_extra_resources() -> None:
    base = _load_yaml("packaging/desktop/build.yml")
    assert base["publish"]["repo"] == "echo-monorepo"

    ai_cfg = _load_yaml("packaging/desktop/build-ai.yml")
    os_cfg = _load_yaml("packaging/desktop/build-os.yml")
    offline_cfg = _load_yaml("packaging/desktop/build-offline.yml")
    assert ai_cfg["appId"] == "ai.echo.web"
    assert ai_cfg["productName"] == "Echo AI"
    assert os_cfg["appId"] == "ai.echo.desktop"
    assert os_cfg["productName"] == "Echo OS"
    assert ai_cfg["win"]["artifactName"] != os_cfg["win"]["artifactName"]
    assert offline_cfg["extends"] == "../../packaging/desktop/build.yml"

    app_base = REPO_ROOT / "apps" / "echo-ai-web"
    for entry in base.get("extraResources", []):
        src = (app_base / entry["from"]).resolve()
        rel = src.relative_to(REPO_ROOT).as_posix()
        if any(rel.startswith(prefix) for prefix in BUILD_TIME_RESOURCE_PREFIXES):
            continue
        assert src.exists(), f"Missing extraResources source {rel}"


def test_backend_specs_compile_and_include_monorepo_packages() -> None:
    for platform_name in ("windows", "linux", "macos"):
        spec_path = REPO_ROOT / "packaging" / platform_name / "echo-backend.spec"
        source = spec_path.read_text(encoding="utf-8")
        ast.parse(source, filename=str(spec_path))
        assert "packages" in source
        assert "echo-runtime" in source
        assert "echo-appliance" in source


def test_prepare_opencode_resolves_monorepo_lock() -> None:
    ns: dict[str, object] = {}
    script = REPO_ROOT / "extras" / "desktop" / "prepare-opencode.py"
    code = script.read_text(encoding="utf-8").split("\ndef ", 1)[0]
    exec(compile(code, str(script), "exec"), {"__file__": str(script)}, ns)
    lock_path = ns["LOCK"]
    assert isinstance(lock_path, Path)
    assert lock_path.is_file(), f"Missing OpenCode runtime lock at {lock_path}"


def test_app_packages_point_to_monorepo() -> None:
    for app_dir in ("apps/echo-ai-web", "apps/echo-os-desktop"):
        pkg = json.loads((REPO_ROOT / app_dir / "package.json").read_text(encoding="utf-8"))
        assert pkg["repository"]["url"] == "https://github.com/dengdenghua/echo-monorepo.git"
        assert pkg["repository"]["directory"] == app_dir
        app_flag = "ai" if "ai-web" in app_dir else "os"
        assert f"package-windows-portable.mjs --app {app_flag}" in pkg["scripts"]["desktop:build:win"]


def test_github_workflows_are_valid_and_free_of_legacy_frontend_paths() -> None:
    workflow_dir = REPO_ROOT / ".github" / "workflows"
    workflows = sorted(workflow_dir.glob("*.yml"))
    assert len(workflows) >= 4
    for wf in workflows:
        text = wf.read_text(encoding="utf-8")
        parsed = yaml.safe_load(text)
        assert isinstance(parsed, dict)
        assert "jobs" in parsed
        assert "frontend/pnpm-lock.yaml" not in text
        assert "working-directory: frontend" not in text
