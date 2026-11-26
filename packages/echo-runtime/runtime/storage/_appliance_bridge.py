"""Lazy optional bridge to ``echo-appliance`` storage primitives.

``echo-ai-runtime`` must remain importable standalone without ``echo-appliance``
installed. The standalone storage service and embedded desktop provider load
``appliance.files.manager`` and ``appliance.state_lock`` lazily on demand.
"""

from __future__ import annotations

import importlib
from typing import Any


def _import_appliance(module_name: str, feature: str) -> Any:
    try:
        return importlib.import_module(module_name)
    except (ModuleNotFoundError, ImportError) as exc:
        raise RuntimeError(
            f"echo-appliance is required for {feature} ({module_name})"
        ) from exc


def get_file_manager_symbols() -> tuple[Any, Any, Any, Any]:
    """Return ``(FileManager, InsufficientStorage, PathEscape, UploadTooLarge)``."""
    mod = _import_appliance("appliance.files.manager", "runtime.storage")
    return (
        mod.FileManager,
        mod.InsufficientStorage,
        mod.PathEscape,
        mod.UploadTooLarge,
    )


def get_path_escape_type() -> type[Exception]:
    try:
        mod = importlib.import_module("appliance.files.manager")
        return mod.PathEscape
    except (ModuleNotFoundError, ImportError):
        return ValueError


def get_state_directory_lock() -> Any:
    """Return ``appliance.state_lock.StateDirectoryLock``."""
    mod = _import_appliance("appliance.state_lock", "runtime.storage.service")
    return mod.StateDirectoryLock
