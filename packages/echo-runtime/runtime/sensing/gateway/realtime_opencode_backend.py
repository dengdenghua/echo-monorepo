"""Translate an official OpenCode session into Echo's ordinary realtime items."""

from __future__ import annotations

from typing import Any

from runtime.execution import opencode_backend
from runtime.execution.opencode_backend import (
    OpenCodeError,
    model_selection_id,
    resolve_zen_model,
)
from runtime.execution.opencode_roles import stream_role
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
    engine="opencode",
    label="OpenCode",
    heartbeat_role="opencode-server",
    error_kind="opencode_engine_error",
    error_cls=OpenCodeError,
)


def scope_for_turn(turn: Any) -> TenantScope | None:
    """Validate actor/tenant symmetry for an OpenCode turn."""
    return scope_for_turn_with_error(turn, OpenCodeError)


def _resolve_and_format(raw_model: Any) -> tuple[Any, str]:
    # Read through the module so a test's (or a reload's) catalog is used.
    model = resolve_zen_model(raw_model, opencode_backend.zen_catalog())
    return model, model_selection_id(model)


async def drive_opencode(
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
    """Drive an OpenCode turn using module globals (monkeypatch-friendly)."""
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
