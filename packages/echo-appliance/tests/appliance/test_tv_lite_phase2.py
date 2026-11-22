"""Phase 2 tests: backported echo-tv engines, computer session, deb packaging, and installer hook."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

from appliance.component_installer import (
    build_component_installer,
    verify_computer_session_bundle,
)
from appliance.computer_session import native as native_shell_mod
from appliance.computer_session import session as computer_session_mod
from appliance.engines import ENGINES, engines_root, platform_key
from appliance.profile import OSProfileService

_REPO_ROOT = Path(__file__).resolve().parents[2]


def test_backported_engines_catalog_and_root(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.delenv("ECHO_ENGINES_DIR", raising=False)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    assert engines_root() == tmp_path / "engines"
    assert {"codex", "codebuddy"}.issubset(set(ENGINES))
    assert isinstance(platform_key(), str) and len(platform_key()) > 0


def test_computer_session_module_and_assets_present() -> None:
    assert hasattr(computer_session_mod, "WorkSession")
    computer = native_shell_mod.Computer()
    assert computer.status() == {"running": False, "pid": None}
    verify_computer_session_bundle()


def test_component_installer_dispatches_engine_computer_and_extras(
    tmp_path: Path,
    monkeypatch,
) -> None:
    installed_engines: list[str] = []
    commands: list[list[str]] = []
    monkeypatch.setenv("ECHO_TV_ENGINE", "codebuddy")
    monkeypatch.setenv("ECHO_COMPONENT_INSTALL_CMD", "uv pip install -e .[{extra}]")

    hook = build_component_installer(
        engine_installer_fn=lambda engine_id: installed_engines.append(engine_id),
        command_runner=lambda cmd: commands.append(cmd),
    )
    service = OSProfileService(tmp_path, profile="tv-lite", installer_hook=hook)

    service.install("ai-engine")
    assert installed_engines == ["codebuddy"]
    assert service.is_installed("ai-engine") is True

    service.install("computer-session")
    assert service.is_installed("computer-session") is True

    service.install("desktop-env")
    assert commands == [["uv", "pip", "install", "-e", ".[desktop-core]"]]
    assert service.is_installed("desktop-env") is True


def test_tv_lite_deb_builder_renders_expected_debian_controls() -> None:
    script = _REPO_ROOT / "deploy" / "tv-lite" / "build_deb.py"
    spec = importlib.util.spec_from_file_location("echo_os_tv_lite_build_deb", script)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)

    tv_ctrl = module.render_tv_lite_control("0.3.0")
    assert "Package: echo-os-tv-lite" in tv_ctrl
    assert "gir1.2-webkit2-4.1" in tv_ctrl
    assert "Suggests: echo-os-computer (= 0.3.0)" in tv_ctrl

    comp_ctrl = module.render_computer_control("0.3.0")
    assert "Package: echo-os-computer" in comp_ctrl
    assert "Depends: echo-os-tv-lite (= 0.3.0)" in comp_ctrl
    assert "xvfb" in comp_ctrl
