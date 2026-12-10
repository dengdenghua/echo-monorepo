"""Shared dataclasses, sandbox resolution, and ID helpers for Codex role runner.

Extracted from ``role_runner.py`` to keep ``role_runner.py`` well below the
1000-line threshold while preserving every symbol on ``role_runner`` for tests.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.request import current_execution_request
from runtime.platform.process.session import Session

from .security import CodexSandboxMode

_DEFAULT_TIMEOUT_S = 30.0 * 60.0
_MAX_TIMEOUT_S = 4.0 * 60.0 * 60.0


@dataclass(frozen=True, slots=True)
class CodexRoleExecution:
    output: str
    success: bool
    status: str
    events: tuple[dict[str, Any], ...] = ()
    model: str | None = None


@dataclass(frozen=True, slots=True)
class ServerCodexExecutionOverride:
    """Opaque Python-only turn override placed on a trusted Session.

    Realtime JSON/context fields cannot construct this value.  Standard Coder
    roles therefore ignore Echo' ordinary ``model_name``/effort projection
    and consume an override only when trusted server code deliberately puts
    this object in ``Session.metadata['_server_codex_execution_override']``.
    """

    model: str | None = None
    reasoning_effort: str | None = None


def _within(candidate: Path, root: Path) -> bool:
    try:
        candidate.relative_to(root)
    except ValueError:
        return False
    return True


def _mapping_requires_read_only(context: Mapping[str, Any]) -> bool:
    nested = context.get("metadata")
    candidates = (context, nested) if isinstance(nested, Mapping) else (context,)
    for candidate in candidates:
        if candidate.get("_read_only_turn_enforced") is True:
            return True
        policy = candidate.get("sandbox_policy")
        raw_type = policy.get("type") if isinstance(policy, Mapping) else None
        normalized = str(raw_type or "").strip().replace("_", "-").casefold()
        if normalized in {"readonly", "read-only"}:
            return True
        contract = str(candidate.get("workspace_contract") or "").strip().casefold()
        if contract in {"read_only", "read-only", "audit_read_only", "audit-read-only"}:
            return True
        if candidate.get("tool_allowlist_read_only") is True:
            return True
    return False


def resolve_codex_sandbox_mode(
    context: Mapping[str, Any],
    *,
    trusted_parent_metadata: Mapping[str, Any] | None = None,
) -> CodexSandboxMode:
    """Resolve the tightest sandbox declared by child and trusted parent.

    Explicit read-only policy is a filesystem capability boundary for Codex'
    built-in shell and patch tools. Evaluate child and trusted-parent mappings
    independently so an ordinary child cannot overwrite that restriction.
    """
    shared_request = current_execution_request()
    if shared_request is not None:
        workspace = context.get("workspace_path") or context.get("cwd")
        if not isinstance(workspace, str) or not shared_request.task.permissions.allows_write(
            workspace
        ):
            return "read-only"
    if _mapping_requires_read_only(context) or (
        trusted_parent_metadata is not None and _mapping_requires_read_only(trusted_parent_metadata)
    ):
        return "read-only"
    return "workspace-write"


def _sandbox_mode(
    context: Mapping[str, Any],
    *,
    trusted_parent_metadata: Mapping[str, Any] | None = None,
) -> CodexSandboxMode:
    return resolve_codex_sandbox_mode(
        context,
        trusted_parent_metadata=trusted_parent_metadata,
    )


def _sandbox_for_approval(
    context: Mapping[str, Any], parent: Mapping[str, Any] | None, auto_approve: bool
) -> CodexSandboxMode:
    mode = _sandbox_mode(context, trusted_parent_metadata=parent)
    if (
        auto_approve is True
        and mode == "workspace-write"
        and context.get("permission_mode") != "autoSandbox"
    ):
        return "danger-full-access"
    return mode


def _timeout_s(context: Mapping[str, Any]) -> float:
    raw = context.get("timeout_s") or os.environ.get("ECHO_CODEX_APP_SERVER_TIMEOUT")
    try:
        return min(_MAX_TIMEOUT_S, max(30.0, float(raw or _DEFAULT_TIMEOUT_S)))
    except (TypeError, ValueError):
        return _DEFAULT_TIMEOUT_S


def _resolve_codex_thread_and_turn_ids(
    outer_thread_id: str | None,
    outer_turn_id: str | None,
    ctx: dict[str, Any],
    parent: Session | None,
    shared_request: Any,
) -> tuple[str, str]:
    thread_id = str(
        outer_thread_id
        or ctx.get("thread_id")
        or ctx.get("caller_thread_id")
        or (parent.thread_id if parent is not None else "")
        or uuid4().hex
    )
    turn_id = str(
        outer_turn_id
        or ctx.get("turn_id")
        or (parent.turn_id if parent is not None else "")
        or uuid4().hex
    )
    if shared_request is not None and shared_request.task.parent_task_id is not None:
        thread_id = shared_request.task.thread_id
        turn_id = shared_request.task.task_id
    return thread_id, turn_id
