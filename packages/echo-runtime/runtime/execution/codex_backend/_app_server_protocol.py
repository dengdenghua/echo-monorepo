"""App Server request shaping and response checks for ``CodexExecutionSession``."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

from runtime.safety.sandboxing.sandbox import BackendChoice, DirectBackend

from .types import JsonValue, Notification, ProtocolError, RemoteError

_METHOD_NOT_FOUND = -32601
_INVALID_REQUEST = -32600


def _thread_extra_params(
    overrides: Mapping[str, object],
    *,
    resume: bool,
) -> dict[str, object]:
    """Remove fields owned by the client's typed thread convenience API."""

    reserved = {
        "cwd",
        "model",
        "approvalPolicy",
        "approvalsReviewer",
        "sandbox",
        "permissions",
        "ephemeral",
    }
    # The tool/capability catalog is immutable on resume. A changed catalog
    # creates a new thread; only thread/start accepts those selectors.
    supported_extras = {
        "runtimeWorkspaceRoots",
        "developerInstructions",
    }
    if not resume:
        supported_extras.update({"dynamicTools", "selectedCapabilityRoots"})
    return {
        key: value
        for key, value in overrides.items()
        if key not in reserved and key in supported_extras
    }


def _turn_extra_params(overrides: Mapping[str, object]) -> dict[str, object]:
    """Allow only local named-profile fields on ``turn/start``.

    In particular, never forward ``environments``. App Server treats an empty
    list as disabling the local execution environment and a non-empty list as
    an explicit environment selection; neither is caller-controlled here.
    """

    supported = {
        "cwd",
        "runtimeWorkspaceRoots",
        "approvalPolicy",
        "approvalsReviewer",
        "permissions",
    }
    return {key: value for key, value in overrides.items() if key in supported}


def _permission_profile(overrides: Mapping[str, object]) -> str:
    value = overrides.get("permissions")
    if not isinstance(value, str) or not value.strip():
        raise ProtocolError("security context did not provide a named permissions profile")
    return value


def _entity_id(
    payload: Mapping[str, JsonValue],
    *,
    entity: str,
    operation: str,
) -> str:
    nested = payload.get(entity)
    value = nested.get("id") if isinstance(nested, Mapping) else None
    if not isinstance(value, str) or not value.strip():
        raise ProtocolError(f"{operation} response {entity} is missing a non-empty id")
    return value


def _unsupported_api(error: RemoteError) -> bool:
    return error.code == _METHOD_NOT_FOUND


def _thread_not_found(error: RemoteError, thread_id: str) -> bool:
    return error.code == _INVALID_REQUEST and error.message == f"thread not found: {thread_id}"


def _environment_sandbox_refused(error: RemoteError) -> bool:
    """Resume failed only because the default local environment's sandbox could not start."""
    return "failed to prepare fs sandbox" in error.message


def _notification_matches(
    notification: Notification,
    *,
    thread_id: str,
    turn_id: str,
) -> bool:
    params = notification.params
    event_thread_id = params.get("threadId")
    if notification.method == "thread/tokenUsage/updated":
        return event_thread_id == thread_id
    event_turn_id = params.get("turnId")
    if event_turn_id is None:
        raw_turn = params.get("turn")
        if isinstance(raw_turn, Mapping):
            event_turn_id = raw_turn.get("id")
    return event_thread_id == thread_id and event_turn_id == turn_id


def _launch_is_wrapped(process_backend: BackendChoice | None) -> bool:
    """Whether the App Server runs inside a launch the turn's policy shaped.

    ``DirectBackend`` (Windows and other hosts without a hard backend) hands
    the command back unchanged and enforces nothing, so its launch is the
    same as an unwrapped one and may stay warm.
    """
    return process_backend is not None and not isinstance(process_backend.backend, DirectBackend)


def _principal_scoped_tenant(tenant_id: str, principal_id: str) -> str:
    """Prevent two principals in one tenant from sharing a Codex home."""
    return f"tenant:{len(tenant_id)}:{tenant_id}\x1fprincipal:{len(principal_id)}:{principal_id}"


def _validate_codex_request_basics(req: Any) -> None:
    if type(req.tool_free) is not bool:
        raise ValueError("tool_free must be a boolean")
    if type(req.host_tools_only) is not bool:
        raise ValueError("host_tools_only must be a boolean")
    if req.tool_free and (
        req.dynamic_tools
        or req.dynamic_tool_handler is not None
        or req.selected_app_ids
        or req.app_mentions
    ):
        raise ValueError("tool-free Codex requests cannot expose tools or apps")
    for field_name in ("outer_thread_id", "outer_turn_id", "realm_id", "tenant_id", "principal_id"):
        value = getattr(req, field_name)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{field_name} must be a non-empty string")
    if not isinstance(req.prompt, str) or not req.prompt.strip():
        raise ValueError("prompt must be a non-empty string")
    if req.fresh_thread_prompt is not None and (
        not isinstance(req.fresh_thread_prompt, str) or not req.fresh_thread_prompt.strip()
    ):
        raise ValueError("fresh_thread_prompt must be a non-empty string when supplied")
    if not isinstance(req.command, tuple) or not req.command:
        raise ValueError("command must be an explicit non-empty tuple")
    if any(not isinstance(part, str) or not part or "\x00" in part for part in req.command):
        raise ValueError("command entries must be non-empty, NUL-free strings")
    workspace = Path(req.workspace).expanduser()
    if not workspace.is_absolute():
        raise ValueError("workspace must be absolute")
    object.__setattr__(req, "workspace", workspace)
    if req.source_codex_home is not None:
        source_home = Path(req.source_codex_home).expanduser()
        if not source_home.is_absolute():
            raise ValueError("source_codex_home must be absolute")
        object.__setattr__(req, "source_codex_home", source_home)
