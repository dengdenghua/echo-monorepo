"""Compatibility re-export shim for runtime.workspace.thread_workspace.

Canonical server-managed thread workspace allocation and deletion helpers now
live in ``runtime.workspace.thread_workspace`` so non-gateway packages (e.g.
``runtime.projectos``) can depend on them without reaching into
``sensing.gateway``.
"""

from __future__ import annotations

import shutil  # noqa: F401 — preserved for tests patching thread_workspace.shutil

from runtime.workspace.thread_workspace import (
    _DELETION_TRASH_DIR,
    MANAGED_WORKSPACE_DELETION_KEY,
    MANAGED_WORKSPACE_DELETION_MARKER,
    MANAGED_WORKSPACE_MARKER,
    MANAGED_WORKSPACE_METADATA_KEY,
    PROTECTED_WORKSPACE_METADATA_KEYS,
    ManagedWorkspaceDeletion,
    _create_workspace_directory,
    _deletion_paths,
    _directory_identity,
    _remove_workspace_directory_if_unchanged,
    discard_staged_managed_workspace,
    ensure_managed_thread_workspace,
    managed_workspace_metadata,
    managed_workspace_path,
    stage_managed_workspace_deletion,
    strip_client_workspace_metadata,
    verified_managed_workspace,
)

__all__ = [
    "MANAGED_WORKSPACE_DELETION_KEY",
    "MANAGED_WORKSPACE_DELETION_MARKER",
    "MANAGED_WORKSPACE_MARKER",
    "MANAGED_WORKSPACE_METADATA_KEY",
    "PROTECTED_WORKSPACE_METADATA_KEYS",
    "ManagedWorkspaceDeletion",
    "_DELETION_TRASH_DIR",
    "_create_workspace_directory",
    "_deletion_paths",
    "_directory_identity",
    "_remove_workspace_directory_if_unchanged",
    "discard_staged_managed_workspace",
    "ensure_managed_thread_workspace",
    "managed_workspace_metadata",
    "managed_workspace_path",
    "shutil",
    "stage_managed_workspace_deletion",
    "strip_client_workspace_metadata",
    "verified_managed_workspace",
]
