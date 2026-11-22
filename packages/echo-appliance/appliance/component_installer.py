"""Default on-demand component installer hook for Echo OS tv-lite profile.

Connects ``OSProfileService`` to the backported official CLI engine installer
(``appliance.engines``), the private Linux computer session bundle
(``appliance.computer_session``), and optional Python extras.
"""

from __future__ import annotations

import os
import shlex
import subprocess
from collections.abc import Callable
from pathlib import Path

from appliance.profile import ComponentSpec

_COMPUTER_REQUIRED_ASSETS = (
    "work-computer.html",
    "work-desktop.html",
    "work-openbox.theme",
    "computer-tools.js",
)


def _computer_session_assets_dir() -> Path:
    return Path(__file__).resolve().parent / "computer_session" / "assets"


def verify_computer_session_bundle() -> None:
    assets_dir = _computer_session_assets_dir()
    missing = [name for name in _COMPUTER_REQUIRED_ASSETS if not (assets_dir / name).is_file()]
    if missing:
        raise RuntimeError(f"computer-session bundle incomplete, missing: {', '.join(missing)}")


def build_component_installer(
    *,
    engine_installer_fn: Callable[[str], None] | None = None,
    command_runner: Callable[[list[str]], None] | None = None,
) -> Callable[[ComponentSpec], None]:
    """Build a pluggable installer hook suitable for ``OSProfileService``."""

    def _run_cmd(cmd: list[str]) -> None:
        if command_runner is not None:
            command_runner(cmd)
            return
        subprocess.run(cmd, check=True)

    def _install_ai_engine() -> None:
        engine_id = os.environ.get("ECHO_TV_ENGINE", "codex").strip().lower() or "codex"
        if engine_installer_fn is not None:
            engine_installer_fn(engine_id)
            return
        from appliance.engines import engine_installer, read_installed

        if read_installed(engine_id) is not None:
            return
        job = engine_installer().start(engine_id)
        if job.status == "failed":
            raise RuntimeError(job.error or f"failed to install engine {engine_id}")

    def _install_extra(spec: ComponentSpec) -> None:
        template = os.environ.get("ECHO_COMPONENT_INSTALL_CMD", "").strip()
        if not template or not spec.optional_extra:
            return
        cmd = [
            part.replace("{extra}", spec.optional_extra).replace("{id}", spec.id)
            for part in shlex.split(template)
        ]
        _run_cmd(cmd)

    def _install(spec: ComponentSpec) -> None:
        if spec.id == "ai-engine":
            _install_ai_engine()
            return
        if spec.id == "computer-session":
            verify_computer_session_bundle()
            return
        if spec.optional_extra:
            _install_extra(spec)

    return _install
