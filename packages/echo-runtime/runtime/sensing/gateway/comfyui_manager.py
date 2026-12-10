"""Backwards-compatible re-export shim for :mod:`runtime.platform.process.comfyui_manager`."""

from __future__ import annotations

from runtime.platform.process.comfyui_manager import (
    _main,
    cancel_manager_job,
    list_managed_models,
    list_model_backups,
    list_node_backups,
    managed_home,
    managed_python,
    managed_root,
    manager_status,
    remove_managed_model,
    restore_managed_model,
    rollback_managed_node,
    start_manager_job,
    uninstall_managed_node,
)

if __name__ == "__main__":
    raise SystemExit(_main())

__all__ = [
    "cancel_manager_job",
    "managed_home",
    "managed_python",
    "managed_root",
    "manager_status",
    "list_managed_models",
    "list_model_backups",
    "list_node_backups",
    "remove_managed_model",
    "restore_managed_model",
    "rollback_managed_node",
    "start_manager_job",
    "uninstall_managed_node",
]
