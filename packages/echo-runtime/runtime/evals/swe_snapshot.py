"""Latest SWE scorecard shared by the evaluation API and the RSI fitness gate."""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from runtime.platform.io.atomic import atomic_write_json

_LOCK = threading.Lock()
_UNSAVED: tuple[Path, dict[str, Any]] | None = None


def _snapshot_path(data_dir: str | Path | None) -> Path:
    # Keep the original API's on-disk location for existing installations.
    if data_dir is None:
        data_dir = os.environ.get("ECHO_DATA_DIR", "").strip() or Path.home() / ".echo"
    return Path(data_dir).absolute() / "state" / "harness_eval_latest.json"


def load_swe_snapshot(data_dir: str | Path | None = None) -> dict[str, Any] | None:
    path = _snapshot_path(data_dir)
    with _LOCK:
        if _UNSAVED is not None and _UNSAVED[0] == path:
            return dict(_UNSAVED[1])
        # Other workers can replace the scorecard without notifying this process.
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return raw if isinstance(raw, dict) else None


def save_swe_snapshot(snapshot: dict[str, Any], data_dir: str | Path | None = None) -> None:
    global _UNSAVED
    path = _snapshot_path(data_dir)
    with _LOCK:
        try:
            atomic_write_json(path, snapshot, keep_backup=False)
        except (OSError, TypeError, ValueError):
            # Keep the result available on read-only deployments, scoped to this path.
            _UNSAVED = (path, dict(snapshot))
        else:
            if _UNSAVED is not None and _UNSAVED[0] == path:
                _UNSAVED = None
