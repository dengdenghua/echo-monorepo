"""In-process Echo agent loop extensibility helpers (scoped hooks & declarative bridges)."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from runtime.safety.hooks import (
    AfterModelEvent,
    BeforeCompactEvent,
    BeforeModelEvent,
    HookDecision,
    PermissionDeniedEvent,
    PermissionRequestEvent,
    PostToolUseEvent,
    PostToolUseFailureEvent,
    PreToolUseEvent,
    SessionStartEvent,
    StopEvent,
    SubagentStartEvent,
    SubagentStopEvent,
    UserPromptSubmitEvent,
    get_global_registry,
)
from runtime.safety.hooks.registry import HookHandler, scoped_handlers
from runtime.safety.hooks.tool_edge_hooks import ToolEdgeHookRunner, load_tool_edge_hook_config

LOOP_HOOK_STAGES: dict[str, type] = {
    "before_model": BeforeModelEvent,
    "after_model": AfterModelEvent,
    "before_compact": BeforeCompactEvent,
    "pre_tool": PreToolUseEvent,
    "post_tool": PostToolUseEvent,
    "post_tool_failure": PostToolUseFailureEvent,
    "user_prompt": UserPromptSubmitEvent,
    "stop": StopEvent,
    "session_start": SessionStartEvent,
    "subagent_start": SubagentStartEvent,
    "subagent_stop": SubagentStopEvent,
    "permission_request": PermissionRequestEvent,
    "permission_denied": PermissionDeniedEvent,
}


@contextmanager
def scoped_loop_hooks(
    hooks: Mapping[str, Callable[..., Any]], *, scope: object | None = None
) -> Iterator[None]:
    """Register named hooks for this execution context only."""
    handlers: dict[type, HookHandler] = {}
    for stage, handler in hooks.items():
        event_type = LOOP_HOOK_STAGES.get(stage)
        if event_type is None:
            raise ValueError(f"unknown Echo loop hook stage: {stage!r}")
        handlers[event_type] = handler
    with scoped_handlers(handlers, scope=scope):
        yield


def _resolve_hook_workspace(event: Any, fallback_workspace: Path) -> Path:
    session = getattr(event, "session", None)
    metadata = getattr(session, "metadata", None) if session is not None else None
    raw_ws = metadata.get("workspace_path") if isinstance(metadata, dict) else None
    if raw_ws:
        return Path(str(raw_ws)).expanduser().resolve()
    return fallback_workspace


def load_declarative_hooks_config(
    path: str | Path,
    *,
    workspace: str | Path | None = None,
) -> list[Callable[[], None]]:
    """Load declarative ``preToolUse`` / ``postToolUse`` JSON config onto global ``HookRegistry``."""
    config_path = Path(path).expanduser().resolve()
    config = load_tool_edge_hook_config(config_path)
    if not config.hooks:
        return []
    default_ws = Path(workspace).expanduser().resolve() if workspace else Path.cwd().resolve()
    runner = ToolEdgeHookRunner(config)
    registry = get_global_registry()
    disposers: list[Callable[[], None]] = []

    if config.for_event("preToolUse"):

        def _pre_bridge(event: PreToolUseEvent) -> HookDecision:
            args_preview = json.dumps(event.args or {}, ensure_ascii=False, default=str)[:1000]
            outcome = runner.run_pre(
                tool_name=event.sucker_id,
                args_preview=args_preview,
                thread_id=str(getattr(event.session, "thread_id", "") or ""),
                workspace=_resolve_hook_workspace(event, default_ws),
            )
            if outcome.vetoed:
                return HookDecision.cancel(
                    outcome.reason or "vetoed by declarative preToolUse hook"
                )
            return HookDecision.pass_through()

        disposers.append(registry.register(PreToolUseEvent, _pre_bridge))

    if config.for_event("postToolUse"):

        def _post_bridge(event: PostToolUseEvent) -> HookDecision:
            args_preview = json.dumps(event.args or {}, ensure_ascii=False, default=str)[:1000]
            result_preview = str(event.output or "")[:1000]
            runner.run_post(
                tool_name=event.sucker_id,
                args_preview=args_preview,
                result_preview=result_preview,
                thread_id=str(getattr(event.session, "thread_id", "") or ""),
                workspace=_resolve_hook_workspace(event, default_ws),
            )
            return HookDecision.pass_through()

        disposers.append(registry.register(PostToolUseEvent, _post_bridge))

    return disposers


__all__ = [
    "LOOP_HOOK_STAGES",
    "load_declarative_hooks_config",
    "scoped_loop_hooks",
]
