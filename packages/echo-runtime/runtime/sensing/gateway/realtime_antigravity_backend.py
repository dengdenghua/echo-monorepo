"""Translate an official Google Antigravity CLI session into Echo's ordinary realtime items."""

from __future__ import annotations

from typing import Any

from runtime.execution.antigravity_backend import resolve_model
from runtime.execution.antigravity_events import AntigravityError
from runtime.execution.antigravity_roles import stream_role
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
    engine="antigravity",
    label="Antigravity CLI",
    heartbeat_role="antigravity-cli",
    error_kind="antigravity_engine_error",
    error_cls=AntigravityError,
    pass_effort=True,
)


def scope_for_turn(turn: Any) -> TenantScope | None:
    """Validate actor/tenant symmetry for an Antigravity turn."""
    return scope_for_turn_with_error(turn, AntigravityError)


def _resolve_and_format(raw_model: Any) -> tuple[str, str]:
    model = resolve_model(raw_model)
    return model, ("auto" if model == "auto" else f"antigravity/{model}")


async def drive_antigravity(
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
    """Drive an Antigravity CLI turn using module globals (monkeypatch-friendly)."""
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
