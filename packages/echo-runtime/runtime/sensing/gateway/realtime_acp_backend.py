"""Translate a Custom ACP session into Echo's realtime items."""

from __future__ import annotations

from typing import Any

from runtime.execution.acp_custom_backend import CustomAcpError, resolve_model
from runtime.execution.acp_custom_roles import stream_role
from runtime.execution.request import current_execution_request
from runtime.platform.process.session import current_session
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway._realtime_cli_engine_backend import (
    CliEngineDriverSpec,
    drive_cli_engine,
    scope_for_turn_with_error,
)
from runtime.sensing.gateway.realtime_engine_history import engine_history_for_turn

_SPEC = CliEngineDriverSpec(
    engine="acp",
    label="Custom ACP",
    heartbeat_role="custom-acp",
    error_kind="acp_engine_error",
    error_cls=CustomAcpError,
    pass_effort=True,
    supports_images=True,
    uses_acp_pool=True,
)


def scope_for_turn(turn: Any) -> TenantScope | None:
    """Validate actor/tenant symmetry for a custom ACP turn."""
    return scope_for_turn_with_error(turn, CustomAcpError)


def _resolve_and_format(raw_model: Any) -> tuple[str, str]:
    resolved = resolve_model(raw_model)
    return resolved, resolved


async def drive_acp(
    runtime: Any,
    turn: Any,
    log: Any,
    emitter: Any,
    intent: Any,
    agent: Any,
    provider: Any = None,
    *,
    text: str,
) -> None:
    """Drive a Custom ACP turn using module globals (monkeypatch-friendly)."""
    await drive_cli_engine(
        _SPEC,
        runtime,
        turn,
        log,
        emitter,
        intent,
        agent,
        provider,
        text=text,
        resolve_and_format_model=_resolve_and_format,
        stream_role_fn=lambda *args, **kwargs: stream_role(*args, **kwargs),
        get_request=lambda: current_execution_request(),
        get_session=lambda: current_session(),
        engine_history_for_turn_fn=lambda *args: engine_history_for_turn(*args),
    )


__all__ = ["drive_acp", "scope_for_turn"]
