"""What the store shows for each engine.

``source`` says where the executable the runtime would use comes from:
``bundled`` (the full offline installer ships it), ``installed`` (from the
store), ``configured`` (an ``ECHO_*`` variable points at it), ``system`` (found
on this computer, outside strict desktop mode) or ``None`` (none yet).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from .installer import EngineInstaller, engine_installer
from .lock import ENGINES, platform_key
from .store import EXECUTABLE_ENV, read_release
from .updates import cached_local_version, is_newer_version, update_cache
from .versions import _base, _folder, snapshot

BUNDLED_ENV = "ECHO_ENGINES_BUNDLED"
"""Comma-separated engines the desktop app supplied from its own resources."""


def _resolved(engine_id: str) -> str | None:
    try:
        if engine_id == "codex":
            from runtime.execution.codex_backend.command import resolve_codex_app_server_command

            return resolve_codex_app_server_command()[0]
        if engine_id == "codebuddy":
            from runtime.execution.codebuddy_backend import executable

            return executable()
        if engine_id == "antigravity":
            from runtime.execution.antigravity_backend import executable

            return executable()
        if engine_id == "dsh":
            from runtime.execution.dsh_backend import executable

            return executable()
        from .acp_catalog import MANAGED_ACP_SPECS, resolve_managed_acp_executable

        if engine_id in MANAGED_ACP_SPECS:
            return resolve_managed_acp_executable(engine_id)
        from runtime.execution.opencode_backend import executable

        return executable()
    except Exception:  # noqa: BLE001 — any resolution failure means "not available here"
        return None


def _same_file(left: str, right: Path) -> bool:
    try:
        return Path(left).resolve() == right.resolve()
    except OSError:
        return False


def engine_status(engine_id: str, installer: EngineInstaller | None = None) -> dict[str, Any]:
    spec = ENGINES[engine_id]
    artifact = spec.artifact()
    job = (installer or engine_installer()).job(engine_id)
    running = job is not None and job.running
    root = (installer or engine_installer())._root()
    version_state = snapshot(root, engine_id)
    installed = read_release(
        _folder(_base(root, engine_id), version_state["active"])
        if version_state.get("active")
        else root / engine_id,
        engine_id,
    )
    previous = (
        read_release(_folder(_base(root, engine_id), version_state["previous"]), engine_id)
        if version_state.get("previous")
        else None
    )
    pending = (
        read_release(_folder(_base(root, engine_id), version_state["pending"]), engine_id)
        if version_state.get("pending")
        else None
    )
    current = installed is not None and installed.platform == platform_key()
    resolved = str(installed.executable) if current else _resolved(engine_id)
    bundled = {item.strip() for item in os.environ.get(BUNDLED_ENV, "").split(",")}
    source: str | None
    if resolved is None:
        source = None
    elif current and installed is not None and _same_file(resolved, installed.executable):
        source = "installed"
    elif os.environ.get(EXECUTABLE_ENV[engine_id]):
        source = "bundled" if engine_id in bundled else "configured"

    else:
        source = "system"
    if pending:
        state = "pending_activation"
    elif running:
        state = "installing"
    elif source is not None:
        state = "ready"
    elif installed is not None:
        state = "update_available"
    else:
        state = "not_installed"
    if source == "installed" and installed is not None:
        detected_version = installed.version
    elif source == "bundled":
        detected_version = spec.version
    elif source in {"system", "configured"} and resolved:
        detected_version = cached_local_version(engine_id, resolved, root)
    elif installed is not None:
        detected_version = installed.version
    else:
        detected_version = None
    snap = update_cache().snapshot(root)
    entry = snap["engines"].get(engine_id) if isinstance(snap["engines"], dict) else None
    latest_version = (
        entry.get("latest_version")
        if isinstance(entry, dict) and isinstance(entry.get("latest_version"), str)
        else None
    )
    update_checked_at = (
        float(entry["checked_at"])
        if isinstance(entry, dict) and isinstance(entry.get("checked_at"), (int, float))
        else None
    )
    update_check_error = (
        entry.get("error")
        if isinstance(entry, dict) and isinstance(entry.get("error"), str)
        else None
    )
    update_available = (
        False
        if state in {"installing", "pending_activation"}
        else (
            (installed is not None and not current)
            or bool(
                latest_version
                and detected_version
                and is_newer_version(latest_version, detected_version)
            )
        )
    )
    from .acp_catalog import MANAGED_ACP_SPECS
    from .lock import PRIMARY_ENGINES

    return {
        "id": spec.id,
        "name": spec.name,
        "tier": "primary" if spec.id in PRIMARY_ENGINES else "acp_preset",
        "version": spec.version,
        "license": spec.license,
        "homepage": spec.homepage,
        "supported": (
            artifact is not None
            or engine_id in {"codebuddy", "antigravity", "dsh"}
            or engine_id in MANAGED_ACP_SPECS
        ),
        "download_size": artifact.size if artifact else None,
        "state": state,
        "source": source,
        "installed_version": installed.version if installed else None,
        "detected_version": detected_version,
        "latest_version": latest_version,
        "update_checked_at": update_checked_at,
        "update_check_error": update_check_error,
        "installed_size": installed.size if installed else None,
        "update_available": update_available,
        "can_uninstall": installed is not None
        and not running
        and not pending
        and not version_state["active_tasks"],
        "can_rollback": previous is not None and not running and not pending,
        "previous_version": previous.version if previous else None,
        "pending_version": pending.version if pending else None,
        "active_tasks": version_state["active_tasks"],
        "revision": version_state.get("revision", 0),
        "job": job.snapshot() if job else None,
    }


def engine_statuses(installer: EngineInstaller | None = None) -> list[dict[str, Any]]:
    return [engine_status(engine_id, installer) for engine_id in ENGINES]


def engine_list_payload(installer: EngineInstaller | None = None) -> dict[str, Any]:
    root = (installer or engine_installer())._root()
    snap = update_cache().snapshot(root)
    return {
        "engines": engine_statuses(installer),
        "checking_updates": bool(snap["checking"]),
        "updates_checked_at": snap["checked_at"],
    }


__all__ = ["BUNDLED_ENV", "engine_list_payload", "engine_status", "engine_statuses"]
