"""Choose a member engine without importing the parallel task runner or adapters."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from runtime.execution.request import ExecutionRequest, current_execution_request
from runtime.platform.process.session import Session, current_session

EXTERNAL_ROLE_BACKENDS = frozenset(
    {"opencode_server", "codebuddy_cli", "antigravity_cli", "dsh_acp", "custom_acp"}
)
_ROLE_BACKENDS = EXTERNAL_ROLE_BACKENDS | {"codex_app_server", "native", "echo"}
_INHERITED_BACKENDS = {
    "codex": "codex_app_server",
    "codebuddy": "codebuddy_cli",
    "antigravity": "antigravity_cli",
    "dsh": "dsh_acp",
    "acp": "custom_acp",
}


def explicit_backend(capabilities: Any) -> str:
    if not isinstance(capabilities, dict):
        return ""
    return str(capabilities.get("execution_backend") or "").strip().casefold()


def resolve_member_backend(
    stack: Any,
    agent: Any,
    *,
    get_request: Callable[[], ExecutionRequest | None] = current_execution_request,
    get_session: Callable[[], Session | None] = current_session,
) -> str:
    """Prefer the pinned role, then the active task and parent, then host policy."""
    capabilities = getattr(agent, "capabilities", None)
    explicit = explicit_backend(capabilities)
    if explicit:
        if explicit not in _ROLE_BACKENDS:
            raise ValueError(f"unsupported member execution backend: {explicit}")
        return "native" if explicit == "echo" else explicit

    bound = get_request()
    session = get_session()
    if bound is not None:
        for engine in (
            bound.task.execution_engine,
            session.metadata.get("_parent_execution_engine") if session is not None else None,
        ):
            if (
                engine == "codex"
                and isinstance(capabilities, dict)
                and capabilities.get("codex_app_server") is False
            ):
                continue
            if isinstance(engine, str) and engine in _INHERITED_BACKENDS:
                return _INHERITED_BACKENDS[engine]

    execution = getattr(getattr(stack, "config", None), "execution", None)
    # Embedded hosts without AgentConfig retain their legacy native default.
    selected = getattr(execution, "member_engine", "echo")
    if selected not in {"opencode", "echo"}:
        raise ValueError(f"unsupported default member engine: {selected}")
    return "opencode_server" if selected == "opencode" else "native"
