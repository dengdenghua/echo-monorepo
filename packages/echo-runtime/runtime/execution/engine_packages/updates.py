"""Cached official release version checks and local version detection for engines."""

from __future__ import annotations

import concurrent.futures
import contextlib
import json
import os
import re
import subprocess
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .acp_catalog import MANAGED_ACP_SPECS as _MANAGED_ACP_SPECS
from .lock import ENGINES, PRIMARY_ENGINES

CACHE_FILE = ".update-check.json"
CACHE_SCHEMA = 1
CHECK_TTL_SECONDS = 6 * 3600
ERROR_RETRY_SECONDS = 5 * 60
CHECK_TIMEOUT_SECONDS = 8.0

_SEMVER_RE = re.compile(r"^\s*v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?\s*$")
_VERSION_FIND_RE = re.compile(r"(?<![\d.])(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)")
_NPM_PACKAGES: dict[str, str] = {
    "codebuddy": "@tencent-ai/codebuddy-code",
    "dsh": "@deepseek-ai/dsh",
    **{
        spec.id: spec.package
        for spec in _MANAGED_ACP_SPECS.values()
        if spec.delivery == "npm" and spec.package
    },
}


def parse_semver(version: str | None) -> tuple[int, int, int, int, str] | None:
    if not isinstance(version, str):
        return None
    match = _SEMVER_RE.match(version)
    if match is None:
        return None
    major, minor, patch, prerelease = match.groups()
    return (int(major), int(minor), int(patch), 1 if prerelease is None else 0, prerelease or "")


def _prerelease_key(prerelease: str) -> tuple[tuple[int, int, str], ...]:
    if not prerelease:
        return ()
    parts: list[tuple[int, int, str]] = []
    for item in prerelease.split("."):
        if item.isdigit():
            parts.append((0, int(item), ""))
        else:
            parts.append((1, 0, item))
    return tuple(parts)


def is_newer_version(candidate: str | None, current: str | None) -> bool:
    parsed_candidate = parse_semver(candidate)
    parsed_current = parse_semver(current)
    if parsed_candidate is None or parsed_current is None:
        return False
    return (
        parsed_candidate[:4],
        _prerelease_key(parsed_candidate[4]),
    ) > (
        parsed_current[:4],
        _prerelease_key(parsed_current[4]),
    )


def _read_npm_package_version(manifest: Path, package: str) -> str | None:
    try:
        if not manifest.is_file():
            return None
        data = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or data.get("name") != package:
        return None
    version = data.get("version")
    return version.strip() if isinstance(version, str) and version.strip() else None


def detect_npm_local_version(engine_id: str, resolved_path: str) -> str | None:
    package = _NPM_PACKAGES.get(engine_id)
    if not package or not resolved_path:
        return None
    raw = Path(resolved_path)
    try:
        path = raw.resolve()
    except OSError:
        path = raw
    if path.suffix.lower() in {".cmd", ".bat"}:
        return _read_npm_package_version(
            path.parent / "node_modules" / package / "package.json", package
        )
    bases = [raw.parent, *list(raw.parents)[:4]]
    if path != raw:
        bases.extend([path.parent, *list(path.parents)[:4]])
    seen: set[Path] = set()
    for base in bases:
        if base in seen:
            continue
        seen.add(base)
        for candidate in (base / "package.json", base / "node_modules" / package / "package.json"):
            if found := _read_npm_package_version(candidate, package):
                return found
    return None


def _probe_native_version(resolved_path: str) -> str | None:
    try:
        result = subprocess.run(
            [resolved_path, "--version"],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=5,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    text = (result.stdout + result.stderr).decode("utf-8", "replace")
    match = _VERSION_FIND_RE.search(text)
    return match.group(1) if match else None


def _version_cache_key(resolved_path: str) -> str:
    raw = Path(resolved_path)
    try:
        resolved = raw.resolve()
        mtime = resolved.stat().st_mtime_ns
    except OSError:
        resolved = raw
        mtime = 0
    return f"{resolved}:{mtime}"


@dataclass
class _RootState:
    checking: bool = False


def _read_disk_cache(root: Path) -> dict[str, Any]:
    path = root / CACHE_FILE
    try:
        if not path.is_file():
            return {"schema": CACHE_SCHEMA, "checked_at": None, "engines": {}, "local_versions": {}}
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"schema": CACHE_SCHEMA, "checked_at": None, "engines": {}, "local_versions": {}}
    if not isinstance(data, dict) or data.get("schema") != CACHE_SCHEMA:
        return {"schema": CACHE_SCHEMA, "checked_at": None, "engines": {}, "local_versions": {}}
    checked_at = data.get("checked_at")
    engines = data.get("engines")
    local_versions = data.get("local_versions")
    return {
        "schema": CACHE_SCHEMA,
        "checked_at": float(checked_at) if isinstance(checked_at, (int, float)) else None,
        "engines": dict(engines) if isinstance(engines, dict) else {},
        "local_versions": dict(local_versions) if isinstance(local_versions, dict) else {},
    }


def _write_disk_cache(root: Path, payload: dict[str, Any]) -> None:
    root.mkdir(parents=True, exist_ok=True)
    target = root / CACHE_FILE
    tmp = root / f".{CACHE_FILE}.{uuid.uuid4().hex[:8]}.tmp"
    tmp.write_text(json.dumps(payload, indent=2, sort_keys=True), encoding="utf-8")
    os.replace(tmp, target)


def _default_resolver(engine_id: str) -> str | None:
    from .status import _resolved

    return _resolved(engine_id)


def _default_fetcher(engine_id: str) -> dict[str, Any]:
    from .releases import latest

    return latest(engine_id, timeout=CHECK_TIMEOUT_SECONDS, retries=1)


def _engines_to_check(root: Path, *, force: bool) -> list[str]:
    """Return engine IDs eligible for update polling.

    Manual refresh checks all registered engines. Automatic background polling
    checks only first-class primary engines plus engines already installed on
    this machine so unused secondary ACP presets cause zero background traffic.
    """
    if force:
        return list(ENGINES)
    from .store import read_installed

    return [
        engine_id
        for engine_id in ENGINES
        if engine_id in PRIMARY_ENGINES or read_installed(engine_id, root) is not None
    ]


class EngineUpdateCache:
    """Thread-safe, per-root cache for upstream engine version checks."""

    def __init__(self) -> None:
        self._guard = threading.Lock()
        self._roots: dict[Path, _RootState] = {}

    def _state(self, root: Path) -> _RootState:
        key = root.resolve()
        with self._guard:
            state = self._roots.get(key)
            if state is None:
                state = _RootState()
                self._roots[key] = state
            return state

    def snapshot(self, root: Path) -> dict[str, Any]:
        disk = _read_disk_cache(root)
        return {
            "checking": self._state(root).checking,
            "checked_at": disk["checked_at"],
            "engines": disk["engines"],
            "local_versions": disk["local_versions"],
        }

    def is_stale(self, root: Path, *, now: float | None = None) -> bool:
        disk = _read_disk_cache(root)
        checked_at = disk["checked_at"]
        if checked_at is None:
            return True
        engines = disk["engines"]
        active = _engines_to_check(root, force=False)
        if any(engine_id not in engines for engine_id in active):
            return True
        age = max(0.0, (time.time() if now is None else now) - checked_at)
        if age >= CHECK_TTL_SECONDS:
            return True
        return (
            any(
                isinstance(engines.get(engine_id), dict)
                and engines[engine_id].get("error") is not None
                for engine_id in active
            )
            and age >= ERROR_RETRY_SECONDS
        )

    def record_latest(self, root: Path, engine_id: str, version: str) -> None:
        with self._guard:
            disk = _read_disk_cache(root)
            engines = dict(disk["engines"])
            engines[engine_id] = {
                "latest_version": version,
                "checked_at": time.time(),
                "error": None,
            }
            payload = {
                "schema": CACHE_SCHEMA,
                "checked_at": time.time(),
                "engines": engines,
                "local_versions": disk["local_versions"],
            }
            _write_disk_cache(root, payload)

    def check_now(
        self,
        root: Path,
        *,
        force: bool = True,
        fetcher: Callable[[str], dict[str, Any]] | None = None,
        resolver: Callable[[str], str | None] | None = None,
    ) -> dict[str, Any]:
        if not force and not self.is_stale(root):
            return self.snapshot(root)
        prior = _read_disk_cache(root)
        fetch = fetcher or _default_fetcher
        resolve = resolver or _default_resolver
        next_engines: dict[str, dict[str, Any]] = dict(prior["engines"])
        local_versions = dict(prior["local_versions"])
        targets = _engines_to_check(root, force=force)

        def check_one(engine_id: str) -> tuple[str, dict[str, Any]]:
            prev = prior["engines"].get(engine_id)
            prev_latest = prev.get("latest_version") if isinstance(prev, dict) else None
            ts = time.time()
            try:
                data = fetch(engine_id)
                version = str(data["version"]).strip()
                if parse_semver(version) is None:
                    raise ValueError("invalid version")
                return engine_id, {"latest_version": version, "checked_at": ts, "error": None}
            except Exception:  # noqa: BLE001 — keep partial results; never leak upstream details
                return engine_id, {
                    "latest_version": prev_latest,
                    "checked_at": ts,
                    "error": "check_failed",
                }

        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, len(targets))) as pool:
            for engine_id, entry in pool.map(check_one, targets):
                next_engines[engine_id] = entry

        for engine_id in targets:
            if engine_id in _NPM_PACKAGES:
                continue
            resolved_path = resolve(engine_id)
            if not resolved_path:
                continue
            key = _version_cache_key(resolved_path)
            if key not in local_versions and (probed := _probe_native_version(resolved_path)):
                local_versions[key] = probed

        with self._guard:
            payload = {
                "schema": CACHE_SCHEMA,
                "checked_at": time.time(),
                "engines": next_engines,
                "local_versions": local_versions,
            }
            with contextlib.suppress(OSError):
                _write_disk_cache(root, payload)
        return self.snapshot(root)

    def trigger_background_check(
        self,
        root: Path,
        *,
        force: bool = False,
        fetcher: Callable[[str], dict[str, Any]] | None = None,
    ) -> bool:
        key = root.resolve()
        with self._guard:
            state = self._roots.get(key)
            if state is None:
                state = _RootState()
                self._roots[key] = state
            if state.checking:
                return True
            if not force and not self.is_stale(root):
                return False
            state.checking = True

        def run() -> None:
            try:
                self.check_now(root, force=True, fetcher=fetcher)
            finally:
                with self._guard:
                    state.checking = False

        threading.Thread(
            target=run,
            name="engine-update-check",
            daemon=True,
        ).start()
        return True


_CACHE = EngineUpdateCache()


def update_cache() -> EngineUpdateCache:
    return _CACHE


def cached_local_version(engine_id: str, resolved_path: str | None, root: Path) -> str | None:
    if not resolved_path:
        return None
    if engine_id in _NPM_PACKAGES:
        return detect_npm_local_version(engine_id, resolved_path)
    return _read_disk_cache(root)["local_versions"].get(_version_cache_key(resolved_path))


__all__ = [
    "CACHE_FILE",
    "CHECK_TIMEOUT_SECONDS",
    "CHECK_TTL_SECONDS",
    "ERROR_RETRY_SECONDS",
    "EngineUpdateCache",
    "cached_local_version",
    "detect_npm_local_version",
    "is_newer_version",
    "parse_semver",
    "update_cache",
]
