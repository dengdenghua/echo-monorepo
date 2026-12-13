"""Capture a known bundled/global engine as the first immutable rollback."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import time
import uuid
from pathlib import Path

from . import versions
from .acp_catalog import MANAGED_ACP_SPECS as _MANAGED_ACP_SPECS
from .lock import ENGINES, platform_key
from .store import EXECUTABLE_ENV, MANIFEST_NAME, MANIFEST_SCHEMA

_NPM_BASELINES: dict[str, tuple[str, str, tuple[str, ...]]] = {
    "codebuddy": ("codebuddy", "@tencent-ai/codebuddy-code", ("bin/codebuddy",)),
    "dsh": ("dsh", "@deepseek-ai/dsh", ("lib/bin.js",)),
    **{
        spec.id: (spec.bin_names[0], spec.package, spec.entrypoints)
        for spec in _MANAGED_ACP_SPECS.values()
        if spec.delivery == "npm" and spec.package and spec.bin_names
    },
}


def capture(root: Path, engine: str):
    state = versions.snapshot(root, engine)
    if state.get("previous") or state.get("pending"):
        return
    if (root / engine / MANIFEST_NAME).is_file():
        return  # The legacy store remains available as a rollback already.
    source = None
    if engine in _NPM_BASELINES:
        bin_name, package_name, entries = _NPM_BASELINES[engine]
        command = os.environ.get(EXECUTABLE_ENV[engine]) or shutil.which(
            f"{bin_name}.cmd" if os.name == "nt" else bin_name
        )
        if command:
            path = Path(command).resolve()
            candidate = (
                path.parent / f"node_modules/{package_name}"
                if path.suffix in {".cmd", ".bat"}
                else path.parent.parent
            )
            manifest = candidate / "package.json"
            if manifest.is_file():
                data = json.loads(manifest.read_text("utf-8"))
                if data.get("name") == package_name:
                    resolved = next((rel for rel in entries if (candidate / rel).is_file()), None)
                    if resolved:
                        source, entry, version = candidate, resolved, data["version"]
    elif engine in os.environ.get("ECHO_ENGINES_BUNDLED", "").split(","):
        binary = os.environ.get(EXECUTABLE_ENV[engine])
        artifact = ENGINES[engine].artifact()
        if binary and artifact:
            path = Path(binary)
            source = path.parents[len(Path(artifact.entrypoint).parts) - 1]
            entry, version = artifact.entrypoint, ENGINES[engine].version
    if source is None or not source.is_dir():
        return
    # Copy only the recognized package closure, never the whole global npm tree.
    paths = list(source.rglob("*"))
    if any(
        path.is_symlink() and not path.resolve().is_relative_to(source.resolve()) for path in paths
    ):
        return  # Do not follow external links during baseline capture.
    size = sum(path.stat().st_size for path in paths if path.is_file())
    if shutil.disk_usage(root).free < size + 512 * 1024**2:
        raise OSError("insufficient disk space for engine rollback baseline")
    staged = root / ".staging" / (engine + "-baseline-" + uuid.uuid4().hex)
    try:
        shutil.copytree(source, staged)
        from .installer import _ensure_windows_medium_integrity
        from .releases import verify, verify_node_entrypoint

        _ensure_windows_medium_integrity(staged)
        _ensure_windows_medium_integrity(staged / entry)

        if engine in _MANAGED_ACP_SPECS and _MANAGED_ACP_SPECS[engine].delivery == "npm":
            node = shutil.which("node")
            if not node:
                raise RuntimeError("Node.js is required")
            verify_node_entrypoint(node, staged / entry)
        else:
            command = [str(staged / entry)]
            if engine in _NPM_BASELINES:
                node = shutil.which("node")
                if not node:
                    raise RuntimeError("Node.js is required")
                command.insert(0, node)
            verify(command, version)
        files = {}
        for path in staged.rglob("*"):
            if path.is_file():
                with path.open("rb") as handle:
                    digest = hashlib.file_digest(handle, "sha256").hexdigest()
                files[path.relative_to(staged).as_posix()] = {
                    "size": path.stat().st_size,
                    "sha256": digest,
                }
        (staged / MANIFEST_NAME).write_text(
            json.dumps(
                {
                    "schema": MANIFEST_SCHEMA,
                    "engine": engine,
                    "version": version,
                    "platform": platform_key(),
                    "source": "baseline",
                    "entrypoint": entry,
                    "files": files,
                    "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                }
            ),
            "utf-8",
        )
        from .store import read_release

        if read_release(staged, engine) is None:
            raise ValueError("rollback baseline manifest is invalid")
        with versions.locked(root, engine) as base:
            state = versions._read(base)
            if state.get("previous") or state.get("pending"):
                return
            token = uuid.uuid4().hex
            versions._replace_with_retry(staged, base / token)
            state["previous" if state.get("active") else "active"] = token
            versions._write(base, state)
    finally:
        if staged.exists():
            shutil.rmtree(staged)
